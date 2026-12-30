import prospects from './prospects.html';
import campaignsPage from './campaigns.html';
import style from './app.css';
import listCSS from './prospects.css';
import listJS from './prospects.js';
import mailCSS from './campaigns.css';
import mailJS from './campaigns.js';
import {book} from './book.mjs';
import {templates,campaigns} from './plans.mjs';
import {check} from './common.mjs';
export {runCampaigns} from './delivery.mjs';

const assets=new Map([
  ['/prospects',[prospects,'text/html']],['/campaigns',[campaignsPage,'text/html']],
  ['/development-assets/app.css',[style,'text/css']],['/development-assets/prospects.css',[listCSS,'text/css']],
  ['/development-assets/campaigns.css',[mailCSS,'text/css']],['/development-assets/prospects.js',[listJS,'text/javascript']],
  ['/development-assets/campaigns.js',[mailJS,'text/javascript']]
]);
export async function development(req,url,env,safe,bounded,ctx){
  const path=url.pathname,asset=assets.get(path);
  const match=path.match(/^\/api\/(prospects|campaigns|mail-templates)(?:\/([a-z-]+))?$/);
  if(!asset&&!match)return null;
  const json=(body,status=200)=>Response.json(body,{status,headers:{...safe,'Cache-Control':'no-store'}});
  try{
    const site=url.searchParams.get('site');
    if(site!=null)check(url.searchParams.getAll('site').length===1&&['orbit','meadow'].includes(site),'请核对品牌。');
    if(asset){
      check(['GET','HEAD'].includes(req.method),'操作不支持。',405);
      return new Response(req.method==='HEAD'?null:asset[0],{headers:{...safe,'Content-Type':asset[1]+'; charset=utf-8'}});
    }
    const [,resource,op='list']=match;
    let input;
    if(req.method==='GET'){
      check(op==='list'&&site&&url.searchParams.size===1,'请核对品牌或操作。');
      input={site};
    }else{
      check(req.method==='POST'&&op!=='list','操作不支持。',405);
      check(!url.search&&req.headers.get('Origin')===url.origin&&req.headers.get('X-ExportCRM')==='1'&&
        req.headers.get('Content-Type')?.split(';')[0]==='application/json','请从已登录的工作台提交。',403);
      try{input=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(await bounded(req,resource==='prospects'?5*1024*1024:2*1024*1024)));}
      catch{check(false,'文件过大或提交格式不正确。');}
      check(['orbit','meadow'].includes(input?.site),'请核对品牌。');
    }
    if(resource==='prospects')return json(await book(env,op,input));
    if(resource==='campaigns')return json(await campaigns(env,op,input));
    return json(await templates(env.DB,op,input));
  }catch(e){
    if(e?.publicStatus)return json({error:e.message},e.publicStatus);
    return json({error:'云端客户开发暂时不可用，请刷新核对最新状态后重试。'},503);
  }
}
