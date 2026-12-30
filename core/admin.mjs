import {sites,escapeHTML} from './common.mjs';
import layout from '../editor/index.html';
import Css from '../editor/style.css';
import Js from '../editor/app.js';
import { contentAPI } from './content.mjs';
import { queueIndexNow } from '../gsc/indexnow.mjs';
const Html=layout.replace(/<option value="([a-z]+)">/g,(tag,id)=>Object.hasOwn(sites,id)?
  '<option value="'+id+'" data-host="'+escapeHTML(sites[id].host)+'">':tag);
const assets={'/content':[Html,'text/html'],'/content/app.js':[Js,'text/javascript'],'/content/style.css':[Css,'text/css']};
export async function editor(req,url,env,safe,bounded){
  const headers={...safe,'Content-Security-Policy':"default-src 'self'; script-src 'self'; connect-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' https: data:; font-src 'self' https:; frame-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'"};
  const path=url.pathname==='/content/'?'/content':url.pathname;
  const fail=(status,error)=>Response.json({error},{status,headers});
  if(Object.hasOwn(assets,path)){
    const [payload,mime]=assets[path];
    if(!['GET','HEAD'].includes(req.method))return fail(405,'请核对操作。');
    return new Response(req.method==='HEAD'?null:payload,{headers:{...headers,'Content-Type':mime+'; charset=utf-8'}});
  }
  let body;
  if(req.method==='POST'){
    if(req.headers.get('origin')!==url.origin||req.headers.get('x-exportcrm')!=='1'||!req.headers.get('content-type')?.startsWith('application/json'))return fail(403,'请从工作台中发起操作。');
    try{body=JSON.parse(new TextDecoder().decode(await bounded(req,700000)))}catch{return fail(400,'请核对内容或图片大小。')}
  }else if(req.method!=='GET')return fail(405,'操作不支持。');
  try{
    const result=await contentAPI(req,env,body);
    if(path==='/api/content/confirm'&&req.method==='POST'){
      try{await queueIndexNow(env,result.item);}
      catch{result.message+=' IndexNow 通知未能排队，请核对通知配置。';}
    }
    return Response.json(result,{headers});
  }catch(e){
    if(e.publicStatus)return fail(e.publicStatus,e.message);
    return fail(503,'操作暂时未能确认，刷新列表核对状态后再试。');
  }
}
