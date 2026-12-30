import {defaults,settings} from './rules.mjs';
import {collect} from './collect.mjs';
import {decode64,encode64} from '../core/vault.mjs';

import {properties,gscSites,queryURL} from './sites.mjs';
export {properties,gscSites};
const scopes={gsc:'webmasters.readonly',ads:'adwords',ga4:'analytics.readonly'};
const hour=3600000;
const safe=message=>Object.assign(new Error(message),{gscSafe:true});
const fields='site,config,windows,updated,issue,lease,held_until';
const rules=row=>settings({...defaults,...JSON.parse(row.config)});
const aad=provider=>new TextEncoder().encode('ExportCRM.'+provider.toUpperCase()+'.v1');
async function keyFor(env,usage){
  const raw=decode64(env.GSC_MASTER_V1);
  if(raw.length!==32)throw safe('请在 Worker 设置 GSC_MASTER_V1。');
  return crypto.subtle.importKey('raw',raw,'AES-GCM',false,[usage]);
}
export async function sealGoogle(env,provider,access){
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const body=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:aad(provider)},
    await keyFor(env,'encrypt'),new TextEncoder().encode(JSON.stringify(access)));
  return encode64(new Uint8Array([...iv,...new Uint8Array(body)]));
}

export async function credentials(env,provider='gsc'){
  if(!Object.hasOwn(scopes,provider))throw safe('未知的数据源。');
  const saved=provider==='gsc'?await env.DB.prepare('SELECT sealed FROM gsc_access WHERE id=1').first():
    await env.DB.prepare('SELECT sealed FROM google_reporting WHERE provider=?').bind(provider).first();
  if(!saved||!env.GSC_MASTER_V1)throw safe('当前 Google 数据源尚未授权。');
  const key=await keyFor(env,'decrypt');
  const data=decode64(saved.sealed);
  const clear=await crypto.subtle.decrypt({name:'AES-GCM',iv:data.subarray(0,12),
    additionalData:aad(provider)},key,data.subarray(12));
  return JSON.parse(new TextDecoder().decode(clear));
}
async function google(url,options){
  const res=await fetch(url,{...options,method:'POST',redirect:'manual',signal:AbortSignal.timeout(16000)});
  if(res.status>=300&&res.status<400)throw safe('Google 服务返回异常跳转，已停止。');
  if(res.status===429)throw safe('Google 暂时限流，稍后会重试。');
  if(res.status===401||res.status===403)throw safe('Google 拒绝访问，请核对授权范围及账户权限。');
  const body=await res.json();
  if(body?.error==='invalid_grant')throw safe('Google 授权已失效，需要重新授权。');
  if(!res.ok||!body||body.error)throw safe('Google 服务返回异常，稍后会重试。');
  return body;
}
export async function tokenFor({client_id,client_secret,refresh_token},provider='gsc'){
  const r=await google('https://oauth2.googleapis.com/token',{body:new URLSearchParams({
    grant_type:'refresh_token',client_id,client_secret,refresh_token
  })});
  if(!Object.hasOwn(scopes,provider)||r.scope!=='https://www.googleapis.com/auth/'+scopes[provider]||typeof r.access_token!=='string'||!r.access_token)
    throw safe('Google 授权范围不匹配，请核对该数据源的授权。');
  return r.access_token;
}
export function queryFor(token){
  return (site,payload)=>{
    if(!properties.includes(site))throw safe('不支持此站点。');
    return google(queryURL(site),{
      headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(payload)
    });
  };
}
function issue(row){
  if(row.lease&&row.held_until<=Date.now())return '上次同步中断，请重新检查。';
  if(row.issue)return row.issue;
  if(row.updated&&Date.parse(row.updated)<Date.now()-36*hour)return '超过 36 小时未更新，请检查同步。';
  return '';
}
export async function report(env,site){
  const row=await env.DB.prepare('SELECT '+fields+',EXISTS(SELECT 1 FROM gsc_access) AS connected FROM gsc_watch WHERE site=?').bind(site).first();
  return {site,mode:gscSites.includes(site)&&row.connected&&env.GSC_MASTER_V1?'cloud':'setup',settings:rules(row),
    windows:JSON.parse(row.windows),issue:issue(row),updated:row.updated};
}
export async function summary(env){
  const {results}=await env.DB.prepare('SELECT '+fields+' FROM gsc_watch WHERE EXISTS(SELECT 1 FROM gsc_access WHERE id=1) ORDER BY site').all();
  const sites=[];
  for(const row of results){
    if(!gscSites.includes(row.site))continue;
    const windows=JSON.parse(row.windows),counts={};
    let any=false;
    for(const period of [7,28]){
      const n=counts[period]={drop:0,rank:0,rise:0,zero:0};
      for(const event of windows[period]?.events||[]){
        if(Object.hasOwn(n,event.kind)){n[event.kind]++;any=true;}
      }
    }
    const warning=issue(row);
    if(any||warning)sites.push({site:row.site,updated:row.updated,issue:warning,counts});
  }
  return {sites};
}
function nextMorning(now){
  // Beijing 09:00, using UTC arithmetic independent of the Worker's locale.
  const day=24*hour;
  return Math.floor((now-hour)/day)*day+day+hour;
}
function dailyStatements(db,site,lease,dates,stamp){
  const rows=dates.map(r=>[r.keys[0],r.clicks,r.impressions]).sort((a,b)=>b[0].localeCompare(a[0]));
  const owned='EXISTS(SELECT 1 FROM gsc_watch WHERE site=? AND lease=?)';
  const statements=[db.prepare("INSERT INTO desk_daily(site,date,clicks,impressions,source) SELECT ?,json_extract(value,'$[0]'),json_extract(value,'$[1]'),json_extract(value,'$[2]'),'GSC' FROM json_each(?) WHERE "+owned+
    " ON CONFLICT(site,date) DO UPDATE SET clicks=excluded.clicks,impressions=excluded.impressions,source='GSC' WHERE source<>'GSC' OR clicks<>excluded.clicks OR impressions<>excluded.impressions")
    .bind(site,JSON.stringify(rows),site,lease)];
  let decline=null;
  if(rows.length>=14&&Date.parse(rows[0][0])-Date.parse(rows[13][0])===13*86400000){
    const sum=start=>rows.slice(start,start+7).reduce((a,r)=>a+r[2],0);
    const old=sum(7),latest=sum(0);
    decline=old>=500&&latest*10<=old*7?1:0;
    if(decline)statements.push(db.prepare("INSERT INTO desk_tasks(site,title,evidence,action,kind,event) SELECT ?,?,?,?,'alert',? WHERE "+
      owned+" AND NOT EXISTS(SELECT 1 FROM desk_sync WHERE site=? AND declining=1) AND NOT EXISTS(SELECT 1 FROM desk_tasks WHERE site=? AND kind='alert' AND event=?)")
      .bind(site,'核查截至 '+rows[0][0]+' 的一周曝光下降','全站曝光从 '+old+' 降至 '+latest+'。','检查 GSC 预警及页面变化。',rows[0][0],site,lease,site,site,rows[0][0]));
  }
  const local=new Date(Date.parse(stamp)+8*hour).toISOString().slice(0,19).replace('T',' ');
  statements.push(db.prepare("INSERT INTO desk_sync(site,last_success,last_attempt,declining) SELECT ?,?,?,coalesce(?,0) WHERE "+owned+
    " ON CONFLICT(site) DO UPDATE SET last_success=excluded.last_success,last_attempt=excluded.last_attempt,error='',declining=coalesce(?,declining)")
    .bind(site,local,local,decline,site,lease,decline));
  return statements;
}
export async function syncGSC(env,site,config=null,scheduled=false){
  if(!gscSites.includes(site)||!env.GSC_MASTER_V1)return false;
  const now=Date.now(),lease=crypto.randomUUID(),db=env.DB;
  const row=await db.prepare("UPDATE gsc_watch SET lease=?,held_until=?,config=coalesce(?,config) WHERE site=? AND held_until<=? "+
    "AND EXISTS(SELECT 1 FROM gsc_access) AND (?=0 OR next_at<=?) RETURNING config")
    .bind(lease,now+180000,config?JSON.stringify(config):null,site,now,scheduled?1:0,now).first();
  if(!row)return false;
  try{
    const query=queryFor(await tokenFor(await credentials(env)));
    let dates;
    const windows=await collect(site,rules(row),async (id,body)=>{
      const result=await query(id,body);
      if(body.dimensions[0]==='date')dates=result.rows;
      return result;
    });
    const updated=new Date().toISOString();
    const changes=env.ARCHIVE_MASTER_V1?dailyStatements(db,site,lease,dates,updated):[];
    changes.push(db.prepare("UPDATE gsc_watch SET windows=?,updated=?,issue='',lease='',held_until=0,next_at=? WHERE site=? AND lease=?")
      .bind(JSON.stringify(windows),updated,nextMorning(now),site,lease));
    await db.batch(changes);
  }catch(e){
    const message=e.gscSafe?e.message:'GSC 同步未完成，稍后会自动重试。';
    await db.prepare("UPDATE gsc_watch SET issue=?,lease='',held_until=0,next_at=? WHERE site=? AND lease=?")
      .bind(message,now+hour,site,lease).run();
  }
  return true;
}
export async function dailyGSC(env){
  if(!env.GSC_MASTER_V1||!gscSites.length)return;
  const now=Date.now();
  const row=await env.DB.prepare("SELECT site FROM gsc_watch WHERE site IN (SELECT value FROM json_each(?)) AND next_at<=? AND held_until<=? AND EXISTS(SELECT 1 FROM gsc_access) ORDER BY next_at,site LIMIT 1")
    .bind(JSON.stringify(gscSites),now,now).first();
  if(row)await syncGSC(env,row.site,null,true);
}
