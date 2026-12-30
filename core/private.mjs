import {alerts} from "../gsc/route.mjs";
import {bing,dailyBing} from "../gsc/bing.mjs";
import {tickIndexNow} from "../gsc/indexnow.mjs";
import {dailyGSC} from "../gsc/watch.mjs";
import {menuAsset,menuPage} from "../navigation/route.mjs";
import {register,threadOwner,dealMessages} from "../register/route.mjs";
import {processQueue,enqueueDue,startScan} from "../register/scan.mjs";
import {startOCR,processOCR} from "../register/ocr.mjs";
import {assistant} from "../assistant/route.mjs";
import {mailAssistant} from "../cloudmail/assistant.mjs";
import {modelRoute} from "../models/route.mjs";
import {refreshModels} from "../models/meter.mjs";
import {cloudMail,tick} from "../cloudmail/route.mjs";
import {correspondence,tickMail} from "../cloudmail/correspondence.mjs";
import {helpAsset} from "./help.mjs";
import {crmRoute} from "../crm/route.mjs";
import {operations} from "../operations/route.mjs";
import {dispatchScans,processScan} from "../operations/evidence.mjs";
import {backups} from "./backups.mjs";
import {editor} from "./admin.mjs";

import {business} from '../business/route.mjs';
import {development,runCampaigns} from '../development/route.mjs';
import {dashboard} from '../dashboard/route.mjs';
import {archiveTick} from './archives.mjs';
import {syncMailActivity} from '../crm/auto-mail.mjs';
import {dailyCheck,processCheck,syncAPI} from '../sync/watch.mjs';
import {storage,expireFiles} from '../storage/route.mjs';
import {reader} from '../reader/route.mjs';
import licenses from './licenses.txt';
import readerFiles from '../reader/manifest.json';
import {loadAppearance} from '../settings/store.mjs';
import {preferences} from '../settings/route.mjs';
import { createRemoteJWKSet, jwtVerify } from 'jose';

let issuer,keys;
function accessKeys(value){
 const url=new URL(value);
 if(url.protocol!=='https:'||url.origin!==value)throw Error('Issuer must be an HTTPS origin');
 if(value!==issuer){keys=createRemoteJWKSet(new URL('/cdn-cgi/access/certs',url));issuer=value;}
 return keys;
}
const SAFE={
 'Cache-Control':'private, no-store, max-age=0',
 'Content-Security-Policy':"default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
 'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff','X-Robots-Tag':'noindex,nofollow,noarchive',
 'Permissions-Policy':'camera=(), microphone=(), geolocation=()'
};
const bad=(status,message)=>Response.json({error:message},{status,headers:SAFE});
async function authorized(request,env) {
  const signed=request.headers.get('cf-access-jwt-assertion');
  if(!signed)return false;
  const {payload}=await jwtVerify(signed,accessKeys(env.ISSUER),{issuer:env.ISSUER,audience:env.OWNER_AUD,algorithms:['RS256'],requiredClaims:['exp','iat']});
  return typeof payload.email==='string' && payload.email.toLowerCase()===env.OWNER.toLowerCase();
}
async function bounded(req,limit){
 if(Number(req.headers.get('content-length')||0)>limit)throw RangeError();
 const reader=req.body?.getReader();
 if(!reader)return new Uint8Array();
 let size=0,parts=[];
 while(true){
   const {done,value}=await reader.read();
   if(done)break;
   size+=value.length;
   if(size>limit){await reader.cancel();throw RangeError()}
   parts.push(value);
 }
 if(parts.length===1)return parts[0];
 const all=new Uint8Array(size);
 let off=0;
 for(const p of parts){all.set(p,off);off+=p.length}
 return all;
}
const redirect=where=>new Response(null,{status:303,headers:{...SAFE,Location:where}});
const pages=new Set(['/','/crm','/operations','/seo','/followups','/pipeline','/outreach','/campaigns','/prospects','/mail']);
// Only carry page filters, never mail addresses, record ids or arbitrary redirect targets.
function destination(url){
 const p=url.searchParams,page=p.get('page');
 if(!pages.has(page))return '/';
 const out=new URLSearchParams();
 function copy(key,values){
   if(values.split(' ').includes(p.get(key)))out.set(key,p.get(key));
 }
 copy('site',page==='/'||page==='/seo'?'orbit meadow beacon':'orbit meadow');
 if(page==='/crm')copy('view','customers deals kanban due quotes register');
 if(page==='/operations')copy('view','overview sales customers orders finance');
 if(page==='/seo')copy('tool','queries pages metrics ideas serp speed ga4');
 if(page==='/outreach')copy('kind','editor prospect');
 if(page==='/campaigns')copy('view','pending attention sent skipped cancelled');
 if(page==='/followups'){
   copy('state','due waiting followed replied review all');
   copy('purpose','editor customer prospect sales');
   copy('time','late today week recent month older');
 }
 const upload=page==='/prospects'&&out.has('site')&&p.get('upload')==='1';
 return page+(out.size?'?'+out:'')+(upload?'#import':page==='/'&&p.get('tab')==='data'?'#data':'');
}
const readerSafe={...SAFE,'Content-Security-Policy':SAFE['Content-Security-Policy']+
  "; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self' data:"};
const crmSafe={...readerSafe,'Content-Security-Policy':readerSafe['Content-Security-Policy']+"; img-src 'self' blob:"};
async function readerAsset(req,path,env){
 const name=path.slice('/reader-assets/'.length);
 if(!Object.hasOwn(readerFiles,name)||!['HEAD','GET'].includes(req.method))return bad(404,'未找到组件。');
 const asset=await env.BACKUPS.get('reader/'+name);
 if(!asset||asset.customMetadata?.sha256!==readerFiles[name])return bad(503,'识别组件校验失败。');
 const type=name.endsWith('.js')||name.endsWith('.mjs')?'text/javascript':name.endsWith('.txt')?'text/plain':'application/octet-stream';
 return new Response(req.method==='HEAD'?null:asset.body,{headers:{...readerSafe,'Content-Type':type,'Cache-Control':'private, max-age=3600'}});
}
async function associated(site,env){
 const {results}=await env.DB.prepare("SELECT id,site,folder,peer,subject,date,deal_id FROM biz_letters WHERE site=? AND deal_id>0").bind(site).all();
 return results;
}
async function dispatch(req,url,env,ctx){
 const path=url.pathname;
 if(path==='/settings'||path==='/api/preferences'||path.startsWith('/settings-assets/'))return preferences(req,url,env,SAFE,bounded);
 if(path==='/licenses'&&['GET','HEAD'].includes(req.method))return new Response(req.method==='HEAD'?null:licenses,{headers:{...SAFE,'Content-Type':'text/plain; charset=utf-8'}});
 if(path==='/logout')return redirect('/cdn-cgi/access/logout');
 if(['/live/','/mirror/'].includes(path))return redirect(destination(url));
 if(path==='/api/mail/setup'||path==='/static/mail_setup.js')return bad(410,'请从云端邮箱管理授权。');
 if(path.startsWith('/reader-assets/'))return readerAsset(req,path,env);
 const asset=menuAsset(req,url,SAFE)||helpAsset(req,path,SAFE);
 if(asset)return asset;
 if(path==='/operations'||path.startsWith('/operations-assets/')||path==='/api/operations'||path==='/api/operations/evidence')return operations(req,url,env,SAFE,bounded);
 if(path==='/crm'||path.startsWith('/crm-assets/')||path==='/api/crm'||path.startsWith('/api/crm/'))
   return crmRoute(req,url,env,path==='/crm'?crmSafe:SAFE,bounded,associated,threadOwner,dealMessages);
 if(path==='/backups'||path.startsWith('/backups/')||path==='/api/backups'||path.startsWith('/api/backups/'))
   return backups(req,url,env,SAFE);
 if(path==='/content'||path.startsWith('/content/')||path==='/api/content'||path.startsWith('/api/content/'))
   return editor(req,url,env,SAFE,bounded);
 if(path.startsWith('/api/bing/')||path==='/api/bing')return await bing(req,url,env,SAFE,bounded)||bad(404,'未知的 Bing 操作。');
 for(const handler of [modelRoute,assistant,mailAssistant,syncAPI,storage,alerts,register,cloudMail,correspondence,development,business,reader,dashboard]){
   const result=await handler(req,url,env,path==='/cloud-mail'||path==='/mail-setup'?readerSafe:SAFE,bounded,ctx);
   if(result)return result;
 }
 return bad(404,'未找到该工作台功能。');
}
export default {
 async queue(batch,env){
   const mail=[];
   for(const message of batch.messages){
     if(message.body?.task==='order-evidence'){
       try{
         if(batch.queue===(env.MAIL_QUEUE||'community-mail-analysis'))await processScan(env,message.body.token);
         message.ack();
       }catch{message.retry({delaySeconds:20});}
       continue;
     }
     if(message.body?.task==='mail-ocr'){
       if(batch.queue===(env.MAIL_QUEUE||'community-mail-analysis'))await processOCR(env,message);
       else message.ack();
       continue;
     }
     if(message.body?.task!=='site-check'){mail.push(message);continue;}
     try{await processCheck(message.body,env,message.attempts);message.ack();}
     catch{message.retry({delaySeconds:15});}
   }
   if(mail.length)await processQueue({queue:batch.queue,messages:mail},env);
 },
 async scheduled(event,env,ctx){
   const minute=Math.floor(event.scheduledTime/60000);
   ctx.waitUntil(dailyCheck(env,event.scheduledTime));
   ctx.waitUntil(runCampaigns(env,ctx));
   ctx.waitUntil(tickMail(env,minute));
   ctx.waitUntil(dispatchScans(env));
   if(minute%5===2||minute%5===4)ctx.waitUntil(syncMailActivity(env,minute%5===2?'orbit':'meadow'));
   ctx.waitUntil(archiveTick(env));
   ctx.waitUntil(refreshModels(env).finally(()=>minute%5===0?startOCR(env):undefined));
   if(minute%60===27)ctx.waitUntil(expireFiles(env));
   ctx.waitUntil(dailyGSC(env));
   ctx.waitUntil(dailyBing(env));
   ctx.waitUntil(tickIndexNow(env));
   const mailbox=tick(env);
   ctx.waitUntil(minute%5===0?mailbox.finally(()=>enqueueDue(env)):mailbox.then(site=>site&&startScan(env,site)));
 },
 async fetch(req,env,ctx){
  try{
    const url=new URL(req.url);
    if(url.protocol!=='https:'||url.hostname!==env.HOST)return bad(403,'Denied');
    if(!await authorized(req,env))return bad(403,'Access required');
    if(url.searchParams.has('site')){
      const sites=url.searchParams.getAll('site');
      const page=['/mirror/','/live/'].includes(url.pathname)?url.searchParams.get('page'):url.pathname;
      const brand=['/assistant','/api/assistant','/api/mail-assistant','/api/register/extract','/register','/api/register','/crm','/operations','/api/operations','/mail','/mail-setup','/cloud-mail','/api/cloud-mail','/followups','/pipeline','/campaigns','/prospects','/outreach'].includes(page);
      if(sites.length!==1||!['orbit','meadow','beacon'].includes(sites[0])||(brand&&sites[0]==='beacon'))return bad(400,'请核对站点。');
    }
    const response=await dispatch(req,url,env,ctx);
    let quotaStop=false,appearance;
    if(req.method==='GET'&&response.headers.get('Content-Type')?.startsWith('text/html')){
      appearance=loadAppearance(env.DB);
      try{
        quotaStop=!!await env.MAIL_DB.prepare("SELECT 1 FROM ai_policy WHERE id=1 AND halt_day=unixepoch()/86400").first();
      }catch{/* A missing status message must not prevent offline CRM calculations. */}
    }
    return menuPage(req,url,response,quotaStop,await appearance);
  }catch(e){
    if(e instanceof RangeError)return bad(413,'数据过大。');
    if(e?.code?.startsWith('ERR_J'))return bad(403,'Access required');
    return bad(503,'云端服务暂时不可用，请刷新核对。');
  }
 }
};
