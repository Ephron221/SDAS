import React,{useEffect,useState} from 'react';
import { Link, Navigate, useNavigate, useLocation, Route, Routes } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, ArrowUpRight, CalendarDays, Check, ClipboardList, Clock3, FileSpreadsheet, LayoutDashboard, LockKeyhole, Menu, Moon, Settings, ShieldCheck, Signature, Sun, Users, UserRound, Milk, ScrollText, LogOut, Search, Fingerprint, ChevronRight } from 'lucide-react';
import { api, apiUrl, post, today, displayDate, type Shift, type Attendance } from './api';
import { Brand, Badge, Empty, Loading, Notice, SignaturePad, Success } from './components';
import { Dashboard, AttendancePage, ImportsPage, EmployeesPage, CollectionPage, ReportsPage, UsersPage, AuditPage, SettingsPage } from './staff';
const shiftLabels:Record<Shift,string>={MORNING:'Morning',EVENING:'Evening'};
type PublicInfo={date:string;time:string;organisation:string;allowLateSigning:boolean;windows:{code:Shift;start:string;end:string}[]};
export function PublicPage(){
  const info=useQuery({queryKey:['public-info'],queryFn:()=>api<PublicInfo>('/public/shifts'),refetchInterval:30000});
  const [shift,setShift]=useState<Shift>('MORNING'),[q,setQ]=useState(''),[search,setSearch]=useState(''),[selected,setSelected]=useState<Attendance|null>(null);
  const [drawing,setDrawing]=useState<any>(null),[state,setState]=useState<'search'|'confirm'|'sign'|'done'>('search'),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  useEffect(()=>{const t=setTimeout(()=>setSearch(q.trim()),300);return()=>clearTimeout(t)},[q]);
  const results=useQuery({queryKey:['public-search',shift,search],queryFn:()=>api<Attendance[]>('/public/employees/search?'+new URLSearchParams({q:search,shift})),enabled:search.length>=3&&state==='search'});
  const windows=Array.isArray(info.data?.windows)?info.data.windows:[];
  const win=windows.find(w=>w.code===shift);
  const open=!!win&&!!info.data&&(info.data.allowLateSigning||info.data.time>=win.start&&info.data.time<=win.end);
  function choose(s:Shift){setShift(s);setSelected(null);setState('search');setError('');setDrawing(null)}
  async function submit(){
    if(!drawing||!selected)return;setBusy(true);setError('');
    try{await post('/public/attendance/'+selected.id+'/signature',{...drawing,ticket:selected.ticket});setState('done');}
    catch(e){setError((e as Error).message+' Your drawing is still here if you need to retry.');}finally{setBusy(false)}
  }
  return <div className="public-page">
    <header className="public-header"><div className="public-nav"><Brand/><div className="nav-right"><span className="portal-label"><span className="live-dot"/> Employee portal</span><Link className="outline" to="/login"><LockKeyhole size={16}/> Staff access <ArrowUpRight size={15}/></Link></div></div></header>
    <main className="public-main">
      <div className="eyebrow"><span className="eyebrow-line"/> EMPLOYEE PORTAL</div>
      <section className="hero">
        <div className="hero-copy"><h1>Daily attendance,<br/><span>made simple.</span></h1><p>Find your attendance record, sign digitally, and proceed to milk collection.</p>
          <div className="hero-meta"><CalendarDays size={18}/><span>{displayDate(info.data?.date||today())}</span><span className="meta-divider"/><Clock3 size={18}/><span>Kigali time</span></div>
        </div>
        <div className="hero-art" aria-hidden="true"><div className="art-rings"/><div className="art-card"><div className="art-card-top"><span className="art-icon"><ClipboardList size={25}/></span><span className="art-dots">•••</span></div><div className="art-line long"/><div className="art-line"/><div className="art-sign"><Signature size={35}/><span/></div></div><div className="art-check"><Check size={23}/></div></div>
      </section>
      <section className="flow-section">
        <div className="section-heading"><div><div className="eyebrow"><span className="eyebrow-line"/> ATTENDANCE SIGN-IN</div><h2>{state==='search'?'Choose your shift':state==='confirm'?'Confirm your details':state==='sign'?'Add your signature':'Attendance complete'}</h2></div>
          <div className="step-indicator"><span className="active">1</span><i/><span className={state!=='search'?'active':''}>2</span><i/><span className={state==='sign'||state==='done'?'active':''}>3</span></div></div>
        {info.isError&&<Notice error>Service unavailable. Please try again.</Notice>}
        {state==='search'&&<>
          <div className="shift-grid">{(['MORNING','EVENING'] as Shift[]).map(s=>{
          const w=windows.find(x=>x.code===s);const Icon=s==='MORNING'?Sun:Moon;
            return <button key={s} className={'shift-card '+(shift===s?'selected':'')} onClick={()=>choose(s)}>
              <span className="shift-icon"><Icon size={26}/></span><span className="shift-copy"><strong>{shiftLabels[s]} shift</strong><small><Clock3 size={14}/> {w? w.start.slice(0,5)+' – '+w.end.slice(0,5):'Loading…'}</small></span><span className="radio">{shift===s&&<span/>}</span>
            </button>})}</div>
          <div className="search-panel"><div className="search-title"><span className="mini-icon"><Search size={19}/></span><div><h3>Find your name</h3><p>Enter at least 3 letters of your full name.</p></div></div>
            <label className="input-icon"><Search size={19}/><input value={q} onChange={e=>setQ(e.target.value)} placeholder="Search employee name" aria-label="Search employee name"/></label>
            {!open&&info.data&&<div className="subtle-note"><Clock3 size={16}/> This shift is currently closed for signing.</div>}
            {search.length>=3&&(results.isFetching?<Loading/>:results.isError?<Notice error>{results.error.message}</Notice>:results.data?.length?<div className="result-list">{results.data.map(a=><button key={a.id} onClick={()=>{setSelected(a);setState('confirm');setError('')}}><span className="avatar"><UserRound size={18}/></span><span><strong>{a.name}</strong><small>{a.department||'Department not specified'} · {a.arrival_time.slice(0,5)}</small></span>{a.signature_status==='SIGNED'?<Badge value="SIGNED"/>:<ChevronRight size={18}/>}</button>)}</div>:<Empty title="No matching employee">Check your spelling or contact the attendance officer.</Empty>)}
          </div>
        </>}
        {state==='confirm'&&selected&&<div className="panel"><p>Check these details before signing. If names match, verify your department with the attendance officer.</p><div className="detail-grid"><div><small>Name</small><strong>{selected.name}</strong></div><div><small>Department</small><strong>{selected.department||'—'}</strong></div><div><small>Arrival time</small><strong>{selected.arrival_time}</strong></div><div><small>Shift</small><strong>{shiftLabels[shift]}</strong></div><div><small>Attendance date</small><strong>{displayDate(info.data?.date||today())}</strong></div></div>
          {selected.signature_status==='SIGNED'&&<Notice>Your attendance has already been signed.</Notice>}
          <div className="actions"><button className="outline" onClick={()=>setState('search')}>Back</button><button className="primary" disabled={!open||selected.signature_status==='SIGNED'} onClick={()=>setState('sign')}>Confirm and sign <ArrowRight size={17}/></button></div></div>}
        {state==='sign'&&<div className="panel"><p>By submitting your signature, you acknowledge your attendance for this date and shift.</p><SignaturePad onChange={setDrawing}/>{error&&<Notice error>{error}</Notice>}
          <div className="actions"><button className="outline" disabled={busy} onClick={()=>{setState('confirm');setDrawing(null)}}>Back</button><button className="primary" disabled={!drawing||busy} onClick={submit}>{busy?'Saving…':'Submit signature'} <ArrowRight size={17}/></button></div></div>}
        {state==='done'&&<div className="panel"><Success>Your attendance signature has been recorded. Please proceed to the milk collection point.</Success><button className="outline" onClick={()=>{setState('search');setQ('');setSearch('');setSelected(null);setDrawing(null)}}>Return to search</button></div>}
      </section>
    </main>
    <footer className="public-footer"><span>SDAS · Smart Daily Attendance System</span><span><ShieldCheck size={16}/> Secure attendance portal</span></footer>
  </div>
}
export function Login(){
  const [username,setUsername]=useState(''),[password,setPassword]=useState(''),[error,setError]=useState(''),[busy,setBusy]=useState(false);
  const nav=useNavigate(),qc=useQueryClient();
  async function submit(e:React.FormEvent){e.preventDefault();setBusy(true);setError('');try{await post('/auth/login',{username,password});await qc.invalidateQueries({queryKey:['me']});nav('/admin')}catch(e){setError((e as Error).message)}finally{setBusy(false)}}
  return <div className="login-page"><header className="public-header"><div className="public-nav"><Brand/><Link to="/" className="outline">Employee portal <ArrowUpRight size={15}/></Link></div></header>
    <main className="login-card"><span className="large-icon"><LockKeyhole size={28}/></span><div className="eyebrow">STAFF ACCESS</div><h1>Sign in to SDAS</h1><p>Access your attendance management workspace.</p>
      <form onSubmit={submit}><label>Username<input required autoComplete="username" value={username} onChange={e=>setUsername(e.target.value)}/></label><label>Password<input required type="password" autoComplete="current-password" value={password} onChange={e=>setPassword(e.target.value)}/></label>
      {error&&<Notice error>{error}</Notice>}<button className="primary" disabled={busy}>{busy?'Signing in…':'Sign in'} <ArrowRight size={17}/></button></form></main></div>
}
const navItems=[
  {path:'',label:'Dashboard',icon:LayoutDashboard,perm:'dashboard.read'},
  {path:'attendance',label:'Attendance',icon:ClipboardList,perm:'dashboard.read'},
  {path:'imports',label:'Excel imports',icon:FileSpreadsheet,perm:'imports.manage'},
  {path:'employees',label:'Employees',icon:Users,perm:'employees.manage'},
  {path:'collection',label:'Milk collection',icon:Milk,perm:'collection.manage'},
  {path:'reports',label:'Reports',icon:ScrollText,perm:'reports.read'},
  {path:'users',label:'Users & roles',icon:ShieldCheck,perm:'users.manage'},
  {path:'audit',label:'Audit logs',icon:Fingerprint,perm:'audit.read'},
  {path:'settings',label:'Settings',icon:Settings,perm:'settings.manage'}
];
export type Me={id:number;full_name:string;username:string;role_id:number;role:string;permissions:string[]};
export function AdminShell(){
  const me=useQuery({queryKey:['me'],queryFn:()=>api<Me|null>('/auth/me'),retry:false});
  const qc=useQueryClient(),nav=useNavigate(),loc=useLocation();const [menu,setMenu]=useState(false);
  useEffect(()=>{if(!me.data||import.meta.env.VITE_API_BASE_URL)return;const events=new EventSource(apiUrl('/events'));events.addEventListener('update',()=>void qc.invalidateQueries());events.onopen=()=>void qc.invalidateQueries({predicate:q=>q.queryKey[0]!=='me'});return()=>events.close()},[me.data,qc]);
  if(me.isLoading)return <Loading/>;
  if(!me.data)return <Navigate to="/login" replace/>;
  const user=me.data,permissions=Array.isArray(user.permissions)?user.permissions:[],allowed=(p:string)=>permissions.includes(p);
  const current=navItems.find(n=>loc.pathname==='/admin'+(n.path?'/'+n.path:''))?.label||'Dashboard';
  const guarded=(p:string,node:React.ReactNode)=>allowed(p)?node:<Notice error>Permission required.</Notice>;
  return <div className="admin-layout">
    <aside className={'sidebar '+(menu?'show':'')}><div className="sidebar-brand"><Brand/></div><div className="side-label">WORKSPACE</div>
      <nav>{navItems.filter(n=>allowed(n.perm)).map(n=>{const Icon=n.icon;const active=loc.pathname==='/admin'+(n.path?'/'+n.path:'');return <Link key={n.path} className={'side-link '+(active?'active':'')} to={'/admin'+(n.path?'/'+n.path:'')} onClick={()=>setMenu(false)}><Icon size={19}/>{n.label}</Link>})}</nav>
      <div className="side-bottom"><Link to="/" className="side-link"><ArrowUpRight size={18}/> Employee portal</Link></div>
    </aside>
    <div className="admin-body"><header className="admin-top"><button className="icon-button mobile-menu" onClick={()=>setMenu(!menu)} aria-label="Toggle navigation"><Menu size={20}/></button><div className="crumb">Workspace <ChevronRight size={15}/> <strong>{current}</strong></div><div className="profile"><span className="avatar"><UserRound size={18}/></span><span><strong>{user.full_name}</strong><small>{user.role}</small></span><button className="icon-button" aria-label="Sign out" title="Sign out" onClick={async()=>{await post('/auth/logout');qc.clear();nav('/login')}}><LogOut size={18}/></button></div></header>
      <main className="admin-main"><Routes>
          <Route index element={guarded('dashboard.read',<Dashboard/>)}/><Route path="attendance" element={guarded('dashboard.read',<AttendancePage canManage={allowed('attendance.manage')} canViewSignature={allowed('dashboard.read')}/>)}/>
        <Route path="imports" element={allowed('imports.manage')?<ImportsPage/>:<Navigate to="/admin" replace/>}/><Route path="employees" element={guarded('employees.manage',<EmployeesPage/>)}/>
          <Route path="collection" element={guarded('collection.manage',<CollectionPage canConfirm={user.role_id===3}/> )}/><Route path="reports" element={guarded('reports.read',<ReportsPage/>)}/>
        <Route path="users" element={guarded('users.manage',<UsersPage/>)}/><Route path="audit" element={guarded('audit.read',<AuditPage/>)}/>
        <Route path="settings" element={guarded('settings.manage',<SettingsPage/>)}/><Route path="*" element={<Navigate to="/admin"/>}/>
      </Routes></main></div>
  </div>
}
