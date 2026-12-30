import html from '../backups/index.html';
import css from '../backups/style.css';
import js from '../backups/app.js';

const assets=new Map([
 ['/backups',[html,'text/html']], ['/backups/style.css',[css,'text/css']],
 ['/backups/app.js',[js,'text/javascript']]
]);
const keyPattern=/^(?:daily\/\d{4}-\d{2}-\d{2}|monthly\/\d{4}-\d{2}|manual\/\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}Z)\.tdb$/;
import {archiveKey,archiveStatus,requestArchive,recovery} from './archives.mjs';
import restoreTool from '../backups/restore.html';
function visible(key){
 return keyPattern.test(key)||archiveKey.test(key)||key==='history/desktop-50.zip';
}
async function inventory(bucket){
 const items=[];
 let cursor,bytes=0;
 do{
   const result=await bucket.list({cursor,limit:1000,include:['customMetadata']});
   for(const o of result.objects){
     bytes+=o.size;
     if(visible(o.key))items.push({key:o.key,size:o.size,uploaded:o.uploaded.toISOString(),sha256:o.customMetadata?.sha256||''});
   }
   cursor=result.truncated?result.cursor:undefined;
 }while(cursor);
 return {items,bytes};
}
export async function backups(req,url,env,safe){
 const path=url.pathname==='/backups/'?'/backups':url.pathname;
 const json=(body,status=200)=>Response.json(body,{status,headers:safe});
 const get=req.method==='GET';
 if(assets.has(path)){
   if(!get&&req.method!=='HEAD')return json({error:'操作不支持。'},405);
   const [content,type]=assets.get(path);
   return new Response(get?content:null,{headers:{...safe,'Content-Type':type+'; charset=utf-8'}});
 }
 const download=(body,filename)=>new Response(body,{headers:{...safe,'Content-Type':'application/octet-stream',
   'Content-Disposition':'attachment; filename="'+filename+'"'}});
 if(path==='/api/backups/restore-tool'&&get)return download(restoreTool,'ExportCRMRestore.html');
 if(!env.BACKUPS)return json({error:'尚未配置私有 R2。'},503);
 if(path==='/api/backups'&&get){
   const [info,databases]=await Promise.all([inventory(env.BACKUPS),archiveStatus(env)]);
   return json({...info,databases,pending:databases.some(d=>d.pending)});
 }
 if(path==='/api/backups/download'&&get){
   const key=url.searchParams.get('key');
   if(!visible(key)||url.searchParams.getAll('key').length!==1)return json({error:'无效备份文件。'},400);
   const file=await env.BACKUPS.get(key);
   if(!file)return json({error:'请刷新备份列表。'},404);
   return download(file.body,'ExportCRM-'+key.replaceAll('/','-'));
 }
 if(req.method!=='POST'||url.search||req.headers.get('origin')!==url.origin||req.headers.get('x-exportcrm')!=='1'||
    !req.headers.get('content-type')?.startsWith('application/json'))return json({error:'请在私有工作台操作。'},403);
 if(path==='/api/backups/request'){
   await requestArchive(env);
   return json({ok:true});
 }
 if(path==='/api/backups/recovery'){
   if(req.headers.get('x-offline-export')!=='confirmed')return json({error:'请先确认离线保存。'},403);
   const key=await recovery(env);
   const result=new Uint8Array(key.length+8);
   result.set(new TextEncoder().encode('TDKEY01\n'));result.set(key,8);
   return download(result,'ExportCRM-recovery.tdkey');
 }
 return json({error:'无效备份操作。'},404);
}
