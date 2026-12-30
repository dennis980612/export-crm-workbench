import home from './index.html';
import seo from './seo.html';
import homeJS from './app.js';
import alertsJS from '../gsc/home.js';
import alertsCSS from '../gsc/home.css';
import syncJS from '../sync/ui.js';
import syncCSS from '../sync/ui.css';
import homeCSS from '../navigation/overview.css';
import seoJS from './seo.js';
import theme from './theme.css';
import base from '../navigation/base.css';
import overview from './overview.css';
import seoCSS from './seo.css';
import brands from '../core/brands.json' with {type:'json'};
import {properties,dailyGSC,gscSites} from '../gsc/watch.mjs';
import {search} from './search.mjs';
import {businessOverview} from '../business/route.mjs';
import {requestArchive} from '../core/archives.mjs';
import {crmOverview} from '../crm/route.mjs';

const appJS=[homeJS,alertsJS,syncJS].join(';\n');
const appCSS=[homeCSS,alertsCSS,syncCSS,base,overview].join('\n');
const assets={'/':home,'/seo':seo,'/static/app.js':appJS,'/static/seo.js':seoJS,
  '/static/app.css':appCSS,'/static/seo.css':[base,overview,seoCSS,theme].join('\n')};
const names=Object.fromEntries(Object.entries(brands).map(([key,value])=>[key,value.name]));
const check=(ok,message='请核对所选站点及输入内容。',code=400)=>{
  if(!ok)throw Object.assign(new Error(message),{code,desk:true});
};
const validDate=d=>typeof d==='string'&&/^\d{4}-\d\d-\d\d$/.test(d)&&Number.isFinite(Date.parse(d))&&new Date(d).toISOString().startsWith(d);
const dateText=s=>s?new Date(Date.parse(s)+28800000).toISOString().slice(0,19).replace('T',' '):'';
async function state(db){
  const [series,stats,tasks,access,archives]=await db.batch([
    db.prepare('SELECT * FROM desk_daily ORDER BY date,site'),
    db.prepare('SELECT s.site,s.last_success,s.last_attempt,s.error,w.issue,w.held_until,w.next_at FROM desk_sync s JOIN gsc_watch w ON w.site=s.site'),
    db.prepare('SELECT * FROM desk_tasks ORDER BY id DESC'),
    db.prepare('SELECT 1 FROM gsc_access LIMIT 1'),
    db.prepare('SELECT max(finished) AS last FROM desk_archives')
  ]);
  const sync={};
  for(const r of stats.results){
    sync[r.site]={last_success:r.last_success,last_attempt:r.last_attempt,error:r.issue||r.error};
  }
  return {authorized:!!access.results.length,scheduled:true,busy:!!access.results.length&&stats.results.some(r=>gscSites.includes(r.site)&&(r.held_until>Date.now()||r.next_at===0)),
    tasks:tasks.results,sync,daily:series.results,last_backup:dateText(archives.results[0]?.last)};
}
async function sales(env,focus){
  check(!focus||properties.includes(focus));
  const sites=['orbit','meadow'].filter(site=>!focus||focus===site);
  if(!sites.length)return {};
  const [crm,counts,...overview]=await Promise.all([
    crmOverview(env.CRM),
    env.DB.batch(sites.map(site=>env.DB.prepare("SELECT (SELECT count(*) FROM dev_prospect_book WHERE site=?) AS n, "+
      "coalesce(sum(d.state='queued' AND c.state='active' AND c.approved=1),0) AS queued,coalesce(sum(d.state IN ('unknown','sending','failed')),0) AS attention "+
      "FROM dev_campaigns c JOIN dev_deliveries d ON d.campaign=c.id WHERE c.site=?").bind(site,site))),
    ...sites.map(site=>businessOverview(env,site))
  ]);
  return Object.fromEntries(sites.map((site,i)=>{
    const {n,queued,attention}=counts[i].results[0];
    return [site,{...overview[i],...crm[site],prospect_count:n,queue:{queued,attention}}];
  }));
}
async function task(db,data){
  const {id,revision,site,original_site,title,note,status,due}=data;
  check(properties.includes(site)&&Number.isSafeInteger(revision)&&typeof title==='string'&&title.trim()&&title.length<=120&&
    typeof note==='string'&&note.length<=2000&&['todo','doing','done'].includes(status)&&(due===''||validDate(due)));
  let result;
  if(id===undefined){
    check(revision===0);
    result=await db.prepare('INSERT INTO desk_tasks(site,title,note,status,due) VALUES(?,?,?,?,?) RETURNING id').bind(site,title.trim(),note,status,due).first();
  }else{
    check(Number.isSafeInteger(id)&&properties.includes(original_site));
    result=await db.prepare("UPDATE desk_tasks SET site=?,title=?,note=?,status=?,due=?,revision=revision+1 WHERE site=? AND id=? AND revision=? AND (site=? OR kind='manual') RETURNING id")
      .bind(site,title.trim(),note,status,due,original_site,id,revision,site).first();
  }
  check(result,'待办已变更，请刷新后核对。',409);
  return {id:result.id,message:'待办已保存到云端。'};
}
function cell(v){
  let s=String(v??'');
  if(typeof v==='string'&&/^\s*[=+@-]/.test(s))s="'"+s;
  return '"'+s.replaceAll('"','""')+'"';
}
function csv(rows,name,safe){
  return new Response('\ufeff'+rows.map(r=>r.map(cell).join(',')).join('\r\n')+'\r\n',{headers:{...safe,'Content-Type':'text/csv;charset=utf-8','Content-Disposition':'attachment; filename="'+name+'.csv"'}});
}
function summary(site,rows){
  const sum=k=>rows.reduce((n,r)=>n+r[k],0),i=sum('impressions'),c=sum('clicks');
  return [names[site]+' · 搜索复盘',rows.length?rows[0].date+' 至 '+rows.at(-1).date+'，共 '+rows.length+' 天有效记录。':'该时间范围内没有可用记录。',
    '曝光 '+i+'　点击 '+c+'　点击率 '+(i?(c*100/i).toFixed(2)+'%':'—'),
    '请核对同期 GSC 预警、搜索词和热门页面，区分排名变化与曝光需求变化。'].join('\n');
}
async function importDays(req,db,preview,bounded){
  const bytes=await bounded(req,2*1024*1024);
  const form=await new Response(bytes,{headers:{'Content-Type':req.headers.get('content-type')}}).formData();
  const file=form.get('file'),site=form.get('site');
  check(properties.includes(site)&&file&&typeof file.text==='function'&&form.getAll('site').length===1);
  const lines=(await file.text()).trim().split(/\r?\n/);
  const split=line=>line.split(',').map(s=>s.trim().replace(/^"([^"]*)"$/,'$1'));
  check(lines.length>=2&&lines.length<=10001&&split(lines.shift()).slice(0,4).join(',')==='站点,日期,曝光,点击','请使用导出的表头，每次最多 10,000 行。');
  const rows=[],days=new Set();
  for(const line of lines){
    const fields=split(line),[label,day,i,c]=fields;
    check([4,5].includes(fields.length)&&[site,brands[site].host,names[site].toLowerCase()].includes(label.toLowerCase())&&validDate(day)&&!days.has(day)&&
      /^\d{1,12}$/.test(i)&&/^\d{1,12}$/.test(c)&&+c<=+i,'存在跨站、日期重复或曝光点击数据异常的行。');
    rows.push([day,+i,+c]);days.add(day);
  }
  rows.sort((a,b)=>a[0].localeCompare(b[0]));
  const existing=await db.prepare('SELECT date,impressions,clicks FROM desk_daily WHERE site=? ORDER BY date').bind(site).all();
  const byDay=new Map(existing.results.map(r=>[r.date,r]));
  let added=0,replaced=0;
  for(const [d,i,c] of rows){
    const r=byDay.get(d);
    if(!r)added++;else if(r.impressions!==i||r.clicks!==c)replaced++;
  }
  const token=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify([site,rows,existing.results])))),n=>n.toString(16).padStart(2,'0')).join('');
  if(preview)return {token,sites:[site],start:rows[0][0],end:rows.at(-1)[0],added,replaced,unchanged:rows.length-added-replaced};
  check(form.get('token')===token,'数据已变化，请重新预览后导入。',409);
  await db.prepare("INSERT INTO desk_daily(site,date,impressions,clicks,source) SELECT ?,json_extract(value,'$[0]'),json_extract(value,'$[1]'),json_extract(value,'$[2]'),'CSV' FROM json_each(?) WHERE 1 "+
    "ON CONFLICT(site,date) DO UPDATE SET clicks=excluded.clicks,impressions=excluded.impressions,source='CSV' WHERE clicks<>excluded.clicks OR impressions<>excluded.impressions")
    .bind(site,JSON.stringify(rows)).run();
  return {message:'已更新 '+(added+replaced)+' 行云端记录。'};
}
export async function dashboard(req,url,env,safe,bounded,ctx){
  const path=url.pathname,db=env.DB,read=req.method==='GET',params=url.searchParams;
  const json=(data,status=200)=>Response.json(data,{status,headers:safe});
  const text=body=>new Response(body,{headers:{...safe,'Content-Type':'text/plain;charset=utf-8'}});
  if(Object.hasOwn(assets,path)){
    if(!read&&req.method!=='HEAD')return json({error:'方法不支持。'},405);
    const type=path.endsWith('.js')?'text/javascript':path.endsWith('.css')?'text/css':'text/html';
    return new Response(read?assets[path]:null,{headers:{...safe,'Content-Type':type+';charset=utf-8'}});
  }
  if(!path.startsWith('/api/'))return null;
  const op=path.slice(5);
  const site=params.get('site');
  try{
    if(read){
      if(op==='state')return json(await state(db));
      if(op==='sales-overview')return json(await sales(env,params.get('focus')));
      if(op==='seo')return json(await search(env,op,{site},true));
      if(op==='tasks.csv'){
        const {results}=await db.prepare('SELECT * FROM desk_tasks ORDER BY site,id').all();
        return csv([['站点','标题','状态','日期','备注','依据','下一步'],...results.map(t=>[t.site,t.title,t.status,t.due,t.note,t.evidence,t.action])],'tasks',safe);
      }
      if(/^brief\/\d+$/.test(op)){
        const t=await db.prepare('SELECT * FROM desk_tasks WHERE id=?').bind(+op.slice(6)).first();
        check(t,'待办不存在。',404);
        return text([names[t.site]+' · '+t.title,t.evidence,t.action,t.due&&'截止日期 '+t.due].filter(Boolean).join('\n'));
      }
      if(['export.csv','export-all.csv','site-brief'].includes(op)){
        const all=op==='export-all.csv',start=params.get('start')||'0001-01-01',end=params.get('end')||'9999-12-31';
        check((all||properties.includes(site))&&validDate(start)&&validDate(end)&&start<=end);
        const {results}=await db.prepare('SELECT * FROM desk_daily WHERE (?=1 OR site=?) AND date BETWEEN ? AND ? ORDER BY site,date').bind(all?1:0,site,start,end).all();
        if(op==='site-brief')return text(summary(site,results));
        return csv([['站点','日期','曝光','点击','点击率'],...results.map(r=>[r.site,r.date,r.impressions,r.clicks,r.impressions?(r.clicks*100/r.impressions).toFixed(2)+'%':''])],all?'three-sites':site,safe);
      }
      return null;
    }
    if(req.method!=='POST'||!['task','sync','backup','import','seo','serp-key','serp-balance','ga-property'].includes(op))return null;
    check(req.headers.get('origin')===url.origin&&req.headers.get('X-ExportCRM')==='1','请在工作台操作。',403);
    if(op==='import')return json(await importDays(req,db,params.get('preview')==='1',bounded));
    check(!url.search&&req.headers.get('Content-Type')?.startsWith('application/json'));
    const data=JSON.parse(new TextDecoder().decode(await bounded(req,16384)));
    if(op==='task')return json(await task(db,data));
    if(op==='backup'){await requestArchive(env);return json({message:'已安排四个云端数据库备份。'});}
    if(op==='sync'){
      await db.prepare('UPDATE gsc_watch SET next_at=0 WHERE held_until<=?').bind(Date.now()).run();
      ctx.waitUntil(dailyGSC(env));
      return json({message:'云端已安排三站同步，按站点依次更新。'});
    }
    return json(await search(env,op,data,false));
  }catch(e){
    if(e.desk||e.gscSafe)return json({error:e.message},e.desk?e.code:400);
    return json({error:'云端未能完成本次操作，请刷新核对。'},e instanceof RangeError?413:503);
  }
}
