import { del, get, put } from '@vercel/blob';
import { mkdir, writeFile, readFile, unlink } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
export const storage=resolve(process.env.STORAGE_DIR||fileURLToPath(new URL('../../storage',import.meta.url)));
const validKey=(key:string)=>/^[a-f0-9-]{36}\.(png|webp|xlsx|xls|csv)$/.test(key);
const useBlob=()=>process.env.VERCEL==='1'||Boolean(process.env.BLOB_READ_WRITE_TOKEN);
const pathname=(kind:'uploads'|'signatures',key:string)=>`${kind}/${key}`;
function missing(){const e=new Error('Stored file not found') as NodeJS.ErrnoException;e.code='ENOENT';return e}
function contentType(key:string){return key.endsWith('.png')?'image/png':key.endsWith('.webp')?'image/webp':key.endsWith('.csv')?'text/csv':key.endsWith('.xlsx')?'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':'application/vnd.ms-excel'}
export async function saveFile(kind:'uploads'|'signatures',ext:string,data:Buffer){
  const key=randomUUID()+'.'+ext;
  if(useBlob()){await put(pathname(kind,key),data,{access:'private',contentType:contentType(key)});return key}
  await mkdir(join(storage,kind),{recursive:true,mode:0o700});await writeFile(join(storage,kind,key),data,{flag:'wx',mode:0o600});return key;
}
export async function readStored(kind:'uploads'|'signatures',key:string){
  if(!validKey(key))throw new Error('Invalid file key');
  if(useBlob()){const result=await get(pathname(kind,key),{access:'private',useCache:false});if(!result||result.statusCode!==200)throw missing();return Buffer.from(await new Response(result.stream).arrayBuffer())}
  return readFile(join(storage,kind,key));
}
export async function deleteStored(kind:'uploads'|'signatures',key:string){
  if(!validKey(key))throw new Error('Invalid file key');
  if(useBlob()){await del(pathname(kind,key));return}
  try{await unlink(join(storage,kind,key))}catch(e:any){if(e.code!=='ENOENT')throw e}
}
export async function restoreStored(kind:'uploads'|'signatures',key:string,data:Buffer){
  if(!validKey(key))throw new Error('Invalid file key');
  if(useBlob()){await put(pathname(kind,key),data,{access:'private',contentType:contentType(key),allowOverwrite:true});return}
  await mkdir(join(storage,kind),{recursive:true,mode:0o700});await writeFile(join(storage,kind,key),data,{flag:'wx',mode:0o600});
}
