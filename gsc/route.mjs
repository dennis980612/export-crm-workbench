import html from './index.html';
import css from './style.css';
import js from './app.js';
import {properties,report,summary,syncGSC,credentials,tokenFor} from './watch.mjs';
import {googleReport} from './tools.mjs';
import {settings} from './rules.mjs';
import {liveSites,gscSites} from './sites.mjs';

const assets=new Map([
  ['/gsc-alerts',[html,'text/html']],['/gsc-assets/app.js',[js,'text/javascript']],
  ['/gsc-assets/style.css',[css,'text/css']]
]);
export async function googleQuery(env,data){
  const {site,tool}=data;
  const services={queries:'gsc',pages:'gsc',metrics:'ads',ideas:'ads',ga4:'ga4'};
  if(!properties.includes(site)||typeof tool!=='string'||!Object.hasOwn(services,tool))
    throw Object.assign(new Error('请核对站点和查询工具。'),{gscSafe:true});
  const provider=services[tool];
  if(!(provider==='gsc'?gscSites:liveSites).includes(site))
    throw Object.assign(new Error('本站尚未配置此数据源。'),{gscSafe:true});
  const access=await credentials(env,provider);
  if(provider==='ga4'&&!access.properties[site])throw Object.assign(new Error('本站尚未关联 GA4 属性。'),{gscSafe:true});
  return googleReport(data,access,await tokenFor(access,provider));
}
export async function alerts(req,url,env,safe,bounded){
  const path=url.pathname;
  const json=(body,status=200)=>Response.json(body,{status,headers:safe});
  const fail=(error,status=400)=>json({error},status);
  if(assets.has(path)){
    if(!['GET','HEAD'].includes(req.method))return fail('请核对操作。',405);
    const [content,mime]=assets.get(path);
    return new Response(req.method==='HEAD'?null:content,{headers:{...safe,'Content-Type':mime+'; charset=utf-8'}});
  }
  if(!['/api/gsc-alerts','/api/gsc-alerts/home'].includes(path))return null;
  try{
    if(req.method==='GET'){
      if(path.endsWith('/home'))return json(await summary(env));
      const site=url.searchParams.get('site');
      if(url.searchParams.getAll('site').length!==1||!properties.includes(site))return fail('请选择正确的站点。');
      return json(await report(env,site));
    }
    if(req.method!=='POST'||path.endsWith('/home'))return fail('无效操作。',405);
    if(url.search||req.headers.get('origin')!==url.origin||req.headers.get('x-exportcrm')!=='1'||
       !req.headers.get('content-type')?.startsWith('application/json'))return fail('请从工作台提交。',403);
    let data;
    try{data=JSON.parse(new TextDecoder().decode(await bounded(req,8192)));}catch{return fail('请求格式错误。');}
    if(!properties.includes(data?.site)||!['settings','refresh'].includes(data.op))return fail('请核对站点和操作。');
    let config=null;
    if(data.op==='settings'){
      try{config=settings(data.settings);}catch(e){return fail(e.message);}
    }
    if(!env.GSC_MASTER_V1||!await syncGSC(env,data.site,config))return fail('当前正在同步或未连接，请稍后重新加载。',409);
    return json(await report(env,data.site));
  }catch{return fail('预警数据暂时不可用，请稍后重新加载。',503);}
}
