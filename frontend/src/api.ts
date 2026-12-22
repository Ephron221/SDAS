// In production, use the frontend's same-origin Vercel rewrite so session
// cookies remain first-party. VITE_API_BASE_URL is only for local overrides.
const apiOrigin=import.meta.env.PROD?'':(import.meta.env.VITE_API_BASE_URL||'').replace(/\/+$/,'');
export const apiCredentials:RequestCredentials=apiOrigin?'include':'same-origin';
export const apiUrl=(path:string)=>apiOrigin+'/api/v1'+path;
export async function api<T=any>(path:string,options:RequestInit={}):Promise<T>{
  const headers=new Headers(options.headers);
  if(options.body && !(options.body instanceof FormData)) headers.set('Content-Type','application/json');
  const response=await fetch(apiUrl(path),{...options,headers,credentials:apiCredentials});
  const body=await response.json().catch(()=>({message:'Server unavailable'}));
  if(!response.ok||!body.success)throw new Error(body.message||'Request failed');
  return body.data as T;
}
export const post=(path:string,body:unknown={})=>api(path,{method:'POST',body:JSON.stringify(body)});
export const patch=(path:string,body:unknown)=>api(path,{method:'PATCH',body:JSON.stringify(body)});
export type Shift='MORNING'|'EVENING';
export type Attendance={id:number;employee_id:number;employee_code:string;name:string;department:string;arrival_time:string;attendance_date:string;shift:Shift;status:string;signature_status:string;collection_status:string;ticket?:string};
export const today=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'Africa/Kigali',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
export const displayDate=(d:string)=>new Intl.DateTimeFormat('en-GB',{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(d+'T12:00:00Z'));
export const queryString=(obj:Record<string,string>)=>new URLSearchParams(Object.entries(obj).filter(([,v])=>!!v)).toString();
