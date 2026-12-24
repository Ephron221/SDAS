import React,{useEffect,useRef,useState} from 'react';
import { Activity, ArrowRight, Check, ChevronDown, Fingerprint, LoaderCircle, X } from 'lucide-react';
import { Link } from 'react-router-dom';
export function Brand({compact=false}:{compact?:boolean}){
  return <Link className="brand" to="/"><span className="brand-mark"><Activity size={27} strokeWidth={2.5}/></span><span><strong>SDAS</strong>{!compact&&<small>Smart Daily Attendance</small>}</span></Link>
}
export function Badge({value}:{value:string}){
  return <span className={'badge '+(['SIGNED','COLLECTED','CONFIRMED','ACTIVE','ELIGIBLE'].includes(value)?'positive':'')}><i/>{value.replaceAll('_',' ')}</span>
}
export function Notice({error,children}:{error?:boolean;children:React.ReactNode}){
  return <div role={error?'alert':'status'} className={'notice '+(error?'error':'')}>{children}</div>
}
export function Loading(){return <div className="loading"><LoaderCircle size={20} className="spin"/> Loading…</div>}
export function Modal({title,onClose,children}:{title:string;onClose:()=>void;children:React.ReactNode}){
  useEffect(()=>{const handler=(e:KeyboardEvent)=>{if(e.key==='Escape')onClose()};window.addEventListener('keydown',handler);return()=>window.removeEventListener('keydown',handler)},[onClose]);
  return <div className="modal-back" onMouseDown={e=>{if(e.target===e.currentTarget)onClose()}}><section role="dialog" aria-modal="true" aria-label={title} className="modal"><header><h2>{title}</h2><button className="icon-button" aria-label="Close" onClick={onClose}><X size={20}/></button></header>{children}</section></div>
}
export function Select({value,onChange,children,label}:{value:string;onChange:(v:string)=>void;children:React.ReactNode;label:string}){
  return <span className="select-wrap"><select aria-label={label} value={value} onChange={e=>onChange(e.target.value)}>{children}</select><ChevronDown size={15}/></span>
}
type Point=[number,number];
export type SignatureData={image:string;mime:'image/webp'|'image/png';points:Point[][];method:string};
export function SignaturePad({onChange}:{onChange:(data:SignatureData|null)=>void}){
  const ref=useRef<HTMLCanvasElement>(null), strokes=useRef<Point[][]>([]), drawing=useRef(false), method=useRef('unknown');
  const [count,setCount]=useState(0);
  const redraw=()=>{
    const c=ref.current;if(!c)return;
    const rect=c.getBoundingClientRect(),dpr=Math.min(window.devicePixelRatio||1,2);
    c.width=Math.round(rect.width*dpr);c.height=Math.round(rect.height*dpr);
    const ctx=c.getContext('2d')!;ctx.scale(dpr,dpr);ctx.fillStyle='#ffffff';ctx.fillRect(0,0,rect.width,rect.height);
    ctx.strokeStyle='#000000';ctx.lineWidth=3;ctx.lineCap='round';ctx.lineJoin='round';
    for(const stroke of strokes.current){ctx.beginPath();stroke.forEach(([x,y],i)=>i?ctx.lineTo(x*rect.width,y*rect.height):ctx.moveTo(x*rect.width,y*rect.height));ctx.stroke()}
  };
  useEffect(()=>{redraw();const observer=new ResizeObserver(redraw);if(ref.current)observer.observe(ref.current);return()=>observer.disconnect()},[]);
  const point=(e:React.PointerEvent<HTMLCanvasElement>):Point=>{const r=e.currentTarget.getBoundingClientRect();return [Math.min(1,Math.max(0,(e.clientX-r.left)/r.width)),Math.min(1,Math.max(0,(e.clientY-r.top)/r.height))]};
  const publish=()=>{
    const points=strokes.current;setCount(points.length);
    let length=0,n=0;for(const s of points){n+=s.length;for(let i=1;i<s.length;i++)length+=Math.hypot(s[i][0]-s[i-1][0],s[i][1]-s[i-1][1])}
    if(n<5||length<0.15){onChange(null);return}
    const canvas=ref.current!,webp=canvas.toDataURL('image/webp',0.92),isWebp=webp.startsWith('data:image/webp;');
    onChange({image:isWebp?webp:canvas.toDataURL('image/png'),mime:isWebp?'image/webp':'image/png',points,method:method.current});
  };
  return <><div className="signature-area"><canvas ref={ref} aria-label="Draw your signature here" onPointerDown={e=>{
    if(strokes.current.length>=500)return;e.currentTarget.setPointerCapture(e.pointerId);drawing.current=true;method.current=['mouse','touch','pen'].includes(e.pointerType)?e.pointerType:'unknown';strokes.current.push([point(e)]);
  }} onPointerMove={e=>{if(!drawing.current)return;const s=strokes.current.at(-1)!;if(s.length<1000)s.push(point(e));redraw()}}
  onPointerUp={()=>{drawing.current=false;publish()}} onPointerCancel={()=>{drawing.current=false;publish()}}/><span className="signature-guide">Sign here</span></div>
  <div className="pad-actions"><button type="button" className="text-button" disabled={!count} onClick={()=>{strokes.current.pop();redraw();publish()}}>Undo</button><button type="button" className="text-button" disabled={!count} onClick={()=>{strokes.current=[];redraw();publish()}}>Clear</button></div></>
}
export function Empty({title='No records found',children}:{title?:string;children?:React.ReactNode}){
  return <div className="empty"><span className="empty-icon"><Fingerprint size={24}/></span><strong>{title}</strong>{children&&<p>{children}</p>}</div>
}
export function Success({children}:{children:React.ReactNode}){return <div className="success-panel"><span className="success-icon"><Check/></span><h2>Signature recorded</h2><p>{children}</p></div>}
export function NextButton({children,onClick,disabled=false}:{children:React.ReactNode;onClick:()=>void;disabled?:boolean}){return <button className="primary" disabled={disabled} onClick={onClick}>{children}<ArrowRight size={17}/></button>}
