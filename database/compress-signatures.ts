import sharp from 'sharp';
import { pool,rows,run,transaction } from './db';
import { readStored,saveFile,deleteStored } from '../backend/src/storage.js';

type SignatureRow={id:number;file_key:string};
type HistoryRow={id:number;snapshot_json:unknown};
const parseSnapshot=(value:unknown):Record<string,unknown>|null=>{
  try{const parsed=typeof value==='string'?JSON.parse(value):value;return parsed&&typeof parsed==='object'?parsed as Record<string,unknown>:null}catch{return null}
};

async function replaceImage(oldKey:string,commit:(newKey:string)=>Promise<boolean>):Promise<'compressed'|'skipped'>{
  const source=await readStored('signatures',oldKey);
  const converted=await sharp(source,{limitInputPixels:4096*4096}).webp({quality:92,effort:4,smartSubsample:true}).toBuffer();
  if(converted.length>=source.length)return 'skipped';
  const newKey=await saveFile('signatures','webp',converted);
  let committed=false;
  try{
    const stored=await readStored('signatures',newKey);
    if(!stored.equals(converted))throw new Error('Stored WebP verification failed');
    committed=await commit(newKey);
  }catch(error){await deleteStored('signatures',newKey);throw error}
  if(!committed){await deleteStored('signatures',newKey);return 'skipped'}
  await deleteStored('signatures',oldKey);
  return 'compressed';
}

async function compressSignatures(){
  if(!process.env.BLOB_READ_WRITE_TOKEN)throw new Error('Set BLOB_READ_WRITE_TOKEN for the private Blob store before running this backfill');
  let compressed=0,skipped=0,failed=0;
  const current=await rows<SignatureRow>(pool,"SELECT id,file_key FROM signatures WHERE file_key LIKE '%.png' ORDER BY id");
  for(const signature of current){
    try{
      const result=await replaceImage(signature.file_key,newKey=>transaction(async c=>{
        const [locked]=await rows<SignatureRow>(c,'SELECT id,file_key FROM signatures WHERE id=? FOR UPDATE',[signature.id]);
        if(!locked||locked.file_key!==signature.file_key)return false;
        await run(c,'UPDATE signatures SET file_key=? WHERE id=?',[newKey,signature.id]);return true;
      }));
      if(result==='compressed')compressed++;else skipped++;
    }catch(error){failed++;console.error('Could not compress a current signature',String((error as Error).message))}
  }
  const history=await rows<HistoryRow>(pool,'SELECT id,snapshot_json FROM signature_history ORDER BY id');
  for(const record of history){
    const original=parseSnapshot(record.snapshot_json),oldKey=typeof original?.file_key==='string'?original.file_key:'';
    if(!oldKey.endsWith('.png'))continue;
    try{
      const result=await replaceImage(oldKey,newKey=>transaction(async c=>{
        const [locked]=await rows<HistoryRow>(c,'SELECT id,snapshot_json FROM signature_history WHERE id=? FOR UPDATE',[record.id]);
        const currentSnapshot=parseSnapshot(locked?.snapshot_json);
        if(!currentSnapshot||currentSnapshot.file_key!==oldKey)return false;
        await run(c,'UPDATE signature_history SET snapshot_json=? WHERE id=?',[JSON.stringify({...currentSnapshot,file_key:newKey}),record.id]);return true;
      }));
      if(result==='compressed')compressed++;else skipped++;
    }catch(error){failed++;console.error('Could not compress a historical signature',String((error as Error).message))}
  }
  console.log(JSON.stringify({compressed,skipped,failed}));
  if(failed)process.exitCode=1;
}

compressSignatures().catch(error=>{console.error('Signature compression backfill failed',String((error as Error).message));process.exitCode=1}).finally(()=>pool.end());
