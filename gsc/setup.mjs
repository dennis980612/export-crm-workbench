import brands from '../core/brands.json' with {type:'json'};
import {gscSites,liveSites} from './sites.mjs';
import {credentials,sealGoogle,tokenFor} from './watch.mjs';
import {googleReport} from './tools.mjs';

function check(ok,message){
  if(!ok)throw Object.assign(Error(message),{gscSafe:true});
}
function field(value){
  check(typeof value==='string'&&/^[!-~]{1,4096}$/.test(value),'请填写完整凭据，去掉空格和换行。');
  return value;
}
async function verifyGSC(token){
  const res=await fetch('https://www.googleapis.com/webmasters/v3/sites',{redirect:'manual',cache:'no-store',
    headers:{Authorization:'Bearer '+token},signal:AbortSignal.timeout(16000)});
  check(res.ok,'无法列出 GSC 资源，请确认已启用 Search Console API 和只读权限。');
  const allowed=new Set(((await res.json()).siteEntry||[])
    .filter(r=>['siteOwner','siteFullUser','siteRestrictedUser'].includes(r.permissionLevel)).map(r=>r.siteUrl));
  const missing=gscSites.filter(site=>!allowed.has(brands[site].gsc));
  check(!missing.length,'请先验证 GSC 资源或留空未启用的资源。未匹配 '+missing.map(s=>brands[s].name).join('、'));
}
async function verifyProperty(site,access,token){
  const result=await googleReport({site,tool:'ga4',days:90},access,token);
  check(result.rows.length,'该属性近 90 天没有当前站点的访问记录，请核对属性 ID 与域名。');
}
export async function setupGoogle(env,data){
  const {site,provider,action}=data,db=env.DB;
  check(['gsc','ads','ga4'].includes(provider)&&data.confirmed===true,'请确认要操作的数据源。');
  const release=db.prepare("UPDATE gsc_watch SET lease='',held_until=0,next_at=0,issue=''");
  if(action==='disconnect'){
    if(provider==='gsc')await db.batch([db.prepare('DELETE FROM gsc_access WHERE id=1'),release]);
    else await db.prepare('DELETE FROM google_reporting WHERE provider=?').bind(provider).run();
    return {message:'已移除本工作台的连接，保留历史报表。若需撤销授权，请登录 Google 账号操作。'};
  }
  check(action==='connect'&&env.GSC_MASTER_V1,'请先配置 Worker 的 GSC_MASTER_V1。');
  if(provider==='gsc')check(gscSites.length,'请先配置有效的域名与 GSC 资源。');
  else check(liveSites.includes(site),'请先配置本站域名。');
  const access={client_id:field(data.client_id),client_secret:field(data.client_secret),refresh_token:field(data.refresh_token)};
  if(provider==='ads'){
    access.customer_id=field(data.customer_id);
    if(data.login_customer_id)access.login_customer_id=field(data.login_customer_id);
  }
  if(provider==='ga4')access.properties={[site]:field(data.property)};
  const token=await tokenFor(access,provider);
  if(provider==='gsc')await verifyGSC(token);
  if(provider==='ads')await googleReport({site,tool:'metrics',seeds:['example']},access,token);
  if(provider==='ga4')await verifyProperty(site,access,token);
  const sealed=await sealGoogle(env,provider,access);
  if(provider==='gsc'){
    await db.batch([db.prepare("INSERT INTO gsc_access(id,sealed) VALUES(1,?) ON CONFLICT(id) DO UPDATE SET sealed=excluded.sealed").bind(sealed),release]);
    return {message:'已验证并加密保存。'+gscSites.length+' 个 GSC 资源将依次同步。'};
  }
  const save=db.prepare('INSERT INTO google_reporting(provider,sealed) VALUES(?,?) ON CONFLICT(provider) DO UPDATE SET sealed=excluded.sealed').bind(provider,sealed);
  if(provider==='ga4'){
    await db.batch([save,db.prepare("DELETE FROM desk_reports WHERE tool='ga4'")]);
    return {message:'已验证 GA4 并关联本站。其他站点可在流量渠道中分别关联。'};
  }
  await save.run();
  return {message:'已验证并加密保存 Google Ads 授权。'};
}

// One encrypted account, one distinct property per site. Never overwrite another tab's change.
export async function linkProperty(env,site,property,unlink=false){
  const db=env.DB;
  const before=await db.prepare("SELECT sealed FROM google_reporting WHERE provider='ga4'").first('sealed');
  const access=await credentials(env,'ga4');
  if(unlink)delete access.properties[site];
  else{
    check(liveSites.includes(site)&&typeof property==='string'&&/^[1-9]\d{0,14}$/.test(property),'请核对本站域名和 GA4 数字属性 ID。');
    if(access.properties[site]===property)return {message:'本站已关联该属性。'};
    check(!Object.values(access.properties).includes(property),'该属性已关联其他站点。');
    access.properties[site]=property;
    await verifyProperty(site,access,await tokenFor(access,'ga4'));
  }
  const sealed=await sealGoogle(env,'ga4',access);
  const [saved]=await db.batch([
    db.prepare("UPDATE google_reporting SET sealed=? WHERE provider='ga4' AND sealed=?").bind(sealed,before),
    db.prepare("DELETE FROM desk_reports WHERE site=? AND tool='ga4' AND EXISTS(SELECT 1 FROM google_reporting WHERE provider='ga4' AND sealed=?)").bind(site,sealed)
  ]);
  check(saved.meta.changes===1,'站点关联已变化，请刷新后重新核对。');
  return {message:unlink?'已解除本站与 GA4 属性的关联。':'已验证并关联本站 GA4 属性。'};
}
