import mysql from 'mysql2/promise';
import dotenv from 'dotenv';
import { resolve } from 'node:path';
import type { PoolConnection, RowDataPacket, ResultSetHeader } from 'mysql2/promise';
dotenv.config({path:resolve(process.cwd(),'../.env')});
dotenv.config();
const url=process.env.DATABASE_URL;
if(!url)throw new Error('DATABASE_URL is required');
const parsed=new URL(url);
export const pool=mysql.createPool({host:parsed.hostname,port:Number(parsed.port||3306),user:decodeURIComponent(parsed.username),password:decodeURIComponent(parsed.password),database:decodeURIComponent(parsed.pathname.slice(1)),...(process.env.DB_TLS==='true'?{ssl:{rejectUnauthorized:true}}:{}),connectionLimit:2,dateStrings:true,timezone:'Z',multipleStatements:false});
export type DB=typeof pool|PoolConnection;
export async function rows<T=Record<string,any>>(db:DB,sql:string,args:any[]=[]):Promise<T[]>{const [result]=await db.execute<RowDataPacket[]>(sql,args);return result as T[]}
export async function run(db:DB,sql:string,args:any[]=[]):Promise<ResultSetHeader>{const [result]=await db.execute<ResultSetHeader>(sql,args);return result}
export async function transaction<T>(fn:(c:PoolConnection)=>Promise<T>):Promise<T>{const c=await pool.getConnection();try{await c.beginTransaction();const value=await fn(c);await c.commit();return value}catch(e){await c.rollback();throw e}finally{c.release()}}
