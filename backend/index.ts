import 'dotenv/config';
import express, { type Request, type Response, type NextFunction } from 'express';
import helmet from 'helmet';
import cookieParser from 'cookie-parser';
import rateLimit from 'express-rate-limit';
import multer from 'multer';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { randomBytes, createHmac, timingSafeEqual, createHash } from 'node:crypto';
import { pool, rows, run, transaction, audit, hash, databaseConfigurationErrors, type DB } from './src/db.js';
import { kigaliDate, kigaliTime, classify, parseTime, safeCell, type Window } from './src/rules.js';
import { inspect, suggested, parseRows, deduplicate } from './src/imports.js';
import { saveFile, readStored, deleteStored, restoreStored } from './src/storage.js';
import ExcelJS from 'exceljs';
import PDFDocument from 'pdfkit';

const app=express();
const production=process.env.NODE_ENV==='production';
const secret=process.env.SESSION_SECRET||'';
const configurationErrors=[...databaseConfigurationErrors];
if(secret.length<32)configurationErrors.push('SESSION_SECRET must contain at least 32 characters');
let appUrl:URL;
try{appUrl=new URL(process.env.APP_URL||'http://localhost:5173');if(production&&!process.env.APP_URL)configurationErrors.push('APP_URL is missing');}
catch{appUrl=new URL('http://localhost:5173');configurationErrors.push('APP_URL is invalid');}
const allowedOrigins=new Set([appUrl.origin]);
for(const value of String(process.env.APP_ORIGINS||'').split(',').map(s=>s.trim()).filter(Boolean))try{allowedOrigins.add(new URL(value).origin)}catch{configurationErrors.push('APP_ORIGINS contains an invalid URL');}
if(!production && ['localhost','127.0.0.1'].includes(appUrl.hostname)) {
  const localHost=appUrl.hostname==='localhost'?'127.0.0.1':'localhost';
  allowedOrigins.add(new URL(appUrl.origin).origin.replace(appUrl.hostname,localHost));
}
if(production && appUrl.protocol!=='https:')configurationErrors.push('Production APP_URL must use HTTPS');
if(production&&!['strict','lax','none'].includes((process.env.COOKIE_SAME_SITE||'none').toLowerCase()))configurationErrors.push('COOKIE_SAME_SITE must be strict, lax, or none');
if(production&&process.env.DB_TLS!=='true')configurationErrors.push('DB_TLS must be true for the production TiDB connection');
if(process.env.TRUST_PROXY==='true'||process.env.VERCEL) app.set('trust proxy',1);
app.disable('x-powered-by');
app.use(helmet({contentSecurityPolicy:production?undefined:false,crossOriginResourcePolicy:{policy:'cross-origin'}}));
app.use(express.json({limit:'1mb'}),cookieParser());
app.use((req,res,next)=>{
  res.setHeader('Vary','Origin');
  const origin=req.get('origin');
  if(origin&&allowedOrigins.has(origin)){
    res.setHeader('Access-Control-Allow-Origin',origin);
    res.setHeader('Access-Control-Allow-Credentials','true');
    res.setHeader('Access-Control-Allow-Methods','GET,HEAD,POST,PATCH,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers','Content-Type');
  }
  if(req.method==='OPTIONS')return origin&&allowedOrigins.has(origin)?res.sendStatus(204):res.status(403).json({success:false,message:'Invalid request origin'});
  if(!['GET','HEAD','OPTIONS'].includes(req.method)){
    if(origin && !allowedOrigins.has(origin)) return res.status(403).json({success:false,message:'Invalid request origin'});
    if(req.get('sec-fetch-site')==='cross-site'&&(!origin||!allowedOrigins.has(origin))) return res.status(403).json({success:false,message:'Cross-site request rejected'});
  }
  res.setHeader('Cache-Control','no-store'); next();
});
app.get('/',(_req,res)=>res.json({service:'SDAS API',health:'/health'}));
app.get(['/favicon.ico','/favicon.svg'],(_req,res)=>res.status(204).end());
type User={id:number;full_name:string;username:string;role_id:number;role:string;permissions:string[]};
type Req=Request & {user?:User};
class HttpError extends Error { constructor(public status:number,message:string,public code='REQUEST_ERROR'){super(message)} }
const fail=(status:number,message:string,code?:string):never=>{throw new HttpError(status,message,code)};
const route=(fn:(req:Req,res:Response,next:NextFunction)=>unknown)=>(req:Request,res:Response,next:NextFunction)=>Promise.resolve(fn(req,res,next)).catch(next);
const ok=(res:Response,data:unknown,message?:string)=>res.json({success:true,data,message});
const api=express.Router();
const limiter=(max:number,windowMs:number)=>rateLimit({windowMs,max,standardHeaders:'draft-7',legacyHeaders:false});
async function auth(req:Req,res:Response,next:NextFunction){
  try {
    const token=req.cookies.sdas_session;
    if(typeof token!=='string') return res.status(401).json({success:false,message:'Please sign in'});
    const [u]=await rows<any>(pool,`SELECT u.id,u.full_name,u.username,u.role_id,r.name role FROM sessions s JOIN users u ON u.id=s.user_id JOIN roles r ON r.id=u.role_id WHERE s.token_hash=? AND s.expires_at>UTC_TIMESTAMP() AND u.is_active=1`,[hash(token)]);
    if(!u) return res.status(401).json({success:false,message:'Session expired'});
    const perms=await rows<any>(pool,'SELECT p.code FROM role_permissions rp JOIN permissions p ON p.id=rp.permission_id WHERE rp.role_id=?',[u.role_id]);
    req.user={...u,permissions:perms.map(p=>p.code)}; next();
  } catch(e){next(e)}
}
const permit=(p:string)=>(req:Req,res:Response,next:NextFunction)=>req.user?.permissions.includes(p)?next():res.status(403).json({success:false,message:'Permission required'});
const actor=(r:Req)=>r.user!.id;
const id=(s:unknown)=>{const n=Number(s);if(!Number.isSafeInteger(n)||n<1) return fail(400,'Invalid identifier');return n};
const normalizeEmployeeName=(s:string)=>s.normalize('NFKC').trim().replace(/\s+/g,' ').toLocaleLowerCase();
const generatedEmployeeCode=(name:string)=>'SDAS-NAME-'+createHash('sha256').update(normalizeEmployeeName(name)).digest('hex').slice(0,24).toUpperCase();
const dateSchema=z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(s=>!isNaN(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s);
const dateOf=(v:unknown)=>dateSchema.parse(v||kigaliDate());
const shiftOf=(v:unknown)=>v==null||v===''||v==='ALL'?null:z.enum(['MORNING','EVENING']).parse(v);
const reasonSchema=z.string().trim().min(3).max(500);
const settings=async(db:DB=pool)=>{const [s]=await rows<any>(db,"SELECT setting_value FROM system_settings WHERE setting_key='general'");const v=typeof s.setting_value==='string'?JSON.parse(s.setting_value):s.setting_value;return {allowLateSigning:true,collectionEnabled:true,quantityEnabled:false,...v}};
async function windows(date:string,db:DB=pool):Promise<Window[]> {
  return rows<Window>(db,`SELECT s.code, TIME_FORMAT(r.start_time,'%H:%i:%s') start, TIME_FORMAT(r.end_time,'%H:%i:%s') end FROM shifts s JOIN shift_rules r ON r.shift_id=s.id WHERE r.effective_date=(SELECT MAX(r2.effective_date) FROM shift_rules r2 WHERE r2.shift_id=s.id AND r2.effective_date<=?) ORDER BY s.id`,[date]);
}
const listeners=new Set<Response>();
function notify(){for(const r of listeners){try{r.write('event: update\ndata: {}\n\n')}catch{listeners.delete(r)}}}
app.get('/health',(_q,r)=>r.status(configurationErrors.length?503:200).json({status:configurationErrors.length?'misconfigured':'ok',configurationErrors}));
app.get('/health/ready',route(async(_q,r)=>{if(configurationErrors.length)return r.status(503).json({status:'misconfigured',configurationErrors});await rows(pool,'SELECT version FROM schema_migrations LIMIT 1');r.json({status:'ready'})}));
app.use((req,res,next)=>configurationErrors.length&&req.path.startsWith('/api/')?res.status(503).json({success:false,message:'Backend configuration is incomplete',configurationErrors}):next());
api.post('/auth/login',limiter(12,15*60*1000),route(async(req,res)=>{
  const body=z.object({username:z.string().min(1).max(100),password:z.string().min(1).max(200)}).parse(req.body);
  const [u]=await rows<any>(pool,'SELECT * FROM users WHERE username=? AND is_active=1',[body.username.trim()]);
  if(!u||!await bcrypt.compare(body.password,u.password_hash)) return fail(401,'Invalid username or password');
  const token=randomBytes(32).toString('hex');
  await transaction(async c=>{
    await run(c,'INSERT INTO sessions(token_hash,user_id,expires_at) VALUES(?,?,DATE_ADD(UTC_TIMESTAMP(),INTERVAL 8 HOUR))',[hash(token),u.id]);
    await run(c,'UPDATE users SET last_login_at=UTC_TIMESTAMP() WHERE id=?',[u.id]);
    await audit(c,u.id,'LOGIN','user',u.id);
  });
  const sameSite=(process.env.COOKIE_SAME_SITE|| (production?'none':'strict')).toLowerCase() as 'strict'|'lax'|'none';
  res.cookie('sdas_session',token,{httpOnly:true,secure:production,sameSite,maxAge:8*3600000,path:'/'});
  ok(res,{id:u.id,username:u.username});
}));
api.get('/auth/me',route(async(req,res)=>{
  // Missing or expired sessions are a normal signed-out state for the UI.
  const token=req.cookies.sdas_session;
  if(typeof token!=='string') return ok(res,null);
  const [u]=await rows<any>(pool,`SELECT u.id,u.full_name,u.username,u.role_id,r.name role FROM sessions s JOIN users u ON u.id=s.user_id JOIN roles r ON r.id=u.role_id WHERE s.token_hash=? AND s.expires_at>UTC_TIMESTAMP() AND u.is_active=1`,[hash(token)]);
  if(!u){res.clearCookie('sdas_session',{path:'/'});return ok(res,null);}
  const perms=await rows<any>(pool,'SELECT p.code FROM role_permissions rp JOIN permissions p ON p.id=rp.permission_id WHERE rp.role_id=?',[u.role_id]);
  return ok(res,{...u,permissions:perms.map(p=>p.code)});
}));
api.post('/auth/logout',auth,route(async(req,res)=>{
  await run(pool,'DELETE FROM sessions WHERE token_hash=?',[hash(req.cookies.sdas_session)]);
  res.clearCookie('sdas_session',{path:'/'});ok(res,null);
}));
api.get('/public/shifts',route(async(_req,res)=>{const config=await settings();ok(res,{date:kigaliDate(),time:kigaliTime(),windows:await windows(kigaliDate()),organisation:config.organisation,allowLateSigning:config.allowLateSigning})}));
function ticket(att:number,date:string,shift:string,exp:number){
  const payload=Buffer.from(JSON.stringify([att,date,shift,exp])).toString('base64url');
  return payload+'.'+createHmac('sha256',secret).update(payload).digest('base64url');
}
function verifyTicket(t:string,att:number){
  const [p,s]=t.split('.');if(!p||!s) return false;
  const expected=createHmac('sha256',secret).update(p).digest('base64url');
  if(s.length!==expected.length||!timingSafeEqual(Buffer.from(s),Buffer.from(expected))) return false;
  try{const [a,d,,e]=JSON.parse(Buffer.from(p,'base64url').toString());return a===att&&d===kigaliDate()&&e>Date.now()}catch{return false}
}
api.get('/public/employees/search',limiter(90,60000),route(async(req,res)=>{
  const q=String(req.query.q||'').trim().replace(/\s+/g,' ');
  const shift=shiftOf(req.query.shift);if(!shift||q.length<3||q.length>100) return ok(res,[]);
  const date=kigaliDate();
  const term=q.replace(/[!%_]/g,'!$&'),base=`SELECT a.id,e.full_name name,e.department,a.arrival_time,s.code shift,sg.status signature_status FROM attendance_records a JOIN employees e ON e.id=a.employee_id JOIN shifts s ON s.id=a.shift_id LEFT JOIN signatures sg ON sg.attendance_id=a.id WHERE a.attendance_date=? AND s.code=? AND a.status='ELIGIBLE' AND e.is_active=1 AND e.full_name LIKE ? ESCAPE '!' LIMIT 20`;
  let list=await rows<any>(pool,base,[date,shift,term+'%']);
  if(!list.length)list=await rows<any>(pool,base,[date,shift,'%'+term+'%']);
  ok(res,list.map(x=>({...x,ticket:ticket(Number(x.id),date,shift,Date.now()+10*60000)})));
}));
api.post('/public/attendance/:id/signature',limiter(30,60000),route(async(req,res)=>{
  const att=id(req.params.id);
  const b=z.object({ticket:z.string().max(500),image:z.string().max(900000).optional(),mime:z.enum(['image/png','image/webp']).optional(),png:z.string().max(900000).optional(),points:z.array(z.array(z.tuple([z.number().min(0).max(1),z.number().min(0).max(1)]))).max(500),method:z.enum(['touch','mouse','pen','unknown']).default('unknown')}).parse(req.body);
  if(!verifyTicket(b.ticket,att)) return fail(403,'Search for your name again');
  let length=0,count=0;
  for(const stroke of b.points){count+=stroke.length;for(let i=1;i<stroke.length;i++)length+=Math.hypot(stroke[i][0]-stroke[i-1][0],stroke[i][1]-stroke[i-1][1]);}
  if(count>15000||count<5||length<0.15) return fail(400,'Please draw a complete signature');
  const dataUrl=b.image||b.png||'',mime=b.mime||(b.png?'image/png':undefined);
  if(!mime)return fail(400,'Signature image format is missing');
  const imagePrefix='data:'+mime+';base64,';
  if(!dataUrl.startsWith(imagePrefix)||! /^[A-Za-z0-9+/=]+$/.test(dataUrl.slice(imagePrefix.length))) return fail(400,'Invalid signature image');
  const image=Buffer.from(dataUrl.slice(imagePrefix.length),'base64');
  const validPng=mime==='image/png'&&image.length>=30&&image.subarray(0,8).toString('hex')==='89504e470d0a1a0a'&&image.readUInt32BE(16)<=4096&&image.readUInt32BE(20)<=4096;
  const validWebp=mime==='image/webp'&&image.length>=30&&image.subarray(0,4).toString('ascii')==='RIFF'&&image.subarray(8,12).toString('ascii')==='WEBP';
  if(image.length>650000||(!validPng&&!validWebp)) return fail(400,'Invalid signature image');
  const key=await saveFile('signatures',mime==='image/webp'?'webp':'png',image);
  await transaction(async c=>{
    const [a]=await rows<any>(c,`SELECT a.*,s.code FROM attendance_records a JOIN shifts s ON s.id=a.shift_id WHERE a.id=? FOR UPDATE`,[att]);
    if(!a||a.attendance_date!==kigaliDate()||a.status!=='ELIGIBLE') return fail(409,'Attendance is unavailable');
    const w=(await windows(a.attendance_date,c)).find(x=>x.code===a.code);
    const now=kigaliTime(),config=await settings(c);
    if(!w||(!config.allowLateSigning&&(now<w.start||now>w.end))) return fail(403,'This shift is closed');
    const [existing]=await rows<any>(c,'SELECT * FROM signatures WHERE attendance_id=?',[att]);
    if(existing?.status==='ACTIVE') return fail(409,'This attendance has already been signed','ALREADY_SIGNED');
    if(existing){
      await run(c,'INSERT INTO signature_history(attendance_id,snapshot_json) VALUES(?,?)',[att,JSON.stringify(existing)]);
      await run(c,"UPDATE signatures SET file_key=?,signed_at=UTC_TIMESTAMP(),signing_method=?,status='ACTIVE',voided_by=NULL,voided_at=NULL,void_reason=NULL WHERE attendance_id=?",[key,b.method,att]);
    } else await run(c,"INSERT INTO signatures(attendance_id,file_key,signing_method,status) VALUES(?,?,?,'ACTIVE')",[att,key,b.method]);
    await audit(c,null,'SIGN','attendance',att,null,null,{status:'ACTIVE'});
  });
  notify();ok(res,{attendanceId:att},'Your attendance signature has been recorded. Please proceed to the milk collection point.');
}));
api.use(auth);
api.get('/events',route((req,res)=>{
  res.setHeader('Content-Type','text/event-stream');res.setHeader('Connection','keep-alive');res.flushHeaders();
  res.write(': connected\n\n');listeners.add(res);
  const heartbeat=setInterval(()=>res.write(': keepalive\n\n'),25000);
  req.on('close',()=>{clearInterval(heartbeat);listeners.delete(res)});
}));
const configuredUploadMb=Number(process.env.MAX_UPLOAD_MB||10);
const uploadLimitMb=process.env.VERCEL?Math.min(configuredUploadMb,4):configuredUploadMb;
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:uploadLimitMb*1024*1024,files:1}});
api.post('/imports/preview',permit('imports.manage'),upload.single('file'),route(async(req,res)=>{
  if(!req.file) return fail(400,'Choose a workbook');
  const date=dateOf(req.body.date), ext=req.file.originalname.split('.').pop()?.toLowerCase()||'';
  if(!['xlsx','xls','csv'].includes(ext)) return fail(400,'Use an XLS, XLSX or CSV file');
  const b=req.file.buffer;
  if(ext==='xlsx' && b.subarray(0,2).toString('hex')!=='504b' || ext==='xls' && b.subarray(0,8).toString('hex')!=='d0cf11e0a1b11ae1') return fail(400,'File content does not match its Excel extension');
  let sheets;try{sheets=await inspect(b,ext)}catch{ return fail(400,'Cannot read workbook') }
  const digest=hash(b);
  const duplicates=await rows<any>(pool,"SELECT id FROM import_batches WHERE attendance_date=? AND file_hash=? AND status='CONFIRMED'",[date,digest]);
  let key:string;
  try{key=await saveFile('uploads',ext,b)}catch(e:any){
    console.error('Import workbook storage upload failed',String(e?.code||e?.name||'StorageError'),String(e?.message||''));
    return fail(503,'Workbook storage is unavailable. Check that Vercel Blob is connected to the backend project, then retry.');
  }
  let result:number;
  try{result=await transaction(async c=>{
    const r=await run(c,"INSERT INTO import_batches(attendance_date,original_filename,stored_file_key,file_hash,uploaded_by,status) VALUES(?,?,?,?,?,'UPLOADED')",[date,req.file!.originalname.slice(0,255),key,digest,actor(req)]);
    await audit(c,actor(req),'UPLOAD','import',r.insertId,null,null,{date,filename:req.file!.originalname});return r.insertId;
  })}catch(e){try{await deleteStored('uploads',key)}catch(cleanupError){console.error('Orphaned import workbook cleanup failed',String((cleanupError as Error).message))}throw e;}
  ok(res,{id:result,sheets:sheets.map(s=>({...s,mapping:suggested(s.headers)})),duplicate:!!duplicates.length});
}));
const mapSchema=z.object({code:z.number().int().min(-1),name:z.number().int().min(-1),department:z.number().int().min(-1),arrival:z.number().int().min(-1)});
api.post('/imports/:id/map',permit('imports.manage'),route(async(req,res)=>{
  const batch=id(req.params.id), b=z.object({sheet:z.string().min(1).max(255),header:z.number().int().min(0).max(100),mapping:mapSchema}).parse(req.body);
  if(b.mapping.name<0)return fail(400,'Select the workbook column that contains employee names.');
  if(b.mapping.arrival<0)return fail(400,'Select the workbook column that contains arrival times.');
  const [record]=await rows<any>(pool,'SELECT * FROM import_batches WHERE id=?',[batch]);
  if(!record||record.status==='CONFIRMED') return fail(409,'Import unavailable for mapping');
  let parsed;try{parsed=await parseRows(await readStored('uploads',record.stored_file_key),record.stored_file_key.split('.').pop(),b.sheet,b.header,b.mapping,await windows(record.attendance_date))}catch(e){return fail(400,(e as Error).message)}
  if(!parsed.length) return fail(400,'Worksheet has no data rows');
  const employees=await rows<any>(pool,'SELECT id,employee_code,full_name,is_active FROM employees');
  const byCode=new Map(employees.map(e=>[e.employee_code,e]));
  const byName=new Map<string,any[]>();
  for(const e of employees){const key=normalizeEmployeeName(e.full_name);byName.set(key,[...(byName.get(key)||[]),e]);}
  for(const r of parsed)if(r.name&&(!r.code||r.code.startsWith('SDAS-ROW-'))){
    const isRowNumber=r.code.startsWith('SDAS-ROW-');
    const matches=byName.get(normalizeEmployeeName(r.name))||[];
    if(matches.length===1){
      r.code=matches[0].employee_code;
      if(r.status==='ELIGIBLE'&&!matches[0].is_active){r.status='INACTIVE';r.error='Employee is inactive';}
    } else if(matches.length>1){
      // A valid arrival remains eligible even when the directory contains
      // duplicate names. Use a stable source row identity when available.
      r.code=isRowNumber?r.code:generatedEmployeeCode(`${r.name}:${r.number}`);
    } else if(!isRowNumber)r.code=generatedEmployeeCode(r.name);
  }
  deduplicate(parsed);
  const existing=await rows<any>(pool,'SELECT employee_id,shift_id,arrival_time FROM attendance_records WHERE attendance_date=?',[record.attendance_date]);
  const keys=new Map(existing.map(e=>[e.employee_id+':'+e.shift_id,e.arrival_time]));
  const totals:Record<string,number>={};
  for(const r of parsed){
    const e=byCode.get(r.code) as any;
    if(r.status==='ELIGIBLE'&&e&&!e.is_active){r.status='INACTIVE';r.error='Employee is inactive';}
    if(r.status==='ELIGIBLE'&&e){const old=keys.get(e.id+':'+r.shift);if(old){r.status=old===r.time?'UNCHANGED':'CHANGED';r.error=old===r.time?null:'Existing arrival differs; correct with a reason';}}
    totals[r.status]=(totals[r.status]||0)+1;
  }
  await transaction(async c=>{
    const [locked]=await rows<any>(c,'SELECT status FROM import_batches WHERE id=? FOR UPDATE',[batch]);
    if(locked.status==='CONFIRMED') return fail(409,'Import already confirmed');
    await run(c,'DELETE FROM import_rows WHERE batch_id=?',[batch]);
    for(let i=0;i<parsed.length;i+=200){
      const chunk=parsed.slice(i,i+200);
      await run(c,'INSERT INTO import_rows(batch_id,source_row_number,source_employee_id,source_name,source_department,source_arrival_value,parsed_arrival_time,validation_status,shift_id,error_message) VALUES '+chunk.map(()=>'(?,?,?,?,?,?,?,?,?,?)').join(','),chunk.flatMap(r=>[batch,r.number,r.code,r.name,r.department,r.raw,r.time,r.status,r.shift,r.error]));
    }
    await run(c,"UPDATE import_batches SET status='PREVIEWED',totals_json=?,mapping_json=? WHERE id=?",[JSON.stringify(totals),JSON.stringify(b),batch]);
    await audit(c,actor(req),'PREVIEW','import',batch,null,null,totals);
  });
  ok(res,{totals,rows:parsed.slice(0,200),total:parsed.length});
}));
api.post('/imports/:id/confirm',permit('imports.manage'),route(async(req,res)=>{
  const batch=id(req.params.id);
  await transaction(async c=>{
    const [b]=await rows<any>(c,'SELECT * FROM import_batches WHERE id=? FOR UPDATE',[batch]);
    if(!b||b.status!=='PREVIEWED') return fail(409,'Preview this import before confirming');
    const [conflicts]=await rows<any>(c,"SELECT COUNT(*) total FROM import_rows WHERE batch_id=? AND validation_status='CONFLICT'",[batch]);
    if(Number(conflicts.total)>0)return fail(409,'Resolve conflicting employee arrival rows before confirming this import');
    const profiles=await rows<any>(c,"SELECT DISTINCT source_employee_id,source_name,source_department FROM import_rows WHERE batch_id=? AND source_employee_id IS NOT NULL AND TRIM(source_employee_id)<>'' AND source_name IS NOT NULL AND TRIM(source_name)<>''",[batch]);
    for(let i=0;i<profiles.length;i+=200){const chunk=profiles.slice(i,i+200);await run(c,'INSERT IGNORE INTO employees(employee_code,full_name,department) VALUES '+chunk.map(()=>'(?,?,?)').join(','),chunk.flatMap(r=>[r.source_employee_id,r.source_name,r.source_department||null]));}
    const items=await rows<any>(c,"SELECT * FROM import_rows WHERE batch_id=? AND validation_status='ELIGIBLE' ORDER BY id",[batch]);
    for(let i=0;i<items.length;i+=200){
      const chunk=items.slice(i,i+200);
      const found=await rows<any>(c,'SELECT id,employee_code,is_active FROM employees WHERE employee_code IN ('+chunk.map(()=>'?').join(',')+')',chunk.map(r=>r.source_employee_id));
      const byCode=new Map(found.map(e=>[e.employee_code,e]));
      const eligible=chunk.filter(r=>(byCode.get(r.source_employee_id) as any)?.is_active);
      if(eligible.length) await run(c,'INSERT IGNORE INTO attendance_records(employee_id,attendance_date,shift_id,arrival_time,source_batch_id,source_row_id) VALUES '+eligible.map(()=>'(?,?,?,?,?,?)').join(','),
        eligible.flatMap(r=>[(byCode.get(r.source_employee_id) as any).id,b.attendance_date,r.shift_id,r.parsed_arrival_time,batch,r.id]));
    }
    await run(c,"UPDATE import_batches SET status='CONFIRMED' WHERE id=?",[batch]);
    await audit(c,actor(req),'CONFIRM_IMPORT','import',batch,null,null,b.totals_json);
  });notify();ok(res,{id:batch},'Import confirmed');
}));
api.post('/imports/confirm-multiple',permit('imports.manage'),route(async(req,res)=>{
  const ids=z.array(z.number().int().positive()).min(1).max(20).parse(req.body.ids);
  if(new Set(ids).size!==ids.length)return fail(400,'Each import may appear only once');
  const result=await transaction(async c=>{
    const [batches]=await c.execute<any[]>(`SELECT * FROM import_batches WHERE id IN (${ids.map(()=>'?').join(',')}) ORDER BY id FOR UPDATE`,ids);
    if(batches.length!==ids.length||batches.some(b=>b.status!=='PREVIEWED'))return fail(409,'Preview every selected file before confirming');
    const [conflicts]=await c.execute<any[]>(`SELECT COUNT(*) total FROM import_rows WHERE batch_id IN (${ids.map(()=>'?').join(',')}) AND validation_status='CONFLICT'`,ids);
    if(Number(conflicts[0].total)>0)return fail(409,'Resolve conflicting employee arrival rows before confirming all files');
    const [profiles]=await c.execute<any[]>(`SELECT DISTINCT source_employee_id,source_name,source_department FROM import_rows WHERE batch_id IN (${ids.map(()=>'?').join(',')}) AND source_employee_id IS NOT NULL AND TRIM(source_employee_id)<>'' AND source_name IS NOT NULL AND TRIM(source_name)<>''`,ids);
    for(let i=0;i<profiles.length;i+=200){const chunk=profiles.slice(i,i+200);await c.execute('INSERT IGNORE INTO employees(employee_code,full_name,department) VALUES '+chunk.map(()=>'(?,?,?)').join(','),chunk.flatMap(r=>[r.source_employee_id,r.source_name,r.source_department||null]));}
    const [items]=await c.execute<any[]>(`SELECT ir.*,ib.attendance_date FROM import_rows ir JOIN import_batches ib ON ib.id=ir.batch_id WHERE ir.batch_id IN (${ids.map(()=>'?').join(',')}) AND ir.validation_status='ELIGIBLE' ORDER BY ir.id`,ids);
    const byCode=new Map<string,any>();
    for(let i=0;i<items.length;i+=100){
      const chunk=items.slice(i,i+100);
      const [found]=await c.execute<any[]>('SELECT id,employee_code,is_active FROM employees WHERE employee_code IN ('+chunk.map(()=>'?').join(',')+')',chunk.map(r=>r.source_employee_id));
      for(const e of found)byCode.set(e.employee_code,e);
    }
    const keys=new Map<string,{time:string;row:number;batch:number}>(),toInsert:any[]=[];
    let duplicates=0;
    for(const r of items){
      const e=byCode.get(r.source_employee_id);if(!e?.is_active)continue;
      const key=[e.id,r.attendance_date,r.shift_id].join(':');
      const previous=keys.get(key);
      if(previous){
        if(String(previous.time)!==String(r.parsed_arrival_time))return fail(409,'Selected files contain conflicting arrival times for the same employee and shift. Resolve the exception before confirming all files.');
        duplicates++;continue;
      }
      keys.set(key,{time:String(r.parsed_arrival_time),row:r.id,batch:r.batch_id});
      toInsert.push({employeeId:e.id,date:r.attendance_date,shift:r.shift_id,time:r.parsed_arrival_time,batch:r.batch_id,row:r.id});
    }
    if(keys.size){
      const empIds=[...new Set(toInsert.map(x=>x.employeeId))];
      const dates=[...new Set(toInsert.map(x=>x.date))];
      const [existing]=await c.execute<any[]>(`SELECT employee_id,attendance_date,shift_id,arrival_time FROM attendance_records WHERE employee_id IN (${empIds.map(()=>'?').join(',')}) AND attendance_date IN (${dates.map(()=>'?').join(',')})`,[...empIds,...dates]);
      const old=new Map(existing.map(a=>[[a.employee_id,a.attendance_date,a.shift_id].join(':'),String(a.arrival_time)]));
      for(const r of toInsert){const k=[r.employeeId,r.date,r.shift].join(':'),time=old.get(k);if(time!==undefined&&time!==String(r.time))return fail(409,'An existing attendance record has a different arrival time. Resolve the exception before confirming all files.');}
      const fresh=toInsert.filter(r=>!old.has([r.employeeId,r.date,r.shift].join(':')));
      duplicates+=toInsert.length-fresh.length;
      for(let i=0;i<fresh.length;i+=100){
        const chunk=fresh.slice(i,i+100);
        await c.execute('INSERT INTO attendance_records(employee_id,attendance_date,shift_id,arrival_time,source_batch_id,source_row_id) VALUES '+chunk.map(()=>'(?,?,?,?,?,?)').join(','),
          chunk.flatMap(r=>[r.employeeId,r.date,r.shift,r.time,r.batch,r.row]));
      }
    }
    for(const batch of batches){
      await run(c,"UPDATE import_batches SET status='CONFIRMED' WHERE id=?",[batch.id]);
      await audit(c,actor(req),'CONFIRM_IMPORT','import',batch.id,null,null,{mode:'multiple',eligible:items.filter(r=>r.batch_id===batch.id).length});
    }
    return {confirmed:batches.length,eligibleRows:items.length,duplicateRows:duplicates,attendanceCreated:toInsert.length-duplicates};
  });
  notify();ok(res,result,'All selected imports confirmed');
}));
api.get('/imports',permit('imports.manage'),route(async(_req,res)=>ok(res,await rows(pool,'SELECT id,attendance_date,original_filename,status,totals_json,created_at FROM import_batches ORDER BY id DESC LIMIT 100'))));
api.patch('/imports/:id',permit('imports.manage'),route(async(req,res)=>{
  const batch=id(req.params.id),b=z.object({date:dateSchema.optional(),filename:z.string().trim().min(1).max(255).optional(),reason:reasonSchema}).parse(req.body);
  if(!b.date&&!b.filename)return fail(400,'Change the date or filename');
  await transaction(async c=>{
    const [old]=await rows<any>(c,'SELECT * FROM import_batches WHERE id=? FOR UPDATE',[batch]);
    if(!old)return fail(404,'Import not found');
    if(old.status==='ARCHIVED')return fail(409,'Restore the import before editing it');
    const oldDate=String(old.attendance_date).slice(0,10),newDate=b.date||oldDate;
    if(newDate!==oldDate&&old.status==='CONFIRMED')return fail(409,'Confirmed import dates cannot be changed because attendance records may already be signed');
    if(newDate!==oldDate){
      await run(c,'DELETE FROM import_rows WHERE batch_id=?',[batch]);
      await run(c,"UPDATE import_batches SET attendance_date=?,original_filename=?,status='UPLOADED',totals_json=NULL,mapping_json=NULL WHERE id=?",[newDate,b.filename||old.original_filename,batch]);
    } else await run(c,'UPDATE import_batches SET original_filename=? WHERE id=?',[b.filename||old.original_filename,batch]);
    await audit(c,actor(req),'UPDATE_IMPORT','import',batch,b.reason,{date:oldDate,filename:old.original_filename,status:old.status},{date:newDate,filename:b.filename||old.original_filename});
  });
  ok(res,null,'Import details updated');
}));
api.post('/imports/:id/archive',permit('imports.manage'),route(async(req,res)=>{
  const batch=id(req.params.id),reason=reasonSchema.parse(req.body.reason);
  await transaction(async c=>{
    const [old]=await rows<any>(c,'SELECT status FROM import_batches WHERE id=? FOR UPDATE',[batch]);
    if(!old)return fail(404,'Import not found');
    if(old.status==='ARCHIVED')return fail(409,'Import is already archived');
    await run(c,"UPDATE import_batches SET status='ARCHIVED' WHERE id=?",[batch]);
    await audit(c,actor(req),'ARCHIVE_IMPORT','import',batch,reason,old,{status:'ARCHIVED'});
  });
  ok(res,null,'Import archived. Attendance records and source files were preserved.');
}));
api.post('/imports/:id/restore',permit('imports.manage'),route(async(req,res)=>{
  const batch=id(req.params.id),reason=reasonSchema.parse(req.body.reason);
  await transaction(async c=>{
    const [current]=await rows<any>(c,'SELECT status FROM import_batches WHERE id=? FOR UPDATE',[batch]);
    if(!current)return fail(404,'Import not found');
    if(current.status!=='ARCHIVED')return fail(409,'Import is not archived');
    const [event]=await rows<any>(c,"SELECT before_json FROM audit_logs WHERE entity_type='import' AND entity_id=? AND action='ARCHIVE_IMPORT' ORDER BY id DESC LIMIT 1",[batch]);
    let status='UPLOADED';try{const before=typeof event.before_json==='string'?JSON.parse(event.before_json):event.before_json;status=before?.status||status}catch{}
    await run(c,'UPDATE import_batches SET status=? WHERE id=?',[status,batch]);
    await audit(c,actor(req),'RESTORE_IMPORT','import',batch,reason,{status:'ARCHIVED'},{status});
  });
  ok(res,null,'Import restored');
}));
api.get('/imports/:id/purge-impact',permit('imports.manage'),route(async(req,res)=>{
  const batch=id(req.params.id),[b]=await rows<any>(pool,'SELECT id,original_filename,status FROM import_batches WHERE id=?',[batch]);
  if(!b)return fail(404,'Import not found');
  const [impact]=await rows<any>(pool,`SELECT COUNT(a.id) attendance,COUNT(s.id) signatures,COUNT(m.id) collections FROM attendance_records a LEFT JOIN signatures s ON s.attendance_id=a.id LEFT JOIN milk_collections m ON m.attendance_id=a.id WHERE a.source_batch_id=?`,[batch]);
  ok(res,{batch:b,impact:{attendance:Number(impact.attendance||0),signatures:Number(impact.signatures||0),collections:Number(impact.collections||0)}});
}));
api.post('/imports/:id/purge',permit('imports.manage'),route(async(req,res)=>{
  const batch=id(req.params.id);z.object({confirm:z.literal(true)}).parse(req.body);
  const [target]=await rows<any>(pool,'SELECT stored_file_key FROM import_batches WHERE id=?',[batch]);
  if(!target)return fail(404,'Import not found');
  if(typeof target.stored_file_key!=='string'||!target.stored_file_key)return fail(500,'The import has no valid stored workbook key. No records were changed.');
  const fileKey=target.stored_file_key;let backup:Buffer|undefined;
  try{backup=await readStored('uploads',fileKey)}catch(e:any){
    if(e.code!=='ENOENT'){
      console.error('Import purge could not read workbook',String(e?.code||e?.name||'StorageError'),String(e?.message||''));
      return fail(503,'The uploaded workbook could not be read from storage. Check the backend Vercel Blob connection; no database records were changed.');
    }
  }
  if(backup)try{await deleteStored('uploads',fileKey)}catch(e:any){
    console.error('Import purge could not delete workbook',String(e?.code||e?.name||'StorageError'),String(e?.message||''));
    return fail(503,'The uploaded workbook could not be deleted from storage. Check the backend Vercel Blob connection; no database records were changed.');
  }
  let impact:{attendance:number;signatures:number;collections:number};
  try{impact=await transaction(async c=>{
    const [record]=await rows<any>(c,'SELECT * FROM import_batches WHERE id=? FOR UPDATE',[batch]);
    if(!record)return fail(404,'Import not found');
    if(record.stored_file_key!==fileKey)return fail(409,'Import file changed during deletion. Refresh and try again.');
    // Delete children by the batch relation itself. This also handles an empty
    // attendance set without generating invalid IN () SQL and avoids large ID lists.
    const [counts]=await rows<any>(c,`SELECT
      (SELECT COUNT(*) FROM attendance_records WHERE source_batch_id=?) attendance,
      (SELECT COUNT(*) FROM signatures s JOIN attendance_records a ON a.id=s.attendance_id WHERE a.source_batch_id=?) signatures,
      (SELECT COUNT(*) FROM milk_collections m JOIN attendance_records a ON a.id=m.attendance_id WHERE a.source_batch_id=?) collections`,[batch,batch,batch]);
    const attendance=Number(counts?.attendance||0),signatures=Number(counts?.signatures||0),collections=Number(counts?.collections||0);
    await run(c,'DELETE FROM milk_collections WHERE attendance_id IN (SELECT id FROM attendance_records WHERE source_batch_id=?)',[batch]);
    await run(c,'DELETE FROM signatures WHERE attendance_id IN (SELECT id FROM attendance_records WHERE source_batch_id=?)',[batch]);
    await run(c,'DELETE FROM signature_history WHERE attendance_id IN (SELECT id FROM attendance_records WHERE source_batch_id=?)',[batch]);
    await run(c,'DELETE FROM attendance_records WHERE source_batch_id=?',[batch]);
    await run(c,'DELETE FROM import_rows WHERE batch_id=?',[batch]);
    await run(c,'DELETE FROM import_batches WHERE id=?',[batch]);
    await audit(c,actor(req),'PURGE_IMPORT','import',batch,'Permanent deletion confirmed after warning',null,{attendance,signatures,collections});
    return {attendance,signatures,collections};
  })}catch(e:any){
    if(backup)try{await restoreStored('uploads',fileKey,backup)}catch(restoreError){console.error('Import file restore after failed deletion failed',String((restoreError as Error).message))}
    if(e instanceof HttpError)throw e;
    const code=String(e?.code||e?.errno||e?.name||'UNKNOWN');console.error('Import purge failed',code,e?.stack||'');
    return fail(500,`Import deletion failed (${code}). The database transaction was rolled back and the workbook was restored when possible.`);
  }
  ok(res,{deleted:true,impact},'Import and its dependent records were permanently deleted');
}));
api.get('/imports/:id',permit('imports.manage'),route(async(req,res)=>{
  const batch=id(req.params.id);
  const [b]=await rows<any>(pool,'SELECT id,attendance_date,original_filename,status,totals_json,mapping_json,created_at FROM import_batches WHERE id=?',[batch]);
  if(!b)return fail(404,'Import not found');
  ok(res,{batch:b,exceptions:await rows(pool,"SELECT * FROM import_rows WHERE batch_id=? AND validation_status NOT IN ('ELIGIBLE','UNCHANGED') LIMIT 500",[batch])});
}));
api.post('/imports/:id/reprocess',permit('imports.manage'),route(async(req,res)=>{
  const batch=id(req.params.id), reason=reasonSchema.parse(req.body.reason);
  const [b]=await rows<any>(pool,'SELECT * FROM import_batches WHERE id=?',[batch]);if(!b)return fail(404,'Import not found');
  const result=await transaction(async c=>{
    const r=await run(c,"INSERT INTO import_batches(attendance_date,original_filename,stored_file_key,file_hash,uploaded_by,status) VALUES(?,?,?,?,?,'UPLOADED')",[b.attendance_date,b.original_filename,b.stored_file_key,b.file_hash,actor(req)]);
    await audit(c,actor(req),'REPROCESS','import',r.insertId,reason,null,{original:batch});return r.insertId;
  });
  const sheets=await inspect(await readStored('uploads',b.stored_file_key),b.stored_file_key.split('.').pop());
  ok(res,{id:result,sheets:sheets.map(s=>({...s,mapping:suggested(s.headers)})),duplicate:true});
}));
function filters(req:Req){
  const date=dateOf(req.query.date), end=dateOf(req.query.end||date), shift=shiftOf(req.query.shift);
  if(end<date) return fail(400,'End date must follow start date');
  let where='a.attendance_date BETWEEN ? AND ?';const args:any[]=[date,end];
  if(shift){where+=' AND s.code=?';args.push(shift)}
  if(req.query.q){where+=" AND (e.full_name LIKE ? OR e.employee_code LIKE ? OR e.department LIKE ?)";const q='%'+String(req.query.q).slice(0,100)+'%';args.push(q,q,q)}
  if(req.query.signature==='SIGNED')where+=" AND sg.status='ACTIVE'";
  if(req.query.signature==='PENDING')where+=" AND (sg.status IS NULL OR sg.status<>'ACTIVE')";
  if(req.query.signature==='VOIDED')where+=" AND sg.status='VOIDED'";
  if(['COLLECTED','NOT_RECORDED','NOT_COLLECTED','EXCEPTION'].includes(String(req.query.collection))){where+=" AND COALESCE(mc.status,'NOT_RECORDED')=?";args.push(req.query.collection)}
  if(req.query.batch){where+=' AND a.source_batch_id=?';args.push(id(req.query.batch))}
  if(req.query.from){where+=' AND a.arrival_time>=?';args.push(parseTime(req.query.from)||fail(400,'Invalid start time'))}
  if(req.query.to){where+=' AND a.arrival_time<=?';args.push(parseTime(req.query.to)||fail(400,'Invalid end time'))}
  return {where,args,date,end,shift};
}
const attendanceSelect=`SELECT a.id,a.employee_id,e.employee_code,e.full_name name,e.department,a.arrival_time,a.attendance_date,s.code shift,a.status,CASE WHEN sg.status='ACTIVE' THEN 'SIGNED' WHEN sg.status='VOIDED' THEN 'VOIDED' ELSE 'PENDING' END signature_status,COALESCE(mc.status,'NOT_RECORDED') collection_status,mc.quantity,mc.note FROM attendance_records a JOIN employees e ON e.id=a.employee_id JOIN shifts s ON s.id=a.shift_id LEFT JOIN signatures sg ON sg.attendance_id=a.id LEFT JOIN milk_collections mc ON mc.attendance_id=a.id`;
api.get('/admin/attendance',permit('dashboard.read'),route(async(req,res)=>{
  const f=filters(req), page=Math.max(1,Math.min(100000,Number(req.query.page)||1)), limit=50;
  const [stats]=await rows<any>(pool,`SELECT COUNT(*) total,COALESCE(SUM(sg.status='ACTIVE'),0) signed,COALESCE(SUM(mc.status='COLLECTED'),0) collected FROM attendance_records a JOIN employees e ON e.id=a.employee_id JOIN shifts s ON s.id=a.shift_id LEFT JOIN signatures sg ON sg.attendance_id=a.id LEFT JOIN milk_collections mc ON mc.attendance_id=a.id WHERE ${f.where}`,f.args);
  const list=await rows(pool,`${attendanceSelect} WHERE ${f.where} ORDER BY a.attendance_date DESC,e.full_name,a.id LIMIT 50 OFFSET ${(Math.floor(page)-1)*limit}`,f.args);
  ok(res,{rows:list,stats,page:Math.floor(page),limit});
}));
api.get('/admin/attendance/:id',permit('dashboard.read'),route(async(req,res)=>{
  const [a]=await rows(pool,`${attendanceSelect} WHERE a.id=?`,[id(req.params.id)]);
  if(!a)return fail(404,'Attendance not found');ok(res,a);
}));
api.get('/admin/attendance/:id/signature',(req:Req,res,next)=>req.user?.permissions.some(p=>['dashboard.read','reports.read','collection.manage'].includes(p))?next():res.status(403).json({success:false,message:'Permission required'}),route(async(req,res)=>{
  const [s]=await rows<any>(pool,'SELECT file_key FROM signatures WHERE attendance_id=?',[id(req.params.id)]);
  if(!s)return fail(404,'Signature not found');
  try{res.type(s.file_key.endsWith('.webp')?'image/webp':'image/png').set('Cache-Control','private, no-store').send(await readStored('signatures',s.file_key))}
  catch(e:any){
    if(e?.code==='ENOENT')return fail(404,'The saved signature image is unavailable. The employee can sign again after an administrator allows it.');
    console.error('Signature image storage read failed',String(e?.code||e?.name||'StorageError'),String(e?.message||''));
    return fail(503,'Signature storage is unavailable. Check the backend Vercel Blob connection and retry.');
  }
}));
api.post('/admin/attendance',permit('attendance.manage'),route(async(req,res)=>{
  const b=z.object({employeeId:z.number().int().positive(),date:dateSchema,shift:z.enum(['MORNING','EVENING']),arrival:z.string(),reason:reasonSchema}).parse(req.body);
  const time=parseTime(b.arrival);if(!time||classify(time,await windows(b.date))!==b.shift)return fail(400,'Arrival must be inside the selected shift');
  const result=await transaction(async c=>{
    const [e]=await rows<any>(c,'SELECT id FROM employees WHERE id=? AND is_active=1',[b.employeeId]);if(!e)return fail(404,'Active employee not found');
    const shift=b.shift==='MORNING'?1:2;
    const r=await run(c,'INSERT INTO attendance_records(employee_id,attendance_date,shift_id,arrival_time) VALUES(?,?,?,?)',[b.employeeId,b.date,shift,time]);
    await audit(c,actor(req),'CREATE','attendance',r.insertId,b.reason,null,b);return r.insertId;
  });notify();ok(res,{id:result});
}));
api.patch('/admin/attendance/:id',permit('attendance.manage'),route(async(req,res)=>{
  const att=id(req.params.id);
  const b=z.object({date:dateSchema,shift:z.enum(['MORNING','EVENING']),arrival:z.string(),status:z.enum(['ELIGIBLE','ARCHIVED']).default('ELIGIBLE'),reason:reasonSchema}).parse(req.body);
  const time=parseTime(b.arrival);if(!time||classify(time,await windows(b.date))!==b.shift)return fail(400,'Arrival must be inside the selected shift');
  await transaction(async c=>{
    const [old]=await rows<any>(c,'SELECT * FROM attendance_records WHERE id=? FOR UPDATE',[att]);if(!old)return fail(404,'Attendance not found');
    const [sig]=await rows<any>(c,"SELECT id FROM signatures WHERE attendance_id=? AND status='ACTIVE'",[att]);
    if(sig)return fail(409,'Void the active signature before correcting attendance');
    await run(c,'UPDATE attendance_records SET attendance_date=?,shift_id=?,arrival_time=?,status=? WHERE id=?',[b.date,b.shift==='MORNING'?1:2,time,b.status,att]);
    await audit(c,actor(req),'CORRECT','attendance',att,b.reason,old,b);
  });notify();ok(res,null);
}));
api.post('/admin/attendance/:id/void-signature',permit('attendance.manage'),route(async(req,res)=>{
  const att=id(req.params.id), reason=reasonSchema.parse(req.body.reason);
  await transaction(async c=>{
    const [attendance]=await rows<any>(c,'SELECT id FROM attendance_records WHERE id=? FOR UPDATE',[att]);
    if(!attendance)return fail(404,'Attendance not found');
    const [s]=await rows<any>(c,"SELECT * FROM signatures WHERE attendance_id=? AND status='ACTIVE'",[att]);if(!s)return fail(404,'Active signature not found');
    await run(c,"UPDATE signatures SET status='VOIDED',voided_by=?,voided_at=UTC_TIMESTAMP(),void_reason=? WHERE attendance_id=?",[actor(req),reason,att]);
    await audit(c,actor(req),'ALLOW_RESIGN','attendance',att,reason,{status:'ACTIVE',signatureId:s.id},{status:'VOIDED',collectionPreserved:true});
  });notify();ok(res,null);
}));
api.get('/admin/employees',permit('employees.manage'),route(async(req,res)=>{
  const term=String(req.query.q||'').trim().slice(0,100).replace(/[!%_]/g,'!$&');
  const page=Math.max(1,Math.floor(Number(req.query.page)||1));
  const offset=(Math.min(page,100000)-1)*100,prefix=term+'%';
  const search=`SELECT * FROM employees WHERE full_name LIKE ? ESCAPE '!' OR employee_code LIKE ? ESCAPE '!' OR department LIKE ? ESCAPE '!' ORDER BY full_name LIMIT 100 OFFSET ${offset}`;
  let list=await rows(pool,search,[prefix,prefix,prefix]);
  if(!list.length&&term)list=await rows(pool,search,['%'+term+'%','%'+term+'%','%'+term+'%']);
  ok(res,list);
}));
const employeeSchema=z.object({code:z.string().trim().min(1).max(60),name:z.string().trim().min(1).max(180),department:z.string().trim().max(120).default(''),active:z.boolean().default(true)});
api.post('/admin/employees',permit('employees.manage'),route(async(req,res)=>{
  const b=employeeSchema.parse(req.body);
  const result=await transaction(async c=>{
    const r=await run(c,'INSERT INTO employees(employee_code,full_name,department,is_active) VALUES(?,?,?,?)',[b.code,b.name,b.department||null,b.active]);
    await audit(c,actor(req),'CREATE','employee',r.insertId,null,null,b);return r.insertId;
  });ok(res,{id:result});
}));
api.patch('/admin/employees/:id',permit('employees.manage'),route(async(req,res)=>{
  const eid=id(req.params.id), b=employeeSchema.parse(req.body);
  await transaction(async c=>{
    const [old]=await rows<any>(c,'SELECT * FROM employees WHERE id=? FOR UPDATE',[eid]);if(!old)return fail(404,'Employee not found');
    await run(c,'UPDATE employees SET employee_code=?,full_name=?,department=?,is_active=? WHERE id=?',[b.code,b.name,b.department||null,b.active,eid]);
    await audit(c,actor(req),'UPDATE','employee',eid,null,old,b);
  });ok(res,null);
}));
api.get('/admin/users',permit('users.manage'),route(async(_req,res)=>ok(res,await rows(pool,'SELECT u.id,u.full_name,u.username,u.role_id,u.is_active,r.name role FROM users u JOIN roles r ON r.id=u.role_id ORDER BY u.id'))));
api.get('/admin/roles',permit('users.manage'),route(async(_req,res)=>ok(res,await rows(pool,'SELECT * FROM roles ORDER BY id'))));
const passwordSchema=z.string().min(6,'Password must be at least 6 characters').max(72,'Password must be at most 72 characters').regex(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).+$/,'Password must include an uppercase letter, a lowercase letter, a number, and a special character');
const userSchema=z.object({name:z.string().trim().min(1).max(180),username:z.string().trim().min(3).max(100),roleId:z.number().int().min(1).max(4),active:z.boolean().default(true),password:passwordSchema.optional()});
api.post('/admin/users',permit('users.manage'),route(async(req,res)=>{
  const b=userSchema.parse(req.body);if(!b.password)return fail(400,'Password required');
  const password=await bcrypt.hash(b.password,12);
  const result=await transaction(async c=>{
    const r=await run(c,'INSERT INTO users(full_name,username,password_hash,role_id,is_active) VALUES(?,?,?,?,?)',[b.name,b.username,password,b.roleId,b.active]);
    await audit(c,actor(req),'CREATE','user',r.insertId,null,null,{username:b.username,roleId:b.roleId});return r.insertId;
  });ok(res,{id:result});
}));
api.patch('/admin/users/:id',permit('users.manage'),route(async(req,res)=>{
  const uid=id(req.params.id),b=userSchema.parse(req.body);
  if(uid===actor(req)&&(!b.active||b.roleId!==1))return fail(400,'Cannot remove your own administrator access');
  await transaction(async c=>{
    const [old]=await rows<any>(c,'SELECT id,full_name,username,role_id,is_active FROM users WHERE id=? FOR UPDATE',[uid]);if(!old)return fail(404,'User not found');
    await run(c,'UPDATE users SET full_name=?,username=?,role_id=?,is_active=? WHERE id=?',[b.name,b.username,b.roleId,b.active,uid]);
    await run(c,'DELETE FROM sessions WHERE user_id=?',[uid]);
    await audit(c,actor(req),'UPDATE','user',uid,null,old,{name:b.name,username:b.username,roleId:b.roleId,active:b.active});
  });ok(res,null);
}));
api.delete('/admin/users/:id',permit('users.manage'),route(async(req,res)=>{
  const uid=id(req.params.id);if(uid===actor(req))return fail(400,'You cannot deactivate your own account');
  await transaction(async c=>{
    const [old]=await rows<any>(c,'SELECT id,full_name,username,role_id,is_active FROM users WHERE id=? FOR UPDATE',[uid]);if(!old)return fail(404,'User not found');
    if(Number(old.role_id)===1&&old.is_active){const admins=await rows<any>(c,'SELECT id FROM users WHERE role_id=1 AND is_active=1 FOR UPDATE');if(admins.length<=1)return fail(409,'The last active administrator cannot be deactivated');}
    await run(c,'UPDATE users SET is_active=0 WHERE id=?',[uid]);
    await run(c,'DELETE FROM sessions WHERE user_id=?',[uid]);
    await audit(c,actor(req),'DEACTIVATE','user',uid,'Admin deactivated account',old,{active:false});
  });ok(res,null);
}));
api.post('/admin/users/:id/reset-password',permit('users.manage'),route(async(req,res)=>{
  const uid=id(req.params.id), b=z.object({password:passwordSchema}).parse(req.body);
  const password=await bcrypt.hash(b.password,12);
  await transaction(async c=>{
    const r=await run(c,'UPDATE users SET password_hash=? WHERE id=?',[password,uid]);if(!r.affectedRows)return fail(404,'User not found');
    await run(c,'DELETE FROM sessions WHERE user_id=?',[uid]);await audit(c,actor(req),'RESET_PASSWORD','user',uid);
  });ok(res,null);
}));
api.get('/collection',permit('collection.manage'),route(async(req,res)=>{
  const f=filters(req);
  ok(res,await rows(pool,`${attendanceSelect} WHERE ${f.where} AND sg.status='ACTIVE' AND a.status='ELIGIBLE' ORDER BY e.full_name LIMIT 1000`,f.args));
}));
async function collectionChange(req:Req,att:number,body:{status:string;quantity?:number;note?:string},correction:boolean){
  const config=await settings();if(!config.collectionEnabled)return fail(403,'Collection verification is disabled');
  if(body.quantity!=null&&!config.quantityEnabled)return fail(400,'Quantity recording is disabled');
  await transaction(async c=>{
    const [a]=await rows<any>(c,'SELECT id FROM attendance_records WHERE id=? FOR UPDATE',[att]);if(!a)return fail(404,'Attendance not found');
    const [s]=await rows<any>(c,"SELECT id FROM signatures WHERE attendance_id=? AND status='ACTIVE'",[att]);if(!s)return fail(409,'An active signature is required');
    const [old]=await rows<any>(c,'SELECT * FROM milk_collections WHERE attendance_id=?',[att]);
  if(old&&!correction){if(old.status==='COLLECTED'&&body.status==='COLLECTED')return;return fail(409,'Collection already recorded; use a correction')}
    if(correction&&(!old||!body.note||body.note.trim().length<3))return fail(400,'A correction reason is required');
    await run(c,`INSERT INTO milk_collections(attendance_id,status,quantity,collected_by,note) VALUES(?,?,?,?,?) ON DUPLICATE KEY UPDATE status=VALUES(status),quantity=VALUES(quantity),collected_by=VALUES(collected_by),collected_at=UTC_TIMESTAMP(),note=VALUES(note)`,[att,body.status,body.quantity??null,actor(req),body.note||null]);
    await audit(c,actor(req),correction?'CORRECT_COLLECTION':'COLLECT','attendance',att,body.note||null,old||null,body);
  });notify();
}
const collectionSchema=z.object({status:z.enum(['COLLECTED','NOT_COLLECTED','EXCEPTION']).default('COLLECTED'),quantity:z.number().positive().max(999999).optional(),note:z.string().max(500).optional()});
api.post('/collection/:id/confirm',(req:Req,res,next)=>req.user?.role_id===3&&req.user.permissions.includes('collection.confirm')?next():res.status(403).json({success:false,message:'Only a Milk Collection Officer can confirm a handover'}),route(async(req,res)=>{
  await collectionChange(req,id(req.params.id),collectionSchema.parse(req.body),false);ok(res,null);
}));
api.patch('/collection/:id',permit('collection.manage'),route(async(req,res)=>{
  await collectionChange(req,id(req.params.id),collectionSchema.parse(req.body),true);ok(res,null);
}));
api.get('/admin/settings',permit('settings.manage'),route(async(_req,res)=>ok(res,{general:await settings(),windows:await windows(kigaliDate())})));
api.patch('/admin/settings',permit('settings.manage'),route(async(req,res)=>{
  const b=z.object({organisation:z.string().trim().min(1).max(120),collectionEnabled:z.boolean(),quantityEnabled:z.boolean(),allowLateSigning:z.boolean(),effectiveDate:dateSchema,
    windows:z.array(z.object({code:z.enum(['MORNING','EVENING']),start:z.string(),end:z.string()})).length(2),reason:reasonSchema}).parse(req.body);
  const ws=b.windows.map(w=>({...w,start:parseTime(w.start)||'',end:parseTime(w.end)||''}));
  if(new Set(ws.map(w=>w.code)).size!==2||ws.some(w=>!w.start||!w.end||w.start>w.end)||!(ws[0].end<ws[1].start||ws[1].end<ws[0].start))return fail(400,'Shift windows must be valid and non-overlapping');
  if(b.effectiveDate<kigaliDate())return fail(400,'Effective date cannot be in the past');
  await transaction(async c=>{
    const old=await settings(c);
    await run(c,"UPDATE system_settings SET setting_value=?,updated_by=? WHERE setting_key='general'",[JSON.stringify({organisation:b.organisation,collectionEnabled:b.collectionEnabled,quantityEnabled:b.quantityEnabled,allowLateSigning:b.allowLateSigning}),actor(req)]);
    for(const w of ws) {
      const [prior]=await rows(c,'SELECT id FROM shift_rules WHERE shift_id=? AND effective_date=?',[w.code==='MORNING'?1:2,b.effectiveDate]);
      if(prior.length) return fail(409,'A rule already exists for this effective date');
      await run(c,'INSERT INTO shift_rules(shift_id,start_time,end_time,effective_date) VALUES(?,?,?,?)',[w.code==='MORNING'?1:2,w.start,w.end,b.effectiveDate]);
    }
    await audit(c,actor(req),'UPDATE','settings',null,b.reason,old,b);
  });ok(res,null);
}));
api.get('/admin/audit-logs',permit('audit.read'),route(async(req,res)=>{
  const page=Math.max(1,Math.min(100000,Math.floor(Number(req.query.page)||1)));
  ok(res,await rows(pool,'SELECT a.*,u.full_name actor FROM audit_logs a LEFT JOIN users u ON u.id=a.actor_user_id ORDER BY a.id DESC LIMIT 100 OFFSET '+(page-1)*100));
}));
api.get('/reports/assignment',permit('reports.read'),route(async(req,res)=>{
  const f=filters(req);
  const mode=z.enum(['IN','OUT']).parse(req.query.mode||'OUT');
  const q='%'+String(req.query.q||'').slice(0,100)+'%';
  ok(res,await rows(pool,`SELECT e.id,e.employee_code,e.full_name name,e.department FROM employees e WHERE e.is_active=1 AND (e.full_name LIKE ? OR e.employee_code LIKE ? OR e.department LIKE ?) AND ${mode==='OUT'?'NOT ':''}EXISTS (SELECT 1 FROM attendance_records a JOIN shifts s ON s.id=a.shift_id WHERE a.employee_id=e.id AND ${f.where.replace(/ AND \(e.full_name LIKE \? OR e.employee_code LIKE \? OR e.department LIKE \?\)/,'')} ) LIMIT 1000`,[q,q,q,...f.args.filter((_,i)=>!req.query.q||i<2||i>4)]));
}));
api.get('/reports/daily',permit('reports.read'),route(async(req,res)=>{
  const f=filters(req);ok(res,await rows(pool,`${attendanceSelect} WHERE ${f.where} ORDER BY a.attendance_date,e.full_name LIMIT 10000`,f.args));
}));
api.get('/reports/export.:format',permit('reports.read'),route(async(req,res)=>{
  const f=filters(req), format=z.enum(['xlsx','csv','pdf']).parse(req.params.format);
  const list=await rows<any>(pool,`${attendanceSelect} WHERE ${f.where} ORDER BY a.attendance_date,e.full_name LIMIT 10001`,f.args);
  if(list.length>10000)return fail(400,'Narrow the filters to 10,000 records');
  const headings=['No','Name','Arrival Time','Attendance day','Absent day','Signature','Shift','Milk collection'];
  const data=list.map((r,i)=>[i+1,r.name,r.arrival_time,r.attendance_date,'—',r.signature_status,r.shift,r.collection_status]);
  await audit(pool,actor(req),'EXPORT','report',null,null,null,{format,date:f.date,end:f.end,shift:f.shift,count:list.length});
  res.setHeader('Content-Disposition',`attachment; filename="sdas-${f.date}.${format}"`);
  if(format==='csv'){
    const csv=[headings,...data].map(r=>r.map(v=>'"'+safeCell(v).replaceAll('"','""')+'"').join(',')).join('\r\n');
    return res.type('text/csv').send('\uFEFF'+csv);
  }
  if(format==='xlsx'){
    const book=new ExcelJS.Workbook(), sheet=book.addWorksheet('Attendance');
    sheet.addRow(headings);for(const r of data)sheet.addRow(r);
    sheet.getRow(1).font={bold:true};sheet.columns.forEach((c,i)=>{c.width=[8,30,18,20,16,18,18,22][i]});
    res.type('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    await book.xlsx.write(res);return res.end();
  }
  const config=await settings();
  const doc=new PDFDocument({size:'A4',layout:'landscape',margin:30,bufferPages:true});
  res.type('application/pdf');doc.pipe(res);
  const widths=[32,175,85,95,70,80,80,105];
  let y=0;
  function line(values:unknown[],header=false){
    let x=30;doc.font(header?'Helvetica-Bold':'Helvetica').fontSize(9);
    values.forEach((v,i)=>{doc.text(String(v),x,y,{width:widths[i]-5,height:20,ellipsis:true});x+=widths[i]});
    y+=23;doc.moveTo(30,y-4).lineTo(752,y-4).stroke();
  }
  function pageHead(){doc.font('Helvetica-Bold').fontSize(16).text('Employee Attendance and Milk Collection Report',30,28);
    doc.font('Helvetica').fontSize(10).text(`${config.organisation} | ${f.date} – ${f.end} | ${f.shift||'All shifts'} | Generated ${kigaliDate()} ${kigaliTime()}`,30,52);
    y=78;line(headings,true);}
  pageHead();
  for(const r of data){if(y>545){doc.addPage();pageHead();}line(r);}
  const range=doc.bufferedPageRange();
  for(let p=range.start;p<range.start+range.count;p++){doc.switchToPage(p);doc.fontSize(9).text(`Page ${p+1} of ${range.count}`,680,570,{lineBreak:false});}
  doc.end();
}));
app.use('/api/v1',api);
app.use('/api',(_req,res)=>res.status(404).json({success:false,message:'Endpoint not found'}));
app.use((err:any,_req:Request,res:Response,_next:NextFunction)=>{
  if(res.headersSent)return;
  if(err instanceof HttpError)return res.status(err.status).json({success:false,code:err.code,message:err.message});
  if(err instanceof z.ZodError)return res.status(400).json({success:false,message:'Invalid request',issues:err.issues.map(i=>({path:i.path,message:i.message}))});
  if(err instanceof multer.MulterError)return res.status(err.code==='LIMIT_FILE_SIZE'?413:400).json({success:false,message:'Upload rejected'});
  if(err.code==='ER_DUP_ENTRY')return res.status(409).json({success:false,message:'A matching record already exists'});
  console.error('Request failed',err.code||err.name||'Error');
  return res.status(500).json({success:false,message:'An unexpected error occurred'});
});
export default app;
if(!process.env.VERCEL){
  const server=app.listen(Number(process.env.PORT||5000),production?'0.0.0.0':'127.0.0.1',()=>console.log('SDAS API listening'));
  function shutdown(){server.close(()=>void pool.end().finally(()=>process.exit(0)));setTimeout(()=>process.exit(1),10000).unref();}
  process.on('SIGTERM',shutdown);process.on('SIGINT',shutdown);
}
