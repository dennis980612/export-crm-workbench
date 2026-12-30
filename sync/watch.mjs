import {sites,key} from '../core/common.mjs';
import {discover,hash,pack,readPublic,sourceOperation} from '../core/source-updates.mjs';
import {originalText,draftOf} from '../core/content.mjs';
import {extractArticle,changedFields,isArticlePath} from '../core/source-article.mjs';
import {extractProduct,changedProductFields,isProductPath} from '../core/source-product.mjs';

const day=86400000,minute=60000;
const period=now=>Math.floor((now+4*3600000)/day); // New scan day at 04:00 Beijing.
const valid=site=>typeof site==='string'&&Object.hasOwn(sites,site);
const iso=n=>n?new Date(n).toISOString():'';
const matches=(site,path)=>isArticlePath(site,path)||isProductPath(site,path);
function requireValue(ok,message='请核对站点和栏目。',publicStatus=400){
  if(!ok)throw Object.assign(Error(message),{publicStatus});
}
const tokenGuard='EXISTS(SELECT 1 FROM site_scans WHERE site=? AND token=?)';

async function enqueue(env,site,token){
  // Jobs in the existing single-message queue never contain page or mailbox data.
  await env.MAIL_ANALYSIS.send({task:'site-check',site,token});
}
async function begin(env,site,now,manual=false){
  const db=env.CMS,token=crypto.randomUUID();
  const start=await db.prepare("INSERT INTO site_scans(site,day,started,token,lease,phase) VALUES(?,?,?,?,?,'map') "+
    "ON CONFLICT(site) DO UPDATE SET day=excluded.day,started=excluded.started,token=excluded.token,lease=excluded.lease,phase='map',issue='',attempts=0 "+
    "WHERE site_scans.phase='done' AND (site_scans.day<excluded.day OR (?=1 AND site_scans.started<=?))")
    .bind(site,period(now),now,token,now+3*minute,+manual,now-15*minute).run();
  if(start.meta.changes)await enqueue(env,site,token);
  return !!start.meta.changes;
}
export async function dailyCheck(env,now=Date.now()){
  if(!env.CMS||!env.MAIL_ANALYSIS)return;
  const configured=Object.keys(sites).filter(site=>!sites[site].host.endsWith('.invalid'));
  if(!configured.length)return;
  const {results}=await env.CMS.prepare('SELECT site,day,phase,lease FROM site_scans').all();
  for(const site of configured){
    const row=results.find(r=>r.site===site);
    if(!row||row.phase==='done'&&row.day<period(now))await begin(env,site,now);
    else if(row.phase!=='done'&&row.lease<=now){
      const token=crypto.randomUUID();
      const res=await env.CMS.prepare("UPDATE site_scans SET token=?,lease=? WHERE site=? AND lease<=? AND phase<>'done'")
        .bind(token,now+3*minute,site,now).run();
      if(res.meta.changes)await enqueue(env,site,token);
    }
  }
}

async function plan(db,site,token){
  const urls=await discover(site,matches);
  const {results}=await db.prepare("SELECT l.route,l.path,c.kind,c.source,c.state,c.live<>'{}' AS overridden FROM known_links l "+
    'LEFT JOIN content c ON c.site=l.site AND c.route=l.route WHERE l.site=? '+
    "UNION ALL SELECT route,path,kind,source,state,0 FROM content WHERE site=? AND source='desk'").bind(site,site).all();
  const known=new Map(results.map(r=>[r.route,r])),work=new Map();
  for(const path of urls){
    const route=key(path),row=known.get(route);
    // Reserved landing pages, editor-only pages, overrides and intentional removals are not sources.
    if(row&&(!row.kind||row.source!=='original'||row.state!=='published'||row.overridden))continue;
    const kind=isArticlePath(site,path)?'article':'product';
    const blocked=!!(row&&(row.path!==path||row.kind!==kind)||work.has(route));
    work.set(route,[route,path,kind,blocked?'blocked':'',blocked?'同一路径有不同网址或类型，请先核对官网。':'']);
  }
  for(const row of results){
    if(row.source==='original'&&row.state==='published'&&!row.overridden&&!work.has(row.route))
      work.set(row.route,[row.route,row.path,row.kind,'missing','站点地图中未找到此地址，可能已移除或更名。请查看原页，工作台不会自动下架。']);
  }
  const rows=[...work.values()];
  const now=Date.now();
  const writes=[db.prepare('DELETE FROM site_checks WHERE site=? AND '+tokenGuard+
    ' AND route NOT IN (SELECT json_extract(value,\'$[0]\') FROM json_each(?))')
    .bind(site,site,token,JSON.stringify(rows.map(r=>[r[0]])))];
  for(let i=0;i<rows.length;i+=100){
    writes.push(db.prepare("INSERT INTO site_checks(site,route,path,kind,pending,status,reason,checked) "+
      "SELECT ?,value->>0,value->>1,value->>2,(value->>3)='',value->>3,value->>4,? FROM json_each(?) WHERE "+tokenGuard+
      " ON CONFLICT(site,route) DO UPDATE SET path=excluded.path,kind=excluded.kind,pending=excluded.pending,"+
      "status=CASE WHEN excluded.pending THEN site_checks.status ELSE excluded.status END,"+
      "reason=CASE WHEN excluded.pending THEN site_checks.reason ELSE excluded.reason END,"+
      "checked=CASE WHEN excluded.pending THEN site_checks.checked ELSE excluded.checked END")
      .bind(site,now,JSON.stringify(rows.slice(i,i+100)),site,token));
  }
  await db.batch(writes);
}
async function examine(db,site,task){
  const {path,kind,id,revision}=task,product=kind==='product';
  if(task.protected)return {status:'blocked',title:task.current_title,reason:'工作台已有草稿、覆盖版、下架或待确认操作，未覆盖。'};
  const html=await readPublic(site,path);
  // Cloudflare rotates the public email obfuscation payload independently of the page.
  const digest=await hash(html.replace(/(\/cdn-cgi\/l\/email-protection#|data-cfemail=["'])[0-9a-f]+/gi,'$1'));
  if(['same','new','changed'].includes(task.status)&&task.digest===digest&&task.prior===revision)
    return {status:task.status,title:task.title,fields:JSON.parse(task.fields),digest,revision};
  let after;
  try{after=await (product?extractProduct:extractArticle)(site,path,html);}
  catch(e){
    if(product&&e.message.includes('产品分类或列表页'))return id?
      {status:'blocked',title:task.current_title,reason:'官网已标为分类或列表页，保留旧记录并禁止从产品列表下架。'}:{status:'same'};
    return {status:'failed',reason:e.message.slice(0,160)||'未能提取页面，请核对官网。'};
  }
  const meta={title:after.title,digest,revision};
  if(!id)return {...meta,status:'new',fields:product?['标题','正文','规格参数','产品图片','SEO']:['标题','正文','SEO']};
  const before=await originalText(db,task);
  if(product&&!before){
    // Old inventory cards have no reliable specs. Capture only a comparison baseline.
    // No automatic changes to content, its revision, drafts, publishing state or routes.
    const saved=await db.prepare("INSERT OR IGNORE INTO product_sources(site,id,original) SELECT site,id,? FROM content WHERE site=? AND id=? "+
      "AND source='original' AND kind='product' AND state='published' AND revision=? AND dirty=0 AND live='{}' AND draft='{}' AND (approval IS NULL OR expires<=?)")
      .bind(await pack(after),site,id,revision,Date.now()).run();
    if(!saved.meta.changes)return {status:'blocked',reason:'资料已变动，请再次检查。'};
    return {...meta,status:'same'};
  }
  const fields=before?(product?changedProductFields:changedFields)(before,after):['标题','正文','SEO'];
  return {...meta,status:fields.length?'changed':'same',fields};
}
async function finish(db,site,token,issue=''){
  await db.prepare("UPDATE site_scans SET phase='done',token='',lease=0,finished=?,issue=? WHERE site=? AND token=?")
    .bind(Date.now(),issue,site,token).run();
}
export async function processCheck(body,env,attempt=1){
  const {site,token}=body;
  if(!valid(site)||typeof token!=='string'||token.length!==36)return;
  const db=env.CMS;
  const run=await db.prepare("UPDATE site_scans SET attempts=attempts+1,lease=? WHERE site=? AND token=? AND phase<>'done' RETURNING phase,attempts")
    .bind(Date.now()+3*minute,site,token).first();
  if(!run)return;
  const writes=[];
  if(run.phase==='map'){
    if(run.attempts>2)return finish(db,site,token,'站点地图检查超时，请稍后重试。');
    try{await plan(db,site,token);}
    catch(e){
      if(run.attempts===1)throw e;
      return finish(db,site,token,e.publicStatus?e.message:'读取站点地图失败，已保留上次检查结果。');
    }
  }else{
    const task=await db.prepare("SELECT w.site,w.route,w.path,w.kind,w.status,w.title,w.fields,w.digest,w.revision AS prior,"+
      "c.id,c.title AS current_title,coalesce(c.revision,0) AS revision,c.id IS NOT NULL AND "+
      "(c.path<>w.path OR c.kind<>w.kind OR c.source<>'original' OR c.state<>'published' OR c.live<>'{}' OR c.dirty=1 OR c.draft<>'{}' OR c.expires>?) AS protected "+
      "FROM site_checks w LEFT JOIN content c ON c.site=w.site AND c.route=w.route "+
      "WHERE w.site=? AND w.pending=1 ORDER BY w.route LIMIT 1").bind(Date.now(),site).first();
    if(!task)return finish(db,site,token);
    let result;
    if(run.attempts>2)result={status:'failed',reason:'单页检查超时，请稍后重新检查。'};
    else try{result=await examine(db,site,task);}
    catch(e){
      if(!e.missing&&attempt===1&&run.attempts<2)throw e;
      result={status:e.missing?'missing':'failed',reason:e.publicStatus?e.message:'单页检查未完成，请重试。'};
    }
    writes.push(db.prepare('UPDATE site_checks SET pending=0,status=?,fields=?,reason=?,title=?,checked=?,revision=?,digest=? WHERE site=? AND route=? AND pending=1 AND '+tokenGuard)
      .bind(result.status,JSON.stringify(result.fields||[]),result.reason||'',result.title||task.title||task.path,Date.now(),result.revision??-1,result.digest||'',site,task.route,site,token));
  }
  const next=crypto.randomUUID();
  // Never advance the queue without committing the corresponding check result.
  writes.push(db.prepare("UPDATE site_scans SET phase='pages',attempts=0,token=?,lease=? WHERE site=? AND token=?")
    .bind(next,Date.now()+3*minute,site,token));
  const advanced=(await db.batch(writes)).at(-1);
  if(advanced.meta.changes)await enqueue(env,site,next);
}

async function summary(db){
  const [runs,counts]=await db.batch([
    db.prepare('SELECT site,phase,started,finished,issue FROM site_scans'),
    db.prepare("SELECT site,kind,COUNT(*) AS total,SUM(1-pending) AS done,SUM(status IN ('new','changed')) AS waiting,"+
      "SUM(status='blocked') AS blocked,SUM(status='missing') AS missing,SUM(status='failed') AS failed FROM site_checks GROUP BY site,kind")
  ]);
  return Object.keys(sites).flatMap(site=>Object.keys(sites[site].prefixes).map(kind=>{
    const run=runs.results.find(r=>r.site===site),row=counts.results.find(r=>r.site===site&&r.kind===kind);
    return {site,kind,pending:row?.waiting||0,blocked:row?.blocked||0,missing:row?.missing||0,failed:row?.failed||0,total:row?.total||0,done:row?.done||0,
      started:iso(run?.started),finished:iso(run?.finished),running:!!run&&run.phase!=='done',issue:run?.issue||''};
  }));
}
export async function syncAPI(req,url,env,safe,bounded){
  if(url.pathname!=='/api/site-sync')return null;
  const db=env.CMS,json=(data,status=200)=>Response.json(data,{headers:safe,status});
  try{
    const read=req.method==='GET',q=url.searchParams;
    if(!read&&req.method!=='POST')return json({error:'操作不支持。'},405);
    if(read&&!url.search)return json({sites:await summary(db)});
    if(!read&&(url.search||req.headers.get('origin')!==url.origin||req.headers.get('x-exportcrm')!=='1'||req.headers.get('content-type')?.split(';')[0]!=='application/json'))
      return json({error:'请在本人登录的工作台操作。'},403);
    if(read)requireValue([...q.keys()].every(k=>['site','kind','id'].includes(k)&&q.getAll(k).length===1));
    const data=read?Object.fromEntries(q):JSON.parse(new TextDecoder().decode(await bounded(req,4096)));
    const {site,kind,path,op}=data||{};
    requireValue(valid(site)&&typeof kind==='string'&&Object.hasOwn(sites[site].prefixes,kind));
    if(read&&q.has('id')){
      requireValue(kind==='product');
      const row=await db.prepare("SELECT site,id,kind,path FROM content WHERE site=? AND id=? AND kind='product' AND source='original'").bind(site,data.id).first();
      const info=row&&await originalText(db,row);
      requireValue(info,'尚无官网资料快照，请等待首次检查完成。',404);
      return json({item:{...info,site,path:row.path}});
    }
    if(read){
      const state=(await summary(db)).find(r=>r.site===site&&r.kind===kind);
      const {results}=await db.prepare("SELECT path,title,status,fields,reason,checked FROM site_checks WHERE site=? AND kind=? AND status NOT IN ('','same') ORDER BY path")
        .bind(site,kind).all();
      return json({site,kind,summary:state,items:results.map(r=>({...r,fields:JSON.parse(r.fields),checked:iso(r.checked)}))});
    }
    if(op==='scan'){
      requireValue(!sites[site].host.endsWith('.invalid'),'请先配置本站域名与站点地图。');
      requireValue(await begin(env,site,Date.now(),true),'正在检查或距离上次开始不足 15 分钟，请刷新查看进度。',409);
      return json({ok:true});
    }
    requireValue(['review','import'].includes(op)&&typeof path==='string'&&path.length<=600);
    const task=await db.prepare("SELECT status FROM site_checks WHERE site=? AND kind=? AND path=? AND status IN ('new','changed')").bind(site,kind,path).first();
    requireValue(task,'该项已变动或没有可同步的更新，请刷新。',409);
    const result=await sourceOperation(db,op==='review'?'/inspect':'/import-source',{...data,preview:true},originalText,draftOf,kind);
    if(op==='review')return json({...result,kind});
    return json(result);
  }catch(e){
    if(e.publicStatus)return json({error:e.message},e.publicStatus);
    if(e instanceof SyntaxError||e instanceof RangeError)return json({error:'操作内容无效，请刷新。'},400);
    return json({error:'未能核实官网更新，请刷新后查看结果。'},503);
  }
}
