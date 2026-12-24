import { readdir, readFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import dotenv from 'dotenv';
import { head, put } from '@vercel/blob';
const rootEnv=resolve(process.cwd(),'../.env');
dotenv.config({path:rootEnv});
dotenv.config();
const storage=resolve(process.env.STORAGE_DIR||'../storage');
if(!process.env.BLOB_READ_WRITE_TOKEN)throw new Error('Set BLOB_READ_WRITE_TOKEN to a token for the destination private Blob store');
let copied=0;
for(const kind of ['uploads','signatures'] as const){
  let names:string[]=[];try{names=await readdir(join(storage,kind))}catch(e:any){if(e.code==='ENOENT')continue;throw e}
  for(const name of names){
    if(!/^[a-f0-9-]{36}\.(png|webp|xlsx|xls|csv)$/.test(name))throw new Error(`Unexpected stored file name in ${kind}`);
    const data=await readFile(join(storage,kind,name));
    const destination=`${kind}/${name}`;
    const uploaded=await put(destination,data,{access:'private',allowOverwrite:true});
    const check=await head(uploaded.pathname);
    if(check.size!==data.length)throw new Error(`Blob verification failed for one ${kind} file`);
    copied++;
  }
}
console.log(`Copied and verified ${copied} private files. Local files were kept.`);
