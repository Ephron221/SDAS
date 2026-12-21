import dotenv from 'dotenv';
import { resolve } from 'node:path';
import mysql from 'mysql2/promise';
import { createHash } from 'node:crypto';
import type { PoolConnection, RowDataPacket, ResultSetHeader } from 'mysql2/promise';
dotenv.config({path:resolve(process.cwd(),'../.env')});
dotenv.config();
const configurationErrors:string[]=[];
let u:URL|undefined;
try{
  const value=process.env.DATABASE_URL;
  if(!value)configurationErrors.push('DATABASE_URL is missing');
  else {u=new URL(value);if(!u.hostname||!u.username||!u.pathname||u.pathname==='/')throw new Error();decodeURIComponent(u.username);decodeURIComponent(u.password);decodeURIComponent(u.pathname.slice(1));}
}catch{u=undefined;configurationErrors.push('DATABASE_URL is invalid; URL-encode special characters in its credentials');}
export const databaseConfigurationErrors=[...new Set(configurationErrors)];
// Keep the module loadable so Vercel can return a useful 503 instead of failing
// the whole Function during import. Requests are blocked until valid settings exist.
export const pool = mysql.createPool({
  host:u?.hostname||'127.0.0.1', port:Number(u?.port||3306), user:u?decodeURIComponent(u.username):'unconfigured',
  password:u?decodeURIComponent(u.password):'', database:u?decodeURIComponent(u.pathname.slice(1)):'unconfigured',
  ...(process.env.DB_TLS==='true'?{ssl:{rejectUnauthorized:true}}:{}),
  connectionLimit:process.env.VERCEL?5:10, dateStrings:true, timezone:'Z', multipleStatements:false, enableKeepAlive:true
});
export type DB = typeof pool | PoolConnection;
export async function rows<T=Record<string, any>>(db: DB, sql: string, args: any[]=[]): Promise<T[]> {
  const [result]=await db.execute<RowDataPacket[]>(sql,args); return result as T[];
}
export async function run(db: DB, sql: string, args: any[]=[]): Promise<ResultSetHeader> {
  const [result]=await db.execute<ResultSetHeader>(sql,args); return result;
}
export async function transaction<T>(fn:(c:PoolConnection)=>Promise<T>):Promise<T> {
  const c=await pool.getConnection();
  try { await c.beginTransaction(); const result=await fn(c); await c.commit(); return result; }
  catch(e){ await c.rollback(); throw e; } finally { c.release(); }
}
export function hash(data: string|Buffer) { return createHash('sha256').update(data).digest('hex'); }
export async function audit(db:DB, actor:number|null, action:string, entity:string, id:number|null, reason:string|null=null, before:unknown=null, after:unknown=null) {
  await run(db,'INSERT INTO audit_logs(actor_user_id,action,entity_type,entity_id,reason,before_json,after_json) VALUES(?,?,?,?,?,?,?)',
    [actor,action,entity,id,reason,before==null?null:JSON.stringify(before),after==null?null:JSON.stringify(after)]);
}
