export const asset=name=>new URL('/reader-assets/'+name,location.origin).href;
let script;
async function loadOCR(){
 if(!window.Tesseract){
  if(!script)script=new Promise((resolve,reject)=>{
   const tag=document.createElement('script');
   tag.src=asset('tesseract.min.js');tag.onload=resolve;tag.onerror=reject;
   document.head.append(tag);
  });
  try{await script;}catch{script=null;throw Error('OCR 组件暂不可用，请刷新登录或粘贴原文。');}
 }
}
export async function ocr(image,notify,signal){
 notify('正在加载本工作台的中英文 OCR 模型…');
 await loadOCR();
 let worker,timer,cancel,stopped=false;
 try{
  if(signal?.aborted)throw Error('已关闭');
  const timeout=new Promise((_,reject)=>{
   cancel=()=>reject(Error('已关闭'));
   signal?.addEventListener('abort',cancel,{once:true});
   timer=setTimeout(()=>reject(Error('识别超时。')),90000);
  });
  const recognize=async()=>{
   worker=await window.Tesseract.createWorker('eng+chi_sim',1,{
    workerPath:asset('worker.min.js'),workerBlobURL:false,corePath:asset('tesseract-core-lstm.wasm.js'),
    langPath:asset('').slice(0,-1),cacheMethod:'none',gzip:true,
    logger:e=>{if(e.status==='recognizing text')notify('正在识别图片文字 · '+Math.round(e.progress*100)+'%');}
   });
   if(stopped||signal?.aborted){await worker.terminate();return '';}
   const {data}=await worker.recognize(image);
   return data.text;
  };
  return await Promise.race([recognize(),timeout]);
 }catch{throw Error('图片文字识别未完成。请核对登录、缩小图片，或直接粘贴报价明细。');}
 finally{stopped=true;clearTimeout(timer);if(cancel)signal?.removeEventListener('abort',cancel);if(worker)await worker.terminate();}
}
export function canvas(width,height){
 const c=document.createElement('canvas');
 const ratio=Math.min(1,3600/Math.max(width,height),Math.sqrt(8000000/(width*height)));
 c.width=Math.max(1,Math.floor(width*ratio));c.height=Math.max(1,Math.floor(height*ratio));
 return c;
}
export function linesOf(items){
 // Keep columns and their top-to-bottom order even if the PDF draws each cell separately.
 const rows=[];
 const parts=items.filter(r=>r.str?.trim()).map(r=>({x:r.transform[4],y:r.transform[5],width:r.width,text:r.str.trim()}));
 for(const part of parts.sort((a,b)=>b.y-a.y||a.x-b.x)){
  if(!rows.length||Math.abs(part.y-rows.at(-1)[0].y)>2.5)rows.push([]);
  rows.at(-1).push(part);
 }
 return rows.map(row=>row.sort((a,b)=>a.x-b.x).map((p,i)=>{
  const gap=i?p.x-row[i-1].x-row[i-1].width:0;
  return (gap>7?'\t':gap>0.5?' ':'')+p.text;
 }).join('')).join('\n');
}
