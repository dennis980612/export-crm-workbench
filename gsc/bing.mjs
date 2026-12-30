import {protect,unseal} from '../core/vault.mjs';
import {properties,liveSites} from './sites.mjs';
import {bingDefaults,bingSettings,verifiedSites,normalize,mergeReport,alertsFor} from './bing-data.mjs';
import {indexStatus,indexConfigure} from './indexnow.mjs';

const purpose='bing-webmaster/v1',hour=3600000,day=24*hour;
const stamp=value=>value?new Date(Date.parse(value)+8*hour).toISOString().slice(0,19).replace('T',' '):'';
const methods={daily:'GetRankAndTrafficStats',crawl:'GetCrawlStats',pages:'GetPageStats',queries:'GetQueryStats'};
const labels={daily:'搜索表现',crawl:'抓取',pages:'页面',queries:'搜索词'};
const rules=row=>bingSettings({...bingDefaults,...JSON.parse(row.config)});
const safe=(message,status=400)=>Object.assign(Error(message),{publicStatus:status});
const valid=site=>properties.includes(site);
const blank=()=>({connected:false,daily:[],sync:{},sites:[]});
const access="EXISTS(SELECT 1 FROM bing_access WHERE id=1)";

// Only Microsoft sees the API key. Never follow a redirect or relay a provider URL/error.
async function read(key,method,siteUrl){
  const params=new URLSearchParams({apikey:key});
  if(siteUrl)params.set('siteUrl',siteUrl);
  const response=await fetch('https://ssl.bing.com/webmaster/api.svc/json/'+method+'?'+params,{
    method:'GET',cache:'no-store',redirect:'manual',headers:{Accept:'application/json'},signal:AbortSignal.timeout(15000)
  });
  if(response.status===401||response.status===403)throw safe('Bing 拒绝访问，请检查 API Key 和站点验证。');
  if(response.status===429)throw safe('Bing 暂时限流，请稍后再试。');
  if(!response.ok||Number(response.headers.get('content-length'))>8*1024*1024)throw Error('Bing response unavailable');
  const value=await response.json();
  if(!Array.isArray(value?.d))throw Error('Invalid Bing report');
  return value.d;
}

async function connect(env,input){
  if(!liveSites.length)throw safe('请先配置站点域名。');
  const key=typeof input==='string'?input.trim():'';
  if(!/^[A-Za-z0-9_.~-]{16,256}$/.test(key))throw safe('请填写 Bing 站长工具生成的完整 API Key。');
  let urls;
  try{urls=verifiedSites(await read(key,'GetUserSites'));}
  catch(e){if(e.publicStatus)throw e;throw safe('未能验证 Bing API Key，请检查授权或稍后再试。未替换原配置。',502);}
  const count=Object.keys(urls).length;
  if(!count)throw safe('该账户没有与三站匹配的已验证根站点，请先到 Bing 站长工具核对。');
  const sealed=await protect(env,purpose,key);
  const db=env.DB;
  // Replacing credentials invalidates every old lease before a new sync can run.
  await db.batch([
    db.prepare("INSERT INTO bing_access(id,sealed) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET sealed=excluded.sealed").bind(sealed),
    ...properties.map(site=>db.prepare("UPDATE bing_watch SET url=?,issue='',lease='',held_until=0,next_at=0 WHERE site=?").bind(urls[site]||'',site))
  ]);
  return {message:'已验证并加密保存。已匹配 '+count+'/'+liveSites.length+' 个站点，正按站点排队同步。'+(count<liveSites.length?'未验证的站点仅保留已有记录。':'')};
}
async function disconnect(env){
  await env.DB.batch([env.DB.prepare('DELETE FROM bing_access WHERE id=1'),
    env.DB.prepare("UPDATE bing_watch SET lease='',held_until=0,next_at=0,issue=''")]);
  return {message:'已移除工作台中的 Bing 授权，保留历史统计和预警设置。'};
}
function state(row,connected){
  if(!connected||!liveSites.includes(row.site))return {busy:false,issue:''};
  if(!row.url)return {busy:false,issue:'尚未匹配已验证的 Bing 站点。'};
  const now=Date.now();
  const busy=row.held_until>now||row.next_at===0;
  const stale=row.updated&&Date.parse(row.updated)<now-36*hour;
  return {busy,issue:row.issue||(stale?'超过 36 小时未更新，请核对 Bing 同步。':'')};
}
async function home(env){
  const db=env.DB;
  const [watch,series]=await db.batch([
    db.prepare("SELECT site,url,updated,attempted,issue,held_until,next_at,windows,json_extract(crawl,'$[0].inIndex') AS inIndex,"+
      "json_extract(crawl,'$[0].date') AS crawlDate,"+access+" AS connected FROM bing_watch ORDER BY site"),
    db.prepare("SELECT site,date,clicks,impressions,'Bing' AS source FROM bing_daily ORDER BY date,site")
  ]);
  const result=blank();
  result.daily=series.results;
  result.connected=!!watch.results[0]?.connected;
  for(const row of watch.results){
    const {busy,issue}=state(row,result.connected);
    const {url,inIndex,crawlDate,site,updated}=row;
    if(!result.connected&&!updated)continue;
    result.sync[site]={url,inIndex,crawlDate,busy,issue,error:issue,last_success:stamp(updated),last_attempt:stamp(row.attempted)};
    if(!result.connected||!url)continue;
    const counts={},windows=JSON.parse(row.windows);
    for(const n of [7,28]){
      const group=counts[n]={drop:0,rank:0,rise:0,zero:0};
      for(const e of windows[n]?.events||[])if(Object.hasOwn(group,e.kind))group[e.kind]++;
    }
    if(issue||[7,28].some(n=>windows[n]?.events?.length))result.sites.push({site,updated,issue,counts});
  }
  return result;
}
async function report(env,site){
  const [[w,dates,urls],indexNow]=await Promise.all([
    env.DB.batch([env.DB.prepare("SELECT *,"+access+" AS connected FROM bing_watch WHERE site=?").bind(site),
      env.DB.prepare("SELECT date,clicks,impressions FROM bing_daily WHERE site=? ORDER BY date DESC").bind(site),
      env.DB.prepare("SELECT site,url FROM bing_watch WHERE url<>''")]),
    indexStatus(env,site)
  ]);
  const row=w.results[0],connected=!!row.connected;
  const latest=field=>{
    const all=JSON.parse(row[field]);
    return all.filter(r=>r.date===all[0].date);
  };
  return {site,connected,url:row.url,updated:row.updated,...state(row,connected),
    verified:connected?Object.fromEntries(urls.results.map(x=>[x.site,x.url])):{},
    settings:rules(row),windows:JSON.parse(row.windows),daily:dates.results,crawl:JSON.parse(row.crawl),
    pages:latest('pages'),queries:latest('queries'),indexNow};
}
async function enqueue(db,site){
  const result=await db.prepare("UPDATE bing_watch SET next_at=0 WHERE (?1='' OR site=?1) AND url<>'' AND held_until<=?2 AND "+access).bind(site||'',Date.now()).run();
  if(!result.meta.changes)throw safe('没有可排队的站点，请检查授权和当前同步状态。',409);
  return {message:'已安排 Bing 同步，云端按站点依次执行。',queued:true};
}

const daysQuery='SELECT date,impressions,clicks FROM bing_daily WHERE site=? ORDER BY date DESC LIMIT 120';
const googleQuery="SELECT date,impressions,clicks FROM desk_daily WHERE site=? AND source='GSC' ORDER BY date DESC LIMIT 120";
async function changeSettings(db,site,settings){
  let config;
  try{config=bingSettings(settings);}catch{throw safe('请核对 Bing 的预警阈值。');}
  const [rows,daily,google]=await db.batch([db.prepare('SELECT * FROM bing_watch WHERE site=?').bind(site),
    db.prepare(daysQuery).bind(site),db.prepare(googleQuery).bind(site)]);
  const row=rows.results[0];
  const windows=alertsFor({daily:daily.results,google:google.results,crawl:JSON.parse(row.crawl),
    queries:JSON.parse(row.queries),pages:JSON.parse(row.pages)},config);
  const r=await db.prepare("UPDATE bing_watch SET config=?,windows=? WHERE site=? AND lease='' AND updated=? AND config=?")
    .bind(JSON.stringify(config),JSON.stringify(windows),site,row.updated,row.config).run();
  if(!r.meta.changes)throw safe('同步或设置已变化，请重新加载后再保存。',409);
  return {message:'已按本站的 Bing 数据重新计算预警。'};
}

// One due property per tick. A failed report never erases a previously verified series.
export async function dailyBing(env){
  if(!env.ARCHIVE_MASTER_V1)return;
  const db=env.DB,now=Date.now(),lease=crypto.randomUUID();
  const row=await db.prepare("UPDATE bing_watch SET lease=?1,held_until=?2,attempted=?3 WHERE site=("+
    "SELECT site FROM bing_watch WHERE url<>'' AND next_at<=?4 AND held_until<=?4 AND "+access+" ORDER BY next_at,site LIMIT 1) RETURNING *")
    .bind(lease,now+150000,new Date(now).toISOString(),now).first();
  if(!row)return;
  const site=row.site,today=new Date(now).toISOString().slice(0,10);
  try{
    const [{results:secrets},history,google]=await db.batch([db.prepare('SELECT sealed FROM bing_access WHERE id=1'),
      db.prepare(daysQuery).bind(site),db.prepare(googleQuery).bind(site)]);
    if(!secrets.length)return;
    if(!verifiedSites([{Url:row.url,IsVerified:true}])[site])throw safe('Bing 站点绑定无效，请重新验证。');
    const key=await unseal(env,purpose,secrets[0].sealed);
    const data={google:google.results},problems=[];
    const outcomes=await Promise.allSettled(Object.entries(methods).map(async([type,method])=>{
      const rows=normalize(site,type,await read(key,method,row.url),today);
      if(!rows.length&&['daily','crawl'].includes(type))throw Error('Empty report');
      return rows;
    }));
    const statements=[];
    for(const [i,name] of Object.keys(methods).entries()){
      const r=outcomes[i],rows=r.status==='fulfilled'?r.value:[];
      if(r.status==='rejected')problems.push(labels[name]);
      if(name!=='daily'){
        data[name]=mergeReport(name,rows,JSON.parse(row[name]));
        continue;
      }
      const old=new Map(history.results.map(x=>[x.date,x]));
      for(const r of rows)old.set(r.date,r);
      data.daily=Array.from(old.values()).sort((a,b)=>b.date.localeCompare(a.date));
      if(rows.length)statements.push(db.prepare("INSERT INTO bing_daily(site,date,impressions,clicks) "+
        "SELECT ?1,json_extract(value,'$.date'),json_extract(value,'$.impressions'),json_extract(value,'$.clicks') "+
        "FROM json_each(?2) WHERE EXISTS(SELECT 1 FROM bing_watch WHERE site=?1 AND lease=?3) "+
        "ON CONFLICT(site,date) DO UPDATE SET impressions=excluded.impressions,clicks=excluded.clicks "+
        "WHERE impressions<>excluded.impressions OR clicks<>excluded.clicks").bind(site,JSON.stringify(rows),lease));
    }
    if(problems.length===4)throw safe(outcomes.find(r=>r.reason?.publicStatus)?.reason.message||'Bing 数据暂不可用，请检查授权。');
    const windows=alertsFor(data,rules(row));
    const issue=problems.length?problems.join('、')+'未更新，保留已有数据，稍后自动重试。':'';
    const next=issue?now+2*hour:Math.floor((now-2*hour)/day)*day+day+2*hour;
    statements.push(db.prepare("UPDATE bing_watch SET updated=?,issue=?,crawl=?,pages=?,queries=?,windows=?,next_at=?,lease='',held_until=0 WHERE site=? AND lease=?")
      .bind(new Date(now).toISOString(),issue,...['crawl','pages','queries'].map(k=>JSON.stringify(data[k])),JSON.stringify(windows),next,site,lease));
    await db.batch(statements);
  }catch(e){
    await db.prepare("UPDATE bing_watch SET issue=?,lease='',held_until=0,next_at=? WHERE site=? AND lease=?")
      .bind(e.publicStatus?e.message:'同步中断，请稍后重试或重新验证 Bing 授权。',now+2*hour,site,lease).run();
  }
}

export async function bing(req,url,env,safeHeaders,bounded){
  const path=url.pathname;
  if(!['/api/bing','/api/bing/home'].includes(path))return null;
  const json=(data,status=200)=>Response.json(data,{status,headers:{...safeHeaders,'Cache-Control':'private, no-store'}});
  try{
    if(req.method==='GET'){
      if(path.endsWith('/home')&&!url.search)return json(await home(env));
      const params=url.searchParams;
      if(!path.endsWith('/home')&&[...params.keys()].length===1&&valid(params.get('site')))return json(await report(env,params.get('site')));
      throw safe('请选择一个站点。');
    }
    if(req.method!=='POST'||path!=='/api/bing')return json({error:'不支持的操作。'},405);
    if(url.search||req.headers.get('origin')!==url.origin||req.headers.get('x-exportcrm')!=='1'||req.headers.get('content-type')?.split(';')[0]!=='application/json')
      return json({error:'请从工作台操作。'},403);
    let input;
    try{input=JSON.parse(new TextDecoder().decode(await bounded(req,4096)));}catch{throw safe('请求格式错误。');}
    const {site,op}=input||{};
    if(op==='connect')return json(await connect(env,input.key));
    if(op==='disconnect')return json(await disconnect(env));
    if(op==='refresh'&&(site===undefined||valid(site)))return json(await enqueue(env.DB,site));
    if(valid(site)&&op==='settings')return json(await changeSettings(env.DB,site,input.settings));
    if(valid(site)&&['indexPrepare','indexEnable','indexDisable','indexRetry'].includes(op))
      return json(await indexConfigure(env,site,op));
    throw safe('请核对当前品牌和操作。');
  }catch(e){
    if(e.publicStatus)return json({error:e.message},e.publicStatus);
    if(path.endsWith('/home')&&/no such table: (?:main\.)?bing_/.test(e.message))return json(blank());
    return json({error:'Bing 数据暂时不可用，请稍后刷新。'},503);
  }
}
