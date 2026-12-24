import React,{useEffect,useState} from 'react';
import { useQuery,useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { Activity, Archive, ArrowRight, CalendarDays, Check, ClipboardCheck, Clock3, Download, FileSpreadsheet, Filter, Pencil, Plus, RotateCcw, Search, ShieldCheck, Trash2, Upload, Users, Milk, PenLine, RefreshCw } from 'lucide-react';
import { api,apiUrl,apiCredentials,post,patch,today,displayDate,queryString,type Attendance } from './api';
import { Badge,Empty,Loading,Modal,Notice,Select } from './components';
type Filters={date:string;end:string;shift:string;q:string;signature:string;collection:string;from:string;to:string;batch:string};
const initial=():Filters=>({date:today(),end:'',shift:'',q:'',signature:'',collection:'',from:'',to:'',batch:''});
const maxUploadMb=import.meta.env.DEV?10:4;
function useFilters(){return useState<Filters>(initial)}
function FilterBar({f,set,advanced=false,searchable=false}:{f:Filters;set:(f:Filters)=>void;advanced?:boolean;searchable?:boolean}){
  const [more,setMore]=useState(false),[searchText,setSearchText]=useState(f.q);const change=(k:keyof Filters,v:string)=>set({...f,[k]:v});
  useEffect(()=>setSearchText(f.q),[f.q]);
  useEffect(()=>{if(searchText===f.q)return;const timer=window.setTimeout(()=>change('q',searchText),250);return()=>window.clearTimeout(timer)},[searchText,f.q]);
  return <div className="filter-box"><div className="filter-row">
    <label>Date<input type="date" value={f.date} onChange={e=>change('date',e.target.value)}/></label>
    <label>Shift<Select label="Shift" value={f.shift} onChange={v=>change('shift',v)}><option value="">All shifts</option><option value="MORNING">Morning</option><option value="EVENING">Evening</option></Select></label>
    {(advanced||searchable)&&<label className="grow">Search<span className="input-icon"><Search size={17}/><input type="search" placeholder="Name, ID or department" value={searchText} onChange={e=>setSearchText(e.target.value)}/></span></label>}
    {advanced&&<>
    <label>Signature<Select label="Signature status" value={f.signature} onChange={v=>change('signature',v)}><option value="">All statuses</option><option value="SIGNED">Signed</option><option value="PENDING">Pending</option><option value="VOIDED">Voided</option></Select></label>
    <button className="outline filter-toggle" onClick={()=>setMore(!more)}><Filter size={16}/> More</button></>}
  </div>{more&&<div className="filter-row extra">
    <label>End date<input type="date" value={f.end} onChange={e=>change('end',e.target.value)}/></label>
    <label>Collection<Select label="Collection status" value={f.collection} onChange={v=>change('collection',v)}><option value="">All</option>{['COLLECTED','NOT_RECORDED','NOT_COLLECTED','EXCEPTION'].map(x=><option key={x}>{x}</option>)}</Select></label>
    <label>Arrival from<input type="time" value={f.from} onChange={e=>change('from',e.target.value)}/></label><label>To<input type="time" value={f.to} onChange={e=>change('to',e.target.value)}/></label>
    <label>Batch ID<input type="number" min="1" value={f.batch} onChange={e=>change('batch',e.target.value)}/></label><button className="text-button" onClick={()=>set(initial())}>Reset</button>
  </div>}</div>
}
function Heading({eyebrow,title,description,children}:{eyebrow:string;title:string;description:string;children?:React.ReactNode}){
  return <div className="page-heading"><div><div className="eyebrow"><span className="eyebrow-line"/>{eyebrow}</div><h1>{title}</h1><p>{description}</p></div>{children}</div>
}
function QueryError({error}:{error:Error}){return <Notice error>{error.message}</Notice>}
function useAttendance(f:Filters,page=1){return useQuery({queryKey:['attendance',f,page],queryFn:()=>api<{rows:Attendance[];stats:{total:number;signed:number;collected:number};limit:number;page:number}>('/admin/attendance?'+queryString({...f,page:String(page)})),refetchInterval:import.meta.env.PROD?15000:false})}
function ExportButtons({f}:{f:Filters}){
  const [error,setError]=useState('');
  async function download(format:'xlsx'|'pdf'){
    setError('');try{const r=await fetch(apiUrl('/reports/export.'+format+'?'+queryString({...f})),{credentials:apiCredentials});if(!r.ok){const body=await r.json().catch(()=>({}));throw new Error(body.message||'Export failed')}
      const blob=await r.blob(),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='sdas-attendance-'+f.date+'.'+format;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
    }catch(e){setError((e as Error).message)}
  }
  return <div><div className="actions export-actions"><button className="outline" onClick={()=>download('xlsx')}><FileSpreadsheet size={15}/> Excel</button><button className="outline" onClick={()=>download('pdf')}><Download size={15}/> PDF</button></div>{error&&<Notice error>{error}</Notice>}</div>
}
function AttendanceTable({items,onAction,showSignatureImages=false,compact=false,onConfirmCollection,confirmingCollection=[],mobileCards=false}:{items:Attendance[];onAction?:(a:Attendance)=>void;showSignatureImages?:boolean;compact?:boolean;onConfirmCollection?:(a:Attendance)=>void;confirmingCollection?:number[];mobileCards?:boolean}){
  if(!items.length)return <Empty title="No attendance records">Import a workbook or change your filters.</Empty>;
  return <div className={'table-scroll '+(mobileCards?'mobile-cards':'')}><table><thead><tr><th>No.</th><th>Employee</th><th>Arrival</th>{!compact&&<th>Date / shift</th>}<th>Signature</th><th>Collection</th>{onConfirmCollection&&<th>Milk handover</th>}{onAction&&<th/>}</tr></thead>
    <tbody>{items.map((a,i)=><tr key={a.id}><td className="muted" data-label="No.">{i+1}</td><td data-label="Employee"><strong>{a.name}</strong><small>{a.department||'—'}</small></td><td data-label="Arrival">{a.arrival_time.slice(0,5)}</td>
    {!compact&&<td data-label="Date / shift">{a.attendance_date}<small>{a.shift}</small></td>}<td className="signature-cell" data-label="Signature">{a.signature_status==='SIGNED'&&showSignatureImages?<img className="signature-inline" loading="lazy" src={apiUrl('/admin/attendance/'+a.id+'/signature')} crossOrigin={apiCredentials==='include'?'use-credentials':undefined} alt={'Recorded signature for '+a.name}/>:<Badge value={a.signature_status}/>}</td><td data-label="Collection"><Badge value={a.collection_status}/></td>
    {onConfirmCollection&&<td data-label="Milk handover"><label className="handover-check"><input type="checkbox" aria-label={'Confirm milk handover for '+a.name} checked={a.collection_status==='COLLECTED'} disabled={a.collection_status!=='NOT_RECORDED'||confirmingCollection.includes(a.id)} onChange={()=>onConfirmCollection(a)}/><span>{confirmingCollection.includes(a.id)?'Saving…':a.collection_status==='COLLECTED'?'Collected':'Confirm collected'}</span></label></td>}
    {onAction&&<td data-label="Action"><button className="icon-button" title="Record details" aria-label={'Details for '+a.name} onClick={()=>onAction(a)}><PenLine size={17}/></button></td>}</tr>)}</tbody></table></div>
}
export function Dashboard(){
  const [f,set]=useFilters(),q=useAttendance(f),stats=q.data?.stats;
  const total=Number(stats?.total||0),signed=Number(stats?.signed||0),collected=Number(stats?.collected||0),pct=total?Math.round(signed/total*100):0;
  const cards=[{label:'Eligible employees',value:total,icon:Users,caption:'Attendance records'},{label:'Signed',value:signed,icon:ClipboardCheck,caption:'Signatures recorded'},{label:'Pending signature',value:total-signed,icon:Clock3,caption:'Awaiting signature'},{label:'Milk collected',value:collected,icon:Milk,caption:'Handovers confirmed'}];
  return <><Heading eyebrow="OVERVIEW" title="Attendance dashboard" description="Monitor daily attendance and milk collection activity."><Link className="outline" to="/"> <ArrowRight size={16}/> Employee portal</Link></Heading>
    <FilterBar f={f} set={set}/>{q.isError&&<QueryError error={q.error}/>}
    <div className="stats-grid">{cards.map(c=><div className="stat-card" key={c.label}><span className="stat-icon"><c.icon size={21}/></span><span className="stat-label">{c.label}</span><strong>{q.isLoading?'—':c.value}</strong><small>{c.caption}</small></div>)}</div>
    <div className="dashboard-grid"><section className="panel"><div className="panel-heading"><div><div className="eyebrow">PROGRESS</div><h2>Signature completion</h2></div><Activity size={22}/></div>
      <div className="progress-layout"><div className="donut" style={{background:'conic-gradient(var(--cyan) '+pct+'%, rgba(0,0,0,.08) 0)'}}><div><strong>{pct}%</strong><small>Signed</small></div></div>
      <div className="legend"><span><i className="cyan-dot"/> Signed <strong>{signed}</strong></span><span><i className="gray-dot"/> Pending <strong>{total-signed}</strong></span></div></div>
    </section><section className="panel activity-panel"><div className="panel-heading"><div><div className="eyebrow">LIVE WORKFLOW</div><h2>Collection progress</h2></div><Milk size={22}/></div>
      <div className="progress-line"><span>Collected</span><strong>{collected} / {signed}</strong></div><div className="track"><i style={{width:(signed?Math.min(100,collected/signed*100):0)+'%'}}/></div>
      <p>Collection is confirmed separately by a milk collection officer.</p>
    </section></div>
    <section className="panel table-panel"><div className="panel-heading"><div><div className="eyebrow">DAILY RECORDS</div><h2>Attendance activity</h2></div><Link className="outline" to="/admin/attendance">View records <ArrowRight size={16}/></Link></div>
      {q.isLoading?<Loading/>:<AttendanceTable items={q.data?.rows||[]} compact showSignatureImages mobileCards/>}</section></>
}
export function AttendancePage({canManage=false,canViewSignature=false}:{canManage?:boolean;canViewSignature?:boolean}){
  const [f,set]=useFilters(),[page,setPage]=useState(1),[selected,select]=useState<Attendance|null>(null),[manual,setManual]=useState(false);
  const q=useAttendance(f,page),qc=useQueryClient();
  const refresh=()=>{void qc.invalidateQueries({queryKey:['attendance']});select(null);setManual(false)};
  return <><Heading eyebrow="RECORDS" title="Attendance" description="Review attendance, signatures, arrival times, and milk collection.">
    <div className="actions"><ExportButtons f={f}/>{canManage&&<button className="primary" onClick={()=>setManual(true)}><Plus size={17}/> Add record</button>}</div></Heading>
    <FilterBar f={f} set={v=>{set(v);setPage(1)}} advanced/>
    <section className="panel table-panel"><div className="panel-heading"><h2>Attendance records</h2><span className="muted">{q.data?.stats.total??0} records</span></div>
    {q.isLoading?<Loading/>:q.isError?<QueryError error={q.error}/>:<AttendanceTable items={q.data?.rows||[]} onAction={canManage?select:undefined} showSignatureImages={canViewSignature} mobileCards/>}
    <div className="pagination"><button className="outline" disabled={page<=1} onClick={()=>setPage(page-1)}>Previous</button><span>Page {page}</span><button className="outline" disabled={page*50>=Number(q.data?.stats.total||0)} onClick={()=>setPage(page+1)}>Next</button></div></section>
    {selected&&<AttendanceEditor a={selected} canViewSignature={canViewSignature} close={()=>select(null)} done={refresh}/>}
    {manual&&<ManualRecord close={()=>setManual(false)} done={refresh}/>}</>
}
function AttendanceEditor({a,close,done,canViewSignature}:{a:Attendance;close:()=>void;done:()=>void;canViewSignature:boolean}){
  const [date,setDate]=useState(a.attendance_date),[shift,setShift]=useState(a.shift),[arrival,setArrival]=useState(a.arrival_time.slice(0,5)),[reason,setReason]=useState(''),[error,setError]=useState('');
  const [status,setStatus]=useState(a.status),[preview,setPreview]=useState(false);
  async function save(voidSig=false){try{if(voidSig)await post('/admin/attendance/'+a.id+'/void-signature',{reason});else await patch('/admin/attendance/'+a.id,{date,shift,arrival,status,reason});done()}catch(e){setError((e as Error).message)}}
  return <Modal title="Attendance details" onClose={close}><p><strong>{a.name}</strong> · {a.employee_code}</p><div className="form-grid">
    <label>Date<input type="date" value={date} onChange={e=>setDate(e.target.value)}/></label><label>Shift<Select label="Shift" value={shift} onChange={v=>setShift(v as typeof shift)}><option value="MORNING">Morning</option><option value="EVENING">Evening</option></Select></label>
    <label>Arrival<input type="time" value={arrival} onChange={e=>setArrival(e.target.value)}/></label><label>Status<Select label="Status" value={status} onChange={setStatus}><option value="ELIGIBLE">Eligible</option><option value="ARCHIVED">Archived</option></Select></label></div>
    <label>Reason<input value={reason} onChange={e=>setReason(e.target.value)} placeholder="Required for corrections"/></label>
    {a.signature_status==='SIGNED'&&canViewSignature&&<><button className="outline" onClick={()=>setPreview(!preview)}>Preview signature</button>{preview&&<img className="signature-preview" src={apiUrl('/admin/attendance/'+a.id+'/signature')} crossOrigin={apiCredentials==='include'?'use-credentials':undefined} alt="Recorded signature" onError={e=>{e.currentTarget.alt='Signature image unavailable; allow the employee to sign again.'}}/>}</>}
    {a.signature_status==='SIGNED'&&<Notice>Allowing a new signature keeps the existing milk collection record. The employee can sign again from the employee portal.</Notice>}
    {error&&<Notice error>{error}</Notice>}<div className="actions">{a.signature_status==='SIGNED'&&<button className="outline" disabled={reason.trim().length<3} onClick={()=>save(true)}>Allow employee to re-sign</button>}
    <button className="primary" disabled={reason.trim().length<3} onClick={()=>save()}>Save correction</button></div></Modal>
}
function ManualRecord({close,done}:{close:()=>void;done:()=>void}){
  const [employee,setEmployee]=useState(''),[date,setDate]=useState(today()),[shift,setShift]=useState('MORNING'),[arrival,setArrival]=useState('07:00'),[reason,setReason]=useState(''),[error,setError]=useState('');
  async function save(e:React.FormEvent){e.preventDefault();try{await post('/admin/attendance',{employeeId:Number(employee),date,shift,arrival,reason});done()}catch(e){setError((e as Error).message)}}
  return <Modal title="Add attendance record" onClose={close}><form onSubmit={save}><label>Internal employee ID<input required type="number" min="1" value={employee} onChange={e=>setEmployee(e.target.value)}/></label>
    <div className="form-grid"><label>Date<input type="date" required value={date} onChange={e=>setDate(e.target.value)}/></label><label>Shift<Select label="Shift" value={shift} onChange={setShift}><option value="MORNING">Morning</option><option value="EVENING">Evening</option></Select></label>
    <label>Arrival<input type="time" required value={arrival} onChange={e=>setArrival(e.target.value)}/></label></div><label>Reason<input required minLength={3} value={reason} onChange={e=>setReason(e.target.value)}/></label>
    {error&&<Notice error>{error}</Notice>}<button className="primary">Create record</button></form></Modal>
}
type Sheet={name:string;header:number;headers:string[];mapping:Record<string,number>};
type UploadInfo={id:number;sheets:Sheet[];duplicate:boolean};
type ImportDraft=UploadInfo&{fileName:string;sheet:string;header:number;mapping:Record<string,number>;preview?:any};
function preferredSheet(sheets:Sheet[]):Sheet|undefined {
  return sheets.find(s=>s.mapping?.name>=0&&s.mapping?.arrival>=0)??sheets[0];
}
export function ImportsPage(){
  const qc=useQueryClient(),history=useQuery({queryKey:['imports'],queryFn:()=>api<any[]>('/imports'),refetchInterval:import.meta.env.PROD?30000:false});
  const [date,setDate]=useState(today()),[files,setFiles]=useState<File[]>([]),[drafts,setDrafts]=useState<ImportDraft[]>([]),[error,setError]=useState(''),[busy,setBusy]=useState(false),[detail,setDetail]=useState<any>(null),[edit,setEdit]=useState<any>(null),[purge,setPurge]=useState<any>(null),[message,setMessage]=useState('');
  function changeDraft(index:number,patch:Partial<ImportDraft>){setDrafts(prev=>prev.map((d,i)=>i===index?{...d,...patch}:d))}
  function selectSheet(index:number,name:string){
    const d=drafts[index],sheet=d?.sheets.find(s=>s.name===name);if(sheet)changeDraft(index,{sheet:sheet.name,header:sheet.header,mapping:sheet.mapping,preview:undefined});
  }
  async function upload(e:React.FormEvent){
    e.preventDefault();if(!files.length)return;if(files.length>20){setError('Select up to 20 workbooks at a time');return}const oversized=files.find(file=>file.size>maxUploadMb*1024*1024);if(oversized){setError(`${oversized.name} is larger than the ${maxUploadMb} MB upload limit`);return}
    setBusy(true);setError('');setMessage('');
    const results:ImportDraft[]=[],failures:string[]=[];
    for(const file of files){
      const form=new FormData();form.append('file',file);form.append('date',date);
      try{const x=await api<UploadInfo>('/imports/preview',{method:'POST',body:form});
        const sheets=Array.isArray(x?.sheets)?x.sheets:[],first=preferredSheet(sheets);if(!first){failures.push(file.name+': no worksheet found');continue}
        results.push({...x,sheets,fileName:file.name,sheet:first.name,header:first.header,mapping:first.mapping});
      }catch(err){failures.push(file.name+': '+(err as Error).message)}
    }
    setDrafts(results);setFiles([]);setBusy(false);
    if(failures.length)setError(failures.join(' · '));
  }
  async function mapAll(){
    setError('');
    const invalid=drafts.filter(d=>{
      const headers=Array.isArray(d.sheets?.find(s=>s.name===d.sheet)?.headers)?d.sheets.find(s=>s.name===d.sheet)!.headers:[];
      const selectedCode=Number.isInteger(d.mapping?.code)&&d.mapping.code>=0?String(headers[d.mapping.code]||'').trim():'',looksLikeRowNumber=/^(no\.?|row|serial(?:\s*no\.?)?|sequence)$/i.test(selectedCode);
      return !d.sheet||!Number.isInteger(d.header)||d.header<0||!Number.isInteger(d.mapping?.name)||!Number.isInteger(d.mapping?.arrival)||d.mapping.name<0||d.mapping.arrival<0||d.mapping.name>=headers.length||d.mapping.arrival>=headers.length||looksLikeRowNumber;
    });
    if(invalid.length){setError('Before previewing, choose a worksheet and map Name and Arrival time for: '+invalid.map(d=>d.fileName).join(', ')+'. Employee ID and Department can stay “Not mapped” if absent. Do not map a No. or row number column as Employee ID.');return}
    setBusy(true);
    const results=await Promise.allSettled(drafts.map(d=>post('/imports/'+d.id+'/map',{sheet:d.sheet,header:d.header,mapping:d.mapping})));
    setDrafts(prev=>prev.map((d,i)=>results[i].status==='fulfilled'?{...d,preview:results[i].value}:d));
    const failed=results.map((r,i)=>r.status==='rejected'?drafts[i].fileName+': '+(r.reason as Error).message:null).filter(Boolean);
    setError(failed.join(' · '));setBusy(false);
  }
  async function confirmAll(){
    setBusy(true);setError('');
    try{
      const result=await post('/imports/confirm-multiple',{ids:drafts.map(d=>d.id)}) as any;
      setMessage(`Confirmed ${result.confirmed} files. Created ${result.attendanceCreated} attendance records and skipped ${result.duplicateRows} duplicate rows.`);
      setDrafts([]);void qc.invalidateQueries();
    }catch(e){setError((e as Error).message)}finally{setBusy(false)}
  }
  async function openPurge(item:any){setError('');try{setPurge(await api('/imports/'+item.id+'/purge-impact'))}catch(e){setError((e as Error).message)}}
  async function purgeImport(id:number){
    await post('/imports/'+id+'/purge',{confirm:true});setPurge(null);void history.refetch();
  }
  const allPreviewed=drafts.length>0&&drafts.every(d=>d.preview);
  return <><Heading eyebrow="DATA INGESTION" title="Excel imports" description="Upload biometric exports, review exceptions and confirm daily attendance."/>
    {error&&<Notice error>{error}</Notice>}{message&&<Notice>{message} <Link to="/admin/attendance">View attendance</Link></Notice>}
    {!drafts.length?<section className="panel"><div className="panel-heading"><div><div className="eyebrow">NEW IMPORT</div><h2>Upload workbooks</h2></div><FileSpreadsheet size={23}/></div>
      <form onSubmit={upload}><label>Attendance date<input type="date" required value={date} onChange={e=>setDate(e.target.value)}/></label>
        <label className="dropzone" onDragOver={e=>e.preventDefault()} onDrop={e=>{e.preventDefault();setFiles(Array.from(e.dataTransfer.files).filter(f=>/\.(xls|xlsx|csv)$/i.test(f.name)))}}>
          <Upload size={26}/><strong>{files.length?files.map(f=>f.name).join(', '):'Choose or drop workbooks'}</strong><small>Select multiple XLS, XLSX or CSV files · up to 20 files · {maxUploadMb} MB each</small><input multiple type="file" accept=".xls,.xlsx,.csv,application/vnd.ms-excel,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv" onChange={e=>setFiles(Array.from(e.target.files||[]))}/></label>
        <button className="primary" disabled={!files.length||busy}>{busy?'Uploading…':'Upload selected files'} <ArrowRight size={16}/></button></form></section>:
      <section className="panel"><div className="panel-heading"><div><div className="eyebrow">IMPORT REVIEW</div><h2>Review {drafts.length} workbooks</h2></div><Badge value="PREVIEW REQUIRED"/></div>
        <Notice><strong>Required fields:</strong> Map <strong>Name</strong> and <strong>Arrival time</strong> for every file. Map <strong>Employee ID</strong> only when the column contains a real staff ID. A <strong>No.</strong> or row number is not an employee ID. Department is optional. After mapping, choose <strong>Preview every file</strong>. When all files show <strong>PREVIEWED</strong>, choose <strong>Confirm all files</strong> below to save attendance.</Notice>
        {drafts.map((d,index)=>{const current=d.sheets.find(s=>s.name===d.sheet);return <section className="preview-block" key={d.id}><div className="panel-heading"><h3>{d.fileName}</h3><Badge value={d.preview?'PREVIEWED':'UPLOADED'}/></div>
          {d.duplicate&&<Notice error>This file was previously confirmed for this date. Existing matching attendance records will be skipped.</Notice>}
          <div className="form-grid"><label>Worksheet<Select label={'Worksheet '+d.fileName} value={d.sheet} onChange={v=>selectSheet(index,v)}>{d.sheets.map(s=><option key={s.name}>{s.name}</option>)}</Select></label>
          <label>Header row<input type="number" min="1" max="101" value={d.header+1} onChange={e=>changeDraft(index,{header:Number(e.target.value)-1,preview:undefined})}/></label>
          {(['code','name','department','arrival'] as const).map(k=><label key={k}>{{code:'Employee ID (optional)',name:'Name (required)',department:'Department (optional)',arrival:'Arrival time (required)'}[k]}
            <Select label={k+' '+d.fileName} value={String(d.mapping[k]??-1)} onChange={v=>changeDraft(index,{mapping:{...d.mapping,[k]:Number(v)},preview:undefined})}><option value="-1">Not mapped</option>{current?.headers.map((h,i)=><option key={i} value={i}>{i+1}. {h||'Unnamed column'}</option>)}</Select></label>)}</div>
          {d.mapping.code<0&&<p>For a file without employee IDs, SDAS links only exact unique names already in the employee directory. Unmatched or duplicate names stay in the exceptions list.</p>}
          {d.preview&&<><div className="summary-chips">{Object.entries(d.preview.totals).map(([k,v])=><Badge key={k} value={k+' · '+v}/>)}</div>
            <div className="table-scroll"><table><thead><tr><th>Row</th><th>ID</th><th>Name</th><th>Arrival</th><th>Result</th></tr></thead><tbody>{d.preview.rows.map((r:any)=><tr key={r.number}><td>{r.number}</td><td>{r.code}</td><td>{r.name}</td><td>{r.time||r.raw||'—'}</td><td><Badge value={r.status}/><small>{r.error}</small></td></tr>)}</tbody></table></div><p>Showing up to 200 of {d.preview.total} rows.</p></>}
        </section>})}
        <div className="actions"><button className="outline" disabled={busy} onClick={()=>setDrafts([])}>Cancel all</button><button className="outline" disabled={busy} onClick={mapAll}>{busy?'Previewing…':'Preview every file'}</button>
          {allPreviewed&&<button className="primary" disabled={busy} onClick={confirmAll}><Check size={17}/> Confirm all {drafts.length} files and import attendance</button>}</div>
        {allPreviewed&&<Notice>All {drafts.length} workbooks are previewed. Select <strong>Confirm all {drafts.length} files and import attendance</strong> above to save their attendance records.</Notice>}
      </section>}
    <section className="panel table-panel"><div className="panel-heading"><h2>Import history</h2></div>
      {history.isLoading?<Loading/>:history.isError?<QueryError error={history.error}/>:!history.data?.length?<Empty title="No imports yet">Uploaded workbooks will appear here.</Empty>:
      <div className="table-scroll"><table><thead><tr><th>File</th><th>Date</th><th>Status</th><th>Actions</th></tr></thead><tbody>{history.data.map(r=><tr key={r.id}><td><strong>{r.original_filename}</strong><small>Batch #{r.id}</small></td><td>{r.attendance_date}</td><td><Badge value={r.status}/></td><td><div className="actions row-actions">
        <button className="outline" onClick={async()=>{try{setDetail(await api('/imports/'+r.id))}catch(e){setError((e as Error).message)}}}>Details</button>
        {r.status!=='ARCHIVED'&&<button className="outline" aria-label={'Edit import '+r.id} onClick={()=>setEdit(r)}><Pencil size={15}/> Edit</button>}
        {r.status==='ARCHIVED'?<button className="outline" onClick={async()=>{const reason=window.prompt('Reason for restoring this import');if(!reason)return;try{await post('/imports/'+r.id+'/restore',{reason});void history.refetch()}catch(e){setError((e as Error).message)}}}><RotateCcw size={15}/> Restore</button>:
          <button className="outline" onClick={async()=>{const reason=window.prompt('Reason for archiving this import');if(!reason)return;try{await post('/imports/'+r.id+'/archive',{reason});void history.refetch()}catch(e){setError((e as Error).message)}}}><Archive size={15}/> Archive</button>}
        <button className="outline danger-action" onClick={()=>openPurge(r)}><Trash2 size={15}/> Delete permanently</button>
        </div></td></tr>)}</tbody></table></div>}</section>
    {detail&&<Modal title={'Import #'+detail.batch.id} onClose={()=>setDetail(null)}><p>{detail.batch.original_filename} · {detail.batch.attendance_date}</p>
      <div className="summary-chips">{Object.entries(detail.batch.totals_json||{}).map(([k,v])=><Badge key={k} value={k+' · '+v}/>)}</div>
      <h3>Exceptions</h3>{Array.isArray(detail.exceptions)&&detail.exceptions.length?detail.exceptions.map((r:any)=><p key={r.id}>Row {r.source_row_number} · {r.source_name} · {r.error_message||r.validation_status}</p>):<p>No exceptions recorded.</p>}
      <button className="outline" onClick={async()=>{const reason=window.prompt('Reason for reprocessing');if(!reason)return;try{const x=await post('/imports/'+detail.batch.id+'/reprocess',{reason}) as UploadInfo;const first=preferredSheet(x.sheets);if(!first)throw new Error('No worksheet was found');setDrafts([{...x,fileName:detail.batch.original_filename,sheet:first.name,header:first.header,mapping:first.mapping}]);setDetail(null);void history.refetch();setMessage('Review the workbook mapping before continuing.')}catch(e){setError((e as Error).message)}}}><RefreshCw size={16}/> Reprocess</button>
    </Modal>}
    {edit&&<ImportEditor item={edit} close={()=>setEdit(null)} done={()=>{setEdit(null);void history.refetch()}}/>}
    {purge&&<PurgeImport item={purge} close={()=>setPurge(null)} confirm={purgeImport} />}
  </>
}
function PurgeImport({item,close,confirm}:{item:any;close:()=>void;confirm:(id:number)=>Promise<void>}){
  const [error,setError]=useState(''),[busy,setBusy]=useState(false);
  const impact=item.impact;
  async function remove(){setBusy(true);setError('');try{await confirm(item.batch.id)}catch(e){setError((e as Error).message)}finally{setBusy(false)}}
  return <Modal title="Permanently delete import" onClose={close}><p><strong>{item.batch.original_filename}</strong> · Batch #{item.batch.id}</p>
    <Notice error>This permanently deletes the uploaded file and import history, plus attendance, signature, and milk collection records created from this batch. Employee directory records will remain. This cannot be undone.</Notice>
    <div className="purge-impact"><span>Attendance records <strong>{impact.attendance}</strong></span><span>Signature records <strong>{impact.signatures}</strong></span><span>Milk collection records <strong>{impact.collections}</strong></span></div>
    {error&&<Notice error>{error}</Notice>}<div className="actions"><button className="outline" disabled={busy} onClick={close}>Cancel</button><button className="primary" disabled={busy} onClick={remove}><Trash2 size={16}/>{busy?'Deleting…':'Delete permanently'}</button></div>
  </Modal>
}
function ImportEditor({item,close,done}:{item:any;close:()=>void;done:()=>void}){
  const [filename,setFilename]=useState(item.original_filename),[date,setDate]=useState(String(item.attendance_date).slice(0,10)),[reason,setReason]=useState(''),[error,setError]=useState('');
  async function save(e:React.FormEvent){e.preventDefault();try{await patch('/imports/'+item.id,{filename,date,reason});done()}catch(e){setError((e as Error).message)}}
  const confirmed=item.status==='CONFIRMED';
  return <Modal title="Edit import details" onClose={close}><form onSubmit={save}>
    <label>File name<input required maxLength={255} value={filename} onChange={e=>setFilename(e.target.value)}/></label>
    <label>Attendance date<input required type="date" disabled={confirmed} value={date} onChange={e=>setDate(e.target.value)}/></label>
    {confirmed&&<Notice>Confirmed import dates are locked because attendance records may already have signatures or collection records.</Notice>}
    <label>Reason for change<input required minLength={3} value={reason} onChange={e=>setReason(e.target.value)}/></label>
    {error&&<Notice error>{error}</Notice>}<button className="primary">Save changes</button>
  </form></Modal>
}
export function EmployeesPage(){
  const [q,setQ]=useState(''),[search,setSearch]=useState(''),[page,setPage]=useState(1),[edit,setEdit]=useState<any>(null);
  useEffect(()=>{const timer=window.setTimeout(()=>setSearch(q.trim()),250);return()=>window.clearTimeout(timer)},[q]);
  const list=useQuery({queryKey:['employees',search,page],queryFn:()=>api<any[]>('/admin/employees?'+queryString({q:search,page:String(page)}))});
  const qc=useQueryClient();
  return <><Heading eyebrow="DIRECTORY" title="Employees" description="Manage employee identities and departments."><button className="primary" onClick={()=>setEdit({code:'',name:'',department:'',active:true})}><Plus size={17}/> Add employee</button></Heading>
    <div className="filter-box"><label className="input-icon"><Search size={18}/><input placeholder="Search employees" value={q} onChange={e=>{setQ(e.target.value);setPage(1)}}/></label></div>
    <section className="panel table-panel">{list.isLoading?<Loading/>:list.isError?<QueryError error={list.error}/>:!list.data?.length?<Empty title="No employees found"/>:
      <div className="table-scroll"><table><thead><tr><th>Employee</th><th>Code</th><th>Department</th><th>Status</th><th/></tr></thead><tbody>{list.data.map(r=><tr key={r.id}><td><strong>{r.full_name}</strong></td><td>{r.employee_code}</td><td>{r.department||'—'}</td><td><Badge value={r.is_active?'ACTIVE':'INACTIVE'}/></td><td><button className="outline" onClick={()=>setEdit({id:r.id,code:r.employee_code,name:r.full_name,department:r.department||'',active:!!r.is_active})}>Edit</button></td></tr>)}</tbody></table></div>}
      <div className="pagination"><button className="outline" disabled={page===1} onClick={()=>setPage(page-1)}>Previous</button><span>Page {page}</span><button className="outline" disabled={(list.data?.length||0)<100} onClick={()=>setPage(page+1)}>Next</button></div></section>
    {edit&&<EmployeeEditor item={edit} close={()=>setEdit(null)} done={()=>{setEdit(null);void qc.invalidateQueries({queryKey:['employees']})}}/>}</>
}
function EmployeeEditor({item,close,done}:{item:any;close:()=>void;done:()=>void}){
  const [v,set]=useState(item),[error,setError]=useState('');
  async function save(e:React.FormEvent){e.preventDefault();try{if(item.id)await patch('/admin/employees/'+item.id,v);else await post('/admin/employees',v);done()}catch(e){setError((e as Error).message)}}
  return <Modal title={item.id?'Edit employee':'Add employee'} onClose={close}><form onSubmit={save}>
    {(['code','name','department'] as const).map(k=><label key={k}>{{code:'Employee code',name:'Full name',department:'Department'}[k]}<input required={k!=='department'} value={v[k]} onChange={e=>set({...v,[k]:e.target.value})}/></label>)}
    <label className="check-label"><input type="checkbox" checked={v.active} onChange={e=>set({...v,active:e.target.checked})}/> Active employee</label>
    {error&&<Notice error>{error}</Notice>}<button className="primary">Save employee</button></form></Modal>
}
export function CollectionPage({canConfirm=false}:{canConfirm?:boolean}){
  const [f,set]=useFilters(),[selected,setSelected]=useState<Attendance|null>(null),[status,setStatus]=useState('COLLECTED'),[note,setNote]=useState(''),[error,setError]=useState(''),[quantity,setQuantity]=useState(''),[confirming,setConfirming]=useState<number[]>([]);
  const q=useQuery({queryKey:['collection',f],queryFn:()=>api<Attendance[]>('/collection?'+queryString({...f})),refetchInterval:import.meta.env.PROD?10000:false}),qc=useQueryClient();
  async function confirmHandover(a:Attendance){if(confirming.includes(a.id))return;setError('');setConfirming(prev=>[...prev,a.id]);try{await post('/collection/'+a.id+'/confirm',{status:'COLLECTED'});}catch(e){setError((e as Error).message)}finally{setConfirming(prev=>prev.filter(id=>id!==a.id));void qc.invalidateQueries({queryKey:['collection']});void qc.invalidateQueries({queryKey:['attendance']});}}
  async function save(){if(!selected)return;try{
    const b={status,note,...(quantity?{quantity:Number(quantity)}:{})};
    if(selected.collection_status==='NOT_RECORDED')await post('/collection/'+selected.id+'/confirm',b);else await patch('/collection/'+selected.id,b);
    setSelected(null);void qc.invalidateQueries({queryKey:['collection']});
  }catch(e){setError((e as Error).message)}}
  return <><Heading eyebrow="DISTRIBUTION" title="Milk collection" description="Confirm handover for employees with an active signature."><ExportButtons f={{...f,signature:'SIGNED'}}/></Heading>
    {error&&<Notice error>{error}</Notice>}<FilterBar f={f} set={set} searchable/><section className="panel table-panel"><div className="panel-heading"><h2>Signed employees</h2><span className="muted">{q.data?.length||0} records</span></div>
      {q.isLoading?<Loading/>:q.isError?<QueryError error={q.error}/>:<AttendanceTable items={q.data||[]} onConfirmCollection={canConfirm?confirmHandover:undefined} confirmingCollection={confirming} showSignatureImages mobileCards onAction={!canConfirm?a=>{setSelected(a);setStatus(a.collection_status==='NOT_RECORDED'?'COLLECTED':a.collection_status);setNote('');setQuantity('');setError('')}:undefined}/>}</section>
    {selected&&<Modal title="Confirm milk collection" onClose={()=>setSelected(null)}><p><strong>{selected.name}</strong> · {selected.shift}</p>
      <label>Collection status<Select label="Collection status" value={status} onChange={setStatus}>{['COLLECTED','NOT_COLLECTED','EXCEPTION'].map(s=><option key={s}>{s}</option>)}</Select></label>
      <label>Note {selected.collection_status!=='NOT_RECORDED'&&'(correction reason)'}<input value={note} onChange={e=>setNote(e.target.value)}/></label>
      <label>Quantity (if enabled)<input type="number" min="0.01" step="0.01" value={quantity} onChange={e=>setQuantity(e.target.value)}/></label>
      {error&&<Notice error>{error}</Notice>}<button className="primary" disabled={selected.collection_status!=='NOT_RECORDED'&&note.trim().length<3} onClick={save}>Confirm</button></Modal>}</>
}
export function ReportsPage(){
  const [f,set]=useFilters(),[mode,setMode]=useState(''),[error,setError]=useState('');
  const qs=queryString({...f}),q=useQuery({queryKey:['report',f],queryFn:()=>api<Attendance[]>('/reports/daily?'+qs)});
  const assignment=useQuery({queryKey:['assignment',f,mode],queryFn:()=>api<any[]>('/reports/assignment?'+qs+'&mode='+mode),enabled:!!mode});
  async function download(format:string){
    setError('');try{const r=await fetch(apiUrl('/reports/export.'+format+'?'+qs),{credentials:apiCredentials});if(!r.ok)throw new Error((await r.json()).message);const blob=await r.blob(),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='sdas-'+f.date+'.'+format;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000)}catch(e){setError((e as Error).message)}
  }
  return <><Heading eyebrow="ANALYTICS" title="Reports & exports" description="Filter attendance records and download a matching report."/>
    <FilterBar f={f} set={set} advanced/><section className="panel table-panel"><div className="panel-heading"><div><h2>Report preview</h2><p>{f.date} · {f.shift||'All shifts'} · {q.data?.length||0} records</p></div>
      <div className="actions">{['xlsx','pdf','csv'].map(x=><button key={x} className="outline" disabled={q.isLoading||q.isError} onClick={()=>download(x)}><Download size={15}/> {x.toUpperCase()}</button>)}</div></div>
      {error&&<Notice error>{error}</Notice>}{q.isLoading?<Loading/>:q.isError?<QueryError error={q.error}/>:<AttendanceTable items={(q.data||[]).slice(0,200)} showSignatureImages mobileCards/>}
      {(q.data?.length||0)>200&&<p>Preview limited to 200 rows. Exports include all matching rows.</p>}</section>
    <section className="panel"><h2>Roster assignment</h2><p>Employees not in the report are not automatically considered absent.</p>
      <div className="actions"><button className={mode==='IN'?'primary':'outline'} onClick={()=>setMode('IN')}>In this attendance report</button><button className={mode==='OUT'?'primary':'outline'} onClick={()=>setMode('OUT')}>Not in this attendance report</button></div>
      {mode&&(assignment.isLoading?<Loading/>:assignment.isError?<QueryError error={assignment.error}/>:<div className="simple-list">{assignment.data?.map(r=><div key={r.id}><strong>{r.name}</strong> · {r.employee_code} · {r.department||'—'}</div>)}</div>)}</section></>
}
export function UsersPage(){
  const q=useQuery({queryKey:['users'],queryFn:()=>api<any[]>('/admin/users')}),roles=useQuery({queryKey:['roles'],queryFn:()=>api<any[]>('/admin/roles')});
  const [edit,setEdit]=useState<any>(null),[error,setError]=useState(''),[resetTarget,setResetTarget]=useState<any>(null),[resetPassword,setResetPassword]=useState(''),[resetError,setResetError]=useState(''),[busy,setBusy]=useState(false),qc=useQueryClient();
  const passwordPattern='(?=.*[a-z])(?=.*[A-Z])(?=.*[0-9])(?=.*[^A-Za-z0-9]).{6,72}';
  const passwordHelp='Use 6 to 72 characters with at least one uppercase letter, one lowercase letter, one number, and one special character.';
  async function save(e:React.FormEvent){e.preventDefault();setError('');try{if(edit.id)await patch('/admin/users/'+edit.id,edit);else await post('/admin/users',edit);setEdit(null);void qc.invalidateQueries({queryKey:['users']})}catch(e){setError((e as Error).message)}}
  async function deactivate(r:any){if(!window.confirm(`Deactivate ${r.full_name}? They will lose access, and their audit history will remain.`))return;setError('');try{await api('/admin/users/'+r.id,{method:'DELETE'});void qc.invalidateQueries({queryKey:['users']})}catch(e){setError((e as Error).message)}}
  async function reset(e:React.FormEvent){e.preventDefault();if(!resetTarget)return;setBusy(true);setResetError('');try{await post('/admin/users/'+resetTarget.id+'/reset-password',{password:resetPassword});setResetTarget(null);setResetPassword('');void qc.invalidateQueries({queryKey:['users']})}catch(e){setResetError((e as Error).message)}finally{setBusy(false)}}
  return <><Heading eyebrow="ACCESS CONTROL" title="Users & roles" description="Manage staff accounts and their permissions."><button className="primary" onClick={()=>{setError('');setEdit({name:'',username:'',roleId:2,active:true,password:''})}}><Plus size={17}/> Add user</button></Heading>
    {error&&<Notice error>{error}</Notice>}<section className="panel table-panel">{q.isLoading?<Loading/>:q.isError?<QueryError error={q.error}/>:<div className="table-scroll"><table><thead><tr><th>User</th><th>Username</th><th>Role</th><th>Status</th><th>Actions</th></tr></thead><tbody>
      {q.data?.map(r=><tr key={r.id}><td><strong>{r.full_name}</strong></td><td>{r.username}</td><td>{r.role}</td><td><Badge value={r.is_active?'ACTIVE':'INACTIVE'}/></td>
      <td><div className="actions row-actions"><button className="outline" onClick={()=>{setError('');setEdit({id:r.id,name:r.full_name,username:r.username,roleId:r.role_id,active:!!r.is_active})}}>View / Edit</button>{!!r.is_active&&<button className="outline danger-action" onClick={()=>void deactivate(r)}>Deactivate</button>}</div></td></tr>)}</tbody></table></div>}</section>
    {edit&&<Modal title={edit.id?'Edit user':'Add user'} onClose={()=>setEdit(null)}><form onSubmit={save}>
      {(['name','username'] as const).map(k=><label key={k}>{k==='name'?'Full name':'Username'}<input required value={edit[k]} onChange={e=>setEdit({...edit,[k]:e.target.value})}/></label>)}
      <label>Role<Select label="Role" value={String(edit.roleId)} onChange={v=>setEdit({...edit,roleId:Number(v)})}>{roles.data?.map(r=><option key={r.id} value={r.id}>{r.name}</option>)}</Select></label>
      {!edit.id&&<label>Initial password<input required minLength={6} maxLength={72} pattern={passwordPattern} title={passwordHelp} type="password" autoComplete="new-password" value={edit.password} onChange={e=>setEdit({...edit,password:e.target.value})}/><small>{passwordHelp}</small></label>}
      <label className="check-label"><input type="checkbox" checked={edit.active} onChange={e=>setEdit({...edit,active:e.target.checked})}/> Active account</label>
      {error&&<Notice error>{error}</Notice>}<button className="primary">Save user</button></form>
      {edit.id&&<button className="outline" onClick={()=>{setResetTarget(edit);setResetPassword('');setResetError('')}}>Reset password</button>}</Modal>}
    {resetTarget&&<Modal title={'Reset password for '+resetTarget.name} onClose={()=>setResetTarget(null)}><form onSubmit={reset}><label>New password<input required minLength={6} maxLength={72} pattern={passwordPattern} title={passwordHelp} type="password" autoComplete="new-password" value={resetPassword} onChange={e=>setResetPassword(e.target.value)}/><small>{passwordHelp}</small></label>{resetError&&<Notice error>{resetError}</Notice>}<button className="primary" disabled={busy}>{busy?'Saving…':'Save new password'}</button></form></Modal>}</>;
}
export function AuditPage(){
  const [page,setPage]=useState(1),[selected,setSelected]=useState<any>(null);
  const q=useQuery({queryKey:['audit',page],queryFn:()=>api<any[]>('/admin/audit-logs?page='+page)});
  return <><Heading eyebrow="GOVERNANCE" title="Audit logs" description="Review recorded administrative and attendance events."/>
    <section className="panel table-panel">{q.isLoading?<Loading/>:q.isError?<QueryError error={q.error}/>:!q.data?.length?<Empty/>:<div className="table-scroll"><table><thead><tr><th>Action</th><th>Actor</th><th>Target</th><th>Time (UTC)</th><th/></tr></thead><tbody>
      {q.data.map(r=><tr key={r.id}><td><strong>{r.action}</strong></td><td>{r.actor||'Public / system'}</td><td>{r.entity_type} {r.entity_id&&'#'+r.entity_id}</td><td>{r.created_at}</td><td><button className="outline" onClick={()=>setSelected(r)}>Details</button></td></tr>)}</tbody></table></div>}
      <div className="pagination"><button className="outline" disabled={page===1} onClick={()=>setPage(page-1)}>Previous</button><span>Page {page}</span><button className="outline" disabled={(q.data?.length||0)<100} onClick={()=>setPage(page+1)}>Next</button></div></section>
    {selected&&<Modal title="Audit event" onClose={()=>setSelected(null)}><pre>{JSON.stringify(selected,null,2)}</pre></Modal>}</>
}
export function SettingsPage(){
  const q=useQuery({queryKey:['settings'],queryFn:()=>api<any>('/admin/settings')}),qc=useQueryClient();
  const [edit,setEdit]=useState<any>(null),[error,setError]=useState(''),[message,setMessage]=useState('');
  if(q.isLoading)return <Loading/>;if(q.isError)return <QueryError error={q.error}/>;
  const v=edit||{...q.data.general,windows:q.data.windows,effectiveDate:today(),reason:''};
  async function save(e:React.FormEvent){e.preventDefault();try{await patch('/admin/settings',v);setEdit(null);setMessage('Settings saved. Shift rules apply from the effective date.');setError('');void qc.invalidateQueries({queryKey:['settings']})}catch(e){setError((e as Error).message)}}
  return <><Heading eyebrow="CONFIGURATION" title="System settings" description="Configure organisation details and effective shift windows."/>
    <section className="panel"><form onSubmit={save}><label>Organisation name<input required value={v.organisation} onChange={e=>setEdit({...v,organisation:e.target.value})}/></label>
      <label className="check-label"><input type="checkbox" checked={v.collectionEnabled} onChange={e=>setEdit({...v,collectionEnabled:e.target.checked})}/> Enable milk collection verification</label>
      <label className="check-label"><input type="checkbox" checked={v.quantityEnabled} onChange={e=>setEdit({...v,quantityEnabled:e.target.checked})}/> Record collection quantity</label>
      <label className="check-label"><input type="checkbox" checked={v.allowLateSigning} onChange={e=>setEdit({...v,allowLateSigning:e.target.checked})}/> Allow signature after the shift window for eligible attendance</label>
      <label className="check-label"><input type="checkbox" checked={v.allowLateSigning} onChange={e=>setEdit({...v,allowLateSigning:e.target.checked})}/> Allow signature after the shift window for eligible attendance</label>
      <h3>Shift windows</h3>{v.windows.map((w:any,i:number)=><div className="form-grid" key={w.code}><label>{w.code} start<input type="time" step="1" value={w.start} onChange={e=>setEdit({...v,windows:v.windows.map((x:any,j:number)=>j===i?{...x,start:e.target.value}:x)})}/></label>
        <label>{w.code} end<input type="time" step="1" value={w.end} onChange={e=>setEdit({...v,windows:v.windows.map((x:any,j:number)=>j===i?{...x,end:e.target.value}:x)})}/></label></div>)}
      <label>Effective date<input required type="date" min={today()} value={v.effectiveDate} onChange={e=>setEdit({...v,effectiveDate:e.target.value})}/></label>
      <label>Change reason<input required minLength={3} value={v.reason} onChange={e=>setEdit({...v,reason:e.target.value})}/></label>
      {error&&<Notice error>{error}</Notice>}{message&&<Notice>{message}</Notice>}<button className="primary">Save settings</button></form></section></>
}
