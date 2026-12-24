import ExcelJS from 'exceljs';
import * as XLSX from '@e965/xlsx';
import { Readable } from 'node:stream';
import { classify, parseTime, type Window } from './rules.js';
export type Mapping={code:number;name:number;department:number;arrival:number};
export type ParsedRow={number:number;code:string;name:string;department:string;raw:string;time:string|null;shift:number|null;status:string;error:string|null};
async function workbook(data:Buffer,ext:string) {
  if(ext==='csv'){
    if(data.length>10*1024*1024 || data.toString('utf8').split('\n').length>20002) throw new Error('CSV exceeds limits');
  } else if(ext==='xlsx') validateZip(data);
  if(ext==='xls') {
    const b=XLSX.read(data,{type:'buffer',cellDates:true,cellFormula:false,cellText:false});
    if(!b.SheetNames.length)throw new Error('Workbook has no worksheets');
    return {kind:'sheetjs' as const, book:b};
  }
  const book=new ExcelJS.Workbook();
  if(ext==='csv') await book.csv.read(Readable.from([data]));
  else await book.xlsx.load(data as any);
  if(!book.worksheets.length) throw new Error('Workbook has no worksheets');
  return {kind:'exceljs' as const, book};
}
function validateZip(data:Buffer){
  let end=-1;
  for(let i=data.length-22;i>=Math.max(0,data.length-65557);i--){
    if(data.readUInt32LE(i)===0x06054b50 && i+22+data.readUInt16LE(i+20)===data.length){end=i;break;}
  }
  if(end<0)throw new Error('Invalid XLSX archive');
  const entries=data.readUInt16LE(end+10);let offset=data.readUInt32LE(end+16),total=0;
  if(entries>2000||entries===65535)throw new Error('Workbook archive exceeds limits');
  for(let i=0;i<entries;i++){
    if(offset+46>end||data.readUInt32LE(offset)!==0x02014b50)throw new Error('Invalid workbook archive');
    const flags=data.readUInt16LE(offset+8), compressed=data.readUInt32LE(offset+20), size=data.readUInt32LE(offset+24);
    const nameLen=data.readUInt16LE(offset+28),extra=data.readUInt16LE(offset+30),comment=data.readUInt16LE(offset+32);
    total+=size;
    if(flags&1 || total>128*1024*1024 || size>Math.max(2*1024*1024,compressed*1000))throw new Error('Workbook archive exceeds limits');
    const name=data.subarray(offset+46,offset+46+nameLen).toString('utf8');
    if(name.includes('..')||name.includes('\\')||name.startsWith('/'))throw new Error('Invalid workbook entry');
    offset+=46+nameLen+extra+comment;
  }
}
function value(v:ExcelJS.CellValue):string|number|Date {
  if(v==null)return '';
  if(typeof v==='string'||typeof v==='number'||v instanceof Date)return v;
  if(typeof v==='object'&&'richText' in v)return v.richText.map(x=>x.text).join('');
  return '';
}
function parseArrival(value:unknown,windows:Window[]):string|null {
  const direct=parseTime(value);if(direct)return direct;
  if(typeof value!=='string')return null;
  const parts=value.split(/\r?\n/).map(v=>v.trim()).filter(Boolean);
  if(parts.length<2)return null;
  const times=parts.map(parseTime);
  if(times.some(t=>!t))return null;
  const ordered=(times as string[]).sort();
  // Terminal exports can contain several punches in one cell. Use the first
  // punch inside a configured shift window as the arrival for that row.
  return ordered.find(t=>classify(t,windows))??ordered[0];
}
export async function inspect(data:Buffer,ext:string) {
  const loaded=await workbook(data,ext);
  if(loaded.kind==='sheetjs') return loaded.book.SheetNames.map(name=>{
    const grid=XLSX.utils.sheet_to_json<any[]>(loaded.book.Sheets[name],{header:1,raw:true,defval:''});
    const header=Math.max(0,grid.slice(0,100).findIndex(r=>r.some(v=>/^(employee\s*id|employee\s*code|staff\s*id|employee\s*name|full\s*name|name|arrival\s*time|time\s*in|arrival|21(?:\s*\(arrival\s*time\))?)$/i.test(String(v).trim()))));
    return {name,header,headers:(grid[header]||[]).map((v:any)=>String(v).trim()).slice(0,200)};
  });
  const book=loaded.book;
  return book.worksheets.map(sheet=>{
    let header=0;
    for(let i=1;i<=Math.min(15,sheet.rowCount);i++){
      if((sheet.getRow(i).values as ExcelJS.CellValue[]).some(v=>/^(employee\s*id|employee\s*code|staff\s*id|employee\s*name|full\s*name|name|arrival\s*time|time\s*in|arrival|21(?:\s*\(arrival\s*time\))?)$/i.test(String(value(v)).trim()))){header=i-1;break;}
    }
    const row=sheet.getRow(header+1);
    const headers=Array.from({length:Math.min(row.cellCount,200)},(_,i)=>String(value(row.getCell(i+1).value)).trim());
    return {name:sheet.name,header,headers};
  });
}
export function suggested(headers:string[]):Mapping {
  const find=(re:RegExp)=>headers.findIndex(h=>re.test(h.trim()));
  return {code:find(/^(employee\s*(id|code)|staff\s*id|no\.?)$/i),name:find(/^(name|full\s*name|employee\s*name)$/i),department:find(/^(department|dept)$/i),arrival:find(/^(21(?:\s*\(arrival\s*time\))?|arrival\s*time|time\s*in|arrival)$/i)};
}
export async function parseRows(data:Buffer,ext:string,sheetName:string,header:number,map:Mapping,windows:Window[]):Promise<ParsedRow[]> {
  const loaded=await workbook(data,ext);
  if(loaded.kind==='sheetjs') {
    const sheet=loaded.book.Sheets[sheetName];if(!sheet)throw new Error('Worksheet not found');
    const grid=XLSX.utils.sheet_to_json<any[]>(sheet,{header:1,raw:true,defval:'',blankrows:true});
    return parseGrid(grid,header,map,windows);
  }
  const book=loaded.book, sheet=book.getWorksheet(sheetName);
  if(!sheet) throw new Error('Worksheet not found');
  if(sheet.rowCount>20001) throw new Error('Workbook exceeds 20,000 data rows');
  const n=sheet.getRow(header+1).cellCount;
  if([map.name,map.arrival].some(i=>i<0||i>=n)||map.code>=n) throw new Error('Map Name and Arrival Time, and Employee ID when the file includes it');
  const grid:any[][]=[];
  for(let i=1;i<=sheet.rowCount;i++){
    const row=sheet.getRow(i);
    grid.push(row.values as any[]);
  }
  return parseGrid(grid,header,map,windows,1);
}
function parseGrid(grid:any[][],header:number,map:Mapping,windows:Window[],base=0):ParsedRow[] {
  if(grid.length-header-1>20000)throw new Error('Workbook exceeds 20,000 data rows');
  const n=grid[header]?.length||0;
  if([map.name,map.arrival].some(i=>i<0||i>=n)||map.code>=n)throw new Error('Map Name and Arrival Time, and Employee ID when the file includes it');
  const rowNumberCode=map.code>=0&&/^(no\.?|row|serial(?:\s*no\.?)?|sequence)$/i.test(String(grid[header]?.[map.code+base]??'').trim());
  const out:ParsedRow[]=[];
  for(let i=header+1;i<grid.length;i++){
    const r=grid[i]||[],cell=(j:number)=>j<0?'':(Array.isArray(r)?r[j+base]:r[j+1])??'';
    const val=(j:number)=>String(cell(j)).trim().slice(0,255);
    const sourceCode=val(map.code),code=sourceCode&&rowNumberCode?'SDAS-ROW-'+sourceCode.slice(0,50):sourceCode,name=val(map.name),sourceDepartment=val(map.department),raw=val(map.arrival);
    if(!sourceCode&&!name&&!raw&&!sourceDepartment)continue;
    const department=sourceDepartment||'Company';
    const time=parseArrival(cell(map.arrival),windows),shift=time?classify(time,windows):null;
    let status='ELIGIBLE',error:string|null=null;
    if(!name){status='INVALID';error='Missing employee name';}
    else if(!raw){status='BLANK';error='No arrival time';}
    else if(!time){status='INVALID';error='Invalid arrival time';}
    else if(!shift){status='OUTSIDE';error='Arrival is outside the Morning (06:00–09:30) and Evening (16:30–17:30) shift windows';}
    out.push({number:i+1,code,name,department,raw,time,shift:shift==='MORNING'?1:shift==='EVENING'?2:null,status,error});
  }
  return deduplicate(out);
}
export function deduplicate(out:ParsedRow[]):ParsedRow[] {
  const groups=new Map<string,ParsedRow[]>();
  // Rows without a resolved identity cannot be safely deduplicated yet.
  // The import mapping route assigns/matches employee codes before rerunning this.
  for(const r of out)if(r.status==='ELIGIBLE'&&r.shift&&r.code){const key=r.code+':'+r.shift;groups.set(key,[...(groups.get(key)||[]),r])}
  for(const matches of groups.values())if(matches.length>1){
    if(matches.every(r=>r.time===matches[0].time)){
      for(const r of matches.slice(1)){r.status='DUPLICATE';r.error='Identical employee and shift row already included';}
    }else for(const r of matches){r.status='CONFLICT';r.error='Repeated employee and shift has conflicting arrival times';}
  }
  return out;
}
