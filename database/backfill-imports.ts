import { createHash } from 'node:crypto';
import { classify, defaults, parseTime } from '../backend/src/rules';
import { pool, rows, run, transaction } from './db';

const requestedBatchIds=process.env.BACKFILL_BATCHES?.split(',').map(v=>Number(v.trim())).filter(Number.isSafeInteger);
const apply=process.argv.includes('--apply');
const normalize=(name:string)=>name.normalize('NFKC').trim().replace(/\s+/g,' ').toLocaleLowerCase();
const generatedCode=(name:string)=>'SDAS-NAME-'+createHash('sha256').update(normalize(name)).digest('hex').slice(0,24).toUpperCase();
function arrival(value:unknown):string|null {
  const direct=parseTime(value);if(direct)return direct;
  if(typeof value!=='string')return null;
  const parts=value.split(/\r?\n/).map(v=>v.trim()).filter(Boolean);
  if(parts.length<2)return null;
  const times=parts.map(parseTime);
  return times.every(t=>t&&t===times[0])?times[0]:null;
}

async function backfill(){
  return transaction(async c=>{
    const batchIds=requestedBatchIds?.length?requestedBatchIds:[...new Set((await rows<any>(c,"SELECT MAX(id) id FROM import_batches WHERE original_filename IN ('AttendanceRecord_0.xls','AttendanceRecord_1.xls') AND status='CONFIRMED' GROUP BY original_filename")).map(r=>Number(r.id)))];
    if(!batchIds.length||batchIds.some(n=>n<1))throw new Error('No confirmed AttendanceRecord_0.xls / AttendanceRecord_1.xls batches were found');
    const marks=batchIds.map(()=>'?').join(',');
    const batches=await rows<any>(c,`SELECT id,status FROM import_batches WHERE id IN (${marks}) ORDER BY id FOR UPDATE`,batchIds);
    if(batches.length!==batchIds.length||batches.some(b=>b.status!=='CONFIRMED'))throw new Error('Every selected import must exist and be confirmed');
    const imported=await rows<any>(c,`SELECT ir.id,ir.batch_id,ir.source_row_number,ir.source_employee_id,ir.source_name,ir.source_department,ir.source_arrival_value,ir.parsed_arrival_time,ir.shift_id,ir.validation_status,ir.error_message,ib.attendance_date FROM import_rows ir JOIN import_batches ib ON ib.id=ir.batch_id WHERE ir.batch_id IN (${marks}) ORDER BY ir.id FOR UPDATE`,batchIds);
    const employees=await rows<any>(c,'SELECT id,employee_code,full_name,is_active FROM employees');
    const existingByName=new Map<string,any[]>();for(const e of employees){const key=normalize(e.full_name);existingByName.set(key,[...(existingByName.get(key)||[]),e]);}
    const importedCodesByName=new Map<string,Set<string>>();
    for(const r of imported)if(r.source_employee_id&&r.source_name&&!String(r.source_employee_id).startsWith('SDAS-NAME-')){const key=normalize(r.source_name);importedCodesByName.set(key,new Set([...(importedCodesByName.get(key)||[]),String(r.source_employee_id).trim()]));}
    const employeeByCode=new Map(employees.map(e=>[String(e.employee_code),e]));
    const renameCodes=new Map<string,string>(),occupiedCodes=new Set(employeeByCode.keys());
    for(const [name,codes] of importedCodesByName){
      if(codes.size!==1)continue;
      const target=[...codes][0];if(employeeByCode.has(target))continue;
      for(const e of existingByName.get(name)||[])if(String(e.employee_code).startsWith('SDAS-NAME-')){renameCodes.set(String(e.employee_code),target);occupiedCodes.add(target);break;}
    }
    const assignments=new Map<number,string>(),profiles=new Map<string,{code:string;name:string;department:string|null}>();
    for(const r of imported){
      const name=String(r.source_name||'').trim();if(!name)continue;
      let code=String(r.source_employee_id||'').trim();if(renameCodes.has(code))code=renameCodes.get(code)!;
      if(!code){
        const candidates=importedCodesByName.get(normalize(name));
        if(candidates?.size===1)code=[...candidates][0];
        else {
          const matches=existingByName.get(normalize(name))||[];
          if(matches.length===1)code=String(matches[0].employee_code);
          else if(matches.length>1){await run(c,'UPDATE import_rows SET validation_status=\'AMBIGUOUS_NAME\',error_message=\'Name matches multiple employee records\' WHERE id=?',[r.id]);continue;}
          else code=generatedCode(name);
        }
        assignments.set(Number(r.id),code);
      }
      if(!profiles.has(code))profiles.set(code,{code,name,department:r.source_department||null});
    }
    const knownCodes=new Set(employees.map(e=>String(e.employee_code)));
    const attendanceCandidates=imported.filter(r=>!!(r.parsed_arrival_time||arrival(r.source_arrival_value))&&!!r.source_name);
    const plan={batches:batchIds,employees:profiles.size,newEmployees:[...profiles.keys()].filter(code=>!knownCodes.has(code)&&![...renameCodes.values()].includes(code)).length,renamedGeneratedCodes:renameCodes.size,attendanceCandidates:attendanceCandidates.length,rows:imported.length};
    if(!apply)return {dryRun:true,...plan};
    let addedEmployees=0,addedAttendance=0,unchanged=0,conflicts=0,normalizedRepeatedTimes=0;
    for(const [oldCode,newCode] of renameCodes){
      await run(c,'UPDATE employees SET employee_code=? WHERE employee_code=?',[newCode,oldCode]);
      await run(c,'UPDATE import_rows SET source_employee_id=? WHERE source_employee_id=?',[newCode,oldCode]);
    }
    for(const p of profiles.values()){
      const inserted=await run(c,'INSERT IGNORE INTO employees(employee_code,full_name,department) VALUES(?,?,?)',[p.code,p.name,p.department]);
      addedEmployees+=inserted.affectedRows;
    }
    const [employeeRows]=await c.execute<any[]>('SELECT id,employee_code,is_active FROM employees WHERE employee_code IN ('+[...profiles.keys()].map(()=>'?').join(',')+')',[...profiles.keys()]);
    const byCode=new Map(employeeRows.map(e=>[String(e.employee_code),e]));
    for(const r of imported){
      const name=String(r.source_name||'').trim();if(!name)continue;
      let code=assignments.get(Number(r.id))||String(r.source_employee_id||'').trim();if(renameCodes.has(code))code=renameCodes.get(code)!;if(!code)continue;
      let time=typeof r.parsed_arrival_time==='string'?r.parsed_arrival_time:null;
      if(!time){time=arrival(r.source_arrival_value);if(time)normalizedRepeatedTimes++;}
      let shift=Number(r.shift_id)||null;if(time&&!shift){const c=classify(time,defaults);shift=c==='MORNING'?1:c==='EVENING'?2:null;}
      if(assignments.has(Number(r.id))||time!==r.parsed_arrival_time){
        const status=time&&shift?'ELIGIBLE':r.validation_status;
        await run(c,'UPDATE import_rows SET source_employee_id=?,parsed_arrival_time=?,shift_id=?,validation_status=?,error_message=? WHERE id=?',[code,time,shift,status,status==='ELIGIBLE'?null:r.error_message,r.id]);
      }
      if(!time||!shift)continue;
      const employee=byCode.get(code);if(!employee?.is_active)continue;
      const insert=await run(c,'INSERT IGNORE INTO attendance_records(employee_id,attendance_date,shift_id,arrival_time,source_batch_id,source_row_id) VALUES(?,?,?,?,?,?)',[employee.id,r.attendance_date,shift,time,r.batch_id,r.id]);
      if(insert.affectedRows){addedAttendance++;await run(c,"UPDATE import_rows SET validation_status='ELIGIBLE',error_message=NULL WHERE id=?",[r.id]);continue;}
      const [old]=await rows<any>(c,'SELECT arrival_time FROM attendance_records WHERE employee_id=? AND attendance_date=? AND shift_id=?',[employee.id,r.attendance_date,shift]);
      if(old&&String(old.arrival_time)===String(time)){unchanged++;await run(c,"UPDATE import_rows SET validation_status='UNCHANGED',error_message=NULL WHERE id=?",[r.id]);}
      else {conflicts++;await run(c,"UPDATE import_rows SET validation_status='CHANGED',error_message='Existing arrival differs; correct with a reason' WHERE id=?",[r.id]);}
    }
    for(const batch of batches){
      await run(c,'INSERT INTO audit_logs(actor_user_id,action,entity_type,entity_id,reason,after_json) VALUES(NULL,\'BACKFILL_IMPORT\',\'import\',?,\'Include all named employees and usable arrival rows from confirmed workbook\',?)',[batch.id,JSON.stringify({employees:profiles.size,addedEmployees,addedAttendance,unchanged,conflicts,normalizedRepeatedTimes})]);
    }
    return {batches:batchIds,employees:profiles.size,addedEmployees,addedAttendance,unchanged,conflicts,normalizedRepeatedTimes};
  });
}

backfill().then(result=>console.log(JSON.stringify(result))).catch(e=>{console.error('Import backfill failed',e?.code||e?.message||'Error');process.exitCode=1}).finally(()=>pool.end());
