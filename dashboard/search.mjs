import {googleQuery} from '../gsc/route.mjs';
import brands from '../core/brands.json' with {type:'json'};
import {credentials,properties,gscSites} from '../gsc/watch.mjs';
import {liveSites} from '../gsc/sites.mjs';
import {setupGoogle,linkProperty} from '../gsc/setup.mjs';
import {protect,vault} from '../core/vault.mjs';

const locales={us:'en',gb:'en',de:'de',au:'en',ca:'en',jp:'ja',fr:'fr',in:'en'};
const tools=['queries','pages','metrics','ideas','ga4','serp','speed'];
const check=(v,message)=>{if(!v)throw Object.assign(Error(message),{gscSafe:true});};
function stamp(){return new Date(Date.now()+28800000).toISOString().slice(0,19).replace('T',' ');}
async function get(url,headers={}){
  const r=await fetch(url,{headers,redirect:'manual',signal:AbortSignal.timeout(90000)});
  check(r.ok,r.status===429?'查询额度或频率受限，请稍后再试。':'外部服务未成功返回，请检查授权或稍后再试。');
  const data=await r.json();
  check(data&&!data.error,'外部服务暂时不可用，请检查账户与配额。');
  return data;
}
async function balance(key){
  check(key,'请先配置 SerpApi。');
  const account=await get('https://serpapi.com/account.json?'+new URLSearchParams({api_key:key}));
  const remaining=Number(account.total_searches_left);
  check(Number.isSafeInteger(remaining)&&remaining>=0,'余额数据不可用。');
  return remaining;
}
async function external(env,input,seeds,probe){
  const {tool,site,market,device}=input;
  check(['desktop','mobile'].includes(device),'请选择设备。');
  const key=probe||await vault(env,tool);
  check(key,'尚未配置此服务。');
  let result;
  if(tool==='serp'){
    check(input.confirmed===true&&seeds.length===1&&Object.hasOwn(locales,market),'请确认查询一个搜索词及消耗额度。');
    check(await balance(key)>0,'SerpApi 剩余额度不足，未发起搜索。');
    const params=new URLSearchParams({api_key:key,engine:'google',q:seeds[0],gl:market,hl:locales[market],device});
    const raw=await get('https://serpapi.com/search.json?'+params);
    const rows=[];
    for(const r of (raw.organic_results||[]).slice(0,10)){
      let u;
      try{u=new URL(r.link);}catch{continue;}
      if(!['http:','https:'].includes(u.protocol)||u.username||u.password)continue;
      rows.push([r.position||'—',r.title||'—',u.hostname,u.origin+u.pathname]);
    }
    check(rows.length||raw.search_information?.total_results===0,'没有可显示的搜索结果。');
    result={title:'Google · '+seeds[0],columns:['位置','标题','域名','网址'],rows,
      note:market.toUpperCase()+' / '+locales[market]+' · '+device+' · 自然搜索前十，链接已去除参数。'};
  }else{
    const path=input.path||'/';
    check(typeof path==='string'&&path.length<=500&&/^\/(?!\/)/.test(path)&&!/[\\?#\s\x00-\x1f]/.test(path),'请填写本站路径。');
    const url='https://'+brands[site].host+path;
    const data=await get('https://www.googleapis.com/pagespeedonline/v5/runPagespeed?'+
      new URLSearchParams({strategy:device,url,category:'performance'}),{'X-Goog-Api-Key':key});
    const report=data.lighthouseResult,score=report?.categories?.performance?.score;
    check(!report?.runtimeError&&Number.isFinite(score)&&score>=0&&score<=1,'PageSpeed 未完成测量。');
    for(const href of [data.id,report.finalUrl,report.finalDisplayedUrl].filter(Boolean)){
      const host=new URL(href).hostname;
      check(host===brands[site].host||host==='www.'+brands[site].host,'测速跳转至其他域名，未更新记录。');
    }
    const rows=[['性能分',Math.round(score*100)]];
    for(const k of ['first-contentful-paint','largest-contentful-paint','cumulative-layout-shift','total-blocking-time','speed-index']){
      const a=report.audits?.[k];rows.push([a?.title||k,a?.displayValue||'—']);
    }
    result={title:'PageSpeed · '+device,columns:['指标','实验室测量值'],rows,note:url+' · 单次 Lighthouse 实验室结果'};
  }
  check(!JSON.stringify(result).includes(key),'返回中包含敏感信息，已停止保存。');
  return {...result,tool,site,created:stamp()};
}
async function put(env,purpose,value){
  const sealed=await protect(env,purpose,value);
  await env.DB.prepare('INSERT INTO desk_vault(purpose,sealed) VALUES(?,?) ON CONFLICT(purpose) DO UPDATE SET sealed=excluded.sealed').bind(purpose,sealed).run();
}
export async function search(env,op,data,read){
  const {site,tool}=data,db=env.DB;
  if(op==='serp-balance')return {message:'SerpApi 剩余额度 '+await balance(await vault(env,'serp'))+' 次。'};
  if(op==='serp-key'){
    check(data.confirmed===true&&typeof data.key==='string'&&/^[A-Za-z0-9_-]{24,180}$/.test(data.key),'请确认更换有效密钥。');
    await balance(data.key);
    await put(env,'serp',data.key);return {message:'已验证并加密保存 SerpApi 密钥。'};
  }
  check(properties.includes(site),'请选择正确站点。');
  if(!read&&op==='seo'&&data.action){
    check(data.confirmed===true,'请确认连接操作。');
    const {provider,action}=data;
    if(provider==='speed'||provider==='serp'){
      if(action==='disconnect'){
        await db.prepare('DELETE FROM desk_vault WHERE purpose=?').bind(provider).run();
        return {message:'已移除密钥，保留历史查询记录。'};
      }
      check(provider==='speed'&&action==='connect'&&liveSites.includes(site)&&
        typeof data.key==='string'&&/^[A-Za-z0-9_-]{16,180}$/.test(data.key),'请核对本站域名与 PageSpeed 密钥。');
      await external(env,{site,tool:'speed',device:'mobile'},[],data.key);
      await put(env,'speed',data.key);
      return {message:'已验证本站首页并加密保存 PageSpeed 密钥。'};
    }
    if(action==='unlink'&&provider==='ga4')return linkProperty(env,site,null,true);
    return setupGoogle(env,data);
  }
  if(op==='ga-property')return linkProperty(env,site,data.property);
  if(read){
    const {results}=await db.prepare('SELECT tool,payload,error FROM desk_reports WHERE site=?').bind(site).all();
    const {results:providers}=await db.prepare("SELECT provider AS name FROM google_reporting UNION SELECT purpose FROM desk_vault UNION SELECT 'gsc' FROM gsc_access").all();
    const available=new Set(providers.map(r=>r.name)),reports={},status={};
    const property=available.has('ga4')&&!!(await credentials(env,'ga4')).properties[site];
    for(const t of tools){
      const name=['queries','pages'].includes(t)?'gsc':['metrics','ideas'].includes(t)?'ads':t;
      const enabled=name==='gsc'?gscSites.includes(site):liveSites.includes(site);
      status[t]={connected:available.has(name),enabled,ready:enabled&&available.has(name)&&(t!=='ga4'||property),last_success:'',error:''};
    }
    for(const row of results){
      if(!tools.includes(row.tool))continue;
      status[row.tool].error=row.error;
      if(!row.payload)continue;
      let record;
      try{record=JSON.parse(row.payload);}catch{status[row.tool].error='该历史报表不可用，请重新查询。';continue;}
      if(record?.site!==site||record?.tool!==row.tool||!Array.isArray(record.rows)||!Array.isArray(record.columns))continue;
      reports[row.tool]=record;status[row.tool].last_success=record.created;
    }
    return {site,reports,status};
  }
  check(tools.includes(tool),'请核对查询工具。');
  check(['queries','pages'].includes(tool)?gscSites.includes(site):liveSites.includes(site),'本站尚未配置有效域名或对应搜索资源。');
  const seeds=typeof data.keyword==='string'?data.keyword.split(/\r?\n/).map(s=>s.trim()).filter(Boolean):[];
  check(seeds.length<=10&&seeds.every(s=>s.length<=150&&!/[\x00-\x1f]/.test(s)),'请核对关键词。');
  let report;
  if(['serp','speed'].includes(tool))report=await external(env,data,seeds);
  else report=await googleQuery(env,{...data,seeds});
  report.created=stamp();
  await db.prepare("INSERT INTO desk_reports(site,tool,payload) VALUES(?,?,?) ON CONFLICT(site,tool) DO UPDATE SET payload=excluded.payload,error=''")
    .bind(site,tool,JSON.stringify(report)).run();
  return report;
}
