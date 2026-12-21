import dotenv from 'dotenv';
import { resolve } from 'node:path';
import mysql from 'mysql2/promise';
import { createHash } from 'node:crypto';
import type { PoolConnection, RowDataPacket, ResultSetHeader } from 'mysql2/promise';
dotenv.config({path:resolve(process.cwd(),'../.env')});
dotenv.config();
const url = process.env.DATABASE_URL;
if (!url) throw new Error('DATABASE_URL is required');
const u = new URL(url);
export const pool = mysql.createPool({
  host:u.hostname, port:Number(u.port||3306), user:decodeURIComponent(u.username),
  password:decodeURIComponent(u.password), database:decodeURIComponent(u.pathname.slice(1)),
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
