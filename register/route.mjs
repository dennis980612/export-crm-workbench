import {ownedAddress} from '../core/identity.mjs';
import {crmRevision,saveCRM} from '../crm/model.mjs';
import {mailCRM} from './mail-crm.mjs';
import {startScan,stale,missingCC,retryRead} from './scan.mjs';
import {mailThreads,managedMail} from './threads.mjs';
import {orderLinks} from '../crm/order-links.mjs';
import {recognize} from './ocr.mjs';
import {ocrFile} from '../cloudmail/mime.mjs';
import {attachmentText} from './documents.mjs';
import {sheetOffers} from './extract.mjs';
import {disposition} from './decisions.mjs';
import {mailAnchor} from '../cloudmail/anchor.mjs';
import css from './style.css';

const steps={
  inquiry:'核对客户需求和产品规格',pending_quote:'确认数量、图纸及交期，准备报价',quoted:'确认收到报价，询问反馈',
  pending_sample:'确认样品规格、数量和地址',sampled:'确认样品签收与测试情况',negotiating:'核对议价条件和下一步',
  order:'核对订单、交付和付款条件',won:'确认到账并跟进交付',lost:'',review:'核对身份与邮件依据',
  supplier:'',editor:'',spam:'',excluded:''
};
const inactive=new Set(['supplier','editor','spam','excluded']);
const limits={name:255,company:255,email:255,country:100,phone:100,whatsapp:100,website:300,stage:30,next:500,due:10,grade:1,product:255,quantity:255,price:255};
const day=t=>new Date(t+28800000).toISOString().slice(0,10);
function requireValue(ok,message='请刷新登记表并核对品牌。',status=400){
  if(!ok)throw Object.assign(new Error(message),{publicStatus:status});
}
function siteOf(input){
  requireValue(['orbit','meadow'].includes(input));
  return input;
}
function keyOf(key){
  requireValue(typeof key==='string'&&/^[a-f0-9]{64}$/.test(key));
  return key;
}
function progressQueries(db,site){
  return [
    db.prepare("SELECT count(DISTINCT a.id) AS boxes,count(h.uid) AS total,count(f.uid) AS done,coalesce(sum(CASE WHEN t.batch IS NULL AND ("+missingCC+" OR "+retryRead+") THEN 1 ELSE 0 END),0) AS indexing,"+
     "coalesce(sum(CASE WHEN length(f.warning)>0 AND t.batch IS NULL AND json_extract(o.result,'$.status') IS NOT 'skipped' THEN 1 ELSE 0 END),0) AS failed FROM mail_accounts a "+
     "LEFT JOIN mail_headers h ON h.box=a.id LEFT JOIN mail_facts f ON f.box=h.box AND f.folder=h.folder AND f.uid=h.uid AND NOT (f."+stale+") "+
     "LEFT JOIN mail_ocr o ON o.site=f.site AND o.box=f.box AND o.folder=f.folder AND o.uid=f.uid "+
     "LEFT JOIN mail_trash t ON t.site=f.site AND t.box=f.box AND t.folder=f.folder AND t.uid=f.uid "+
     "WHERE a.site=? AND a.purpose='customer' AND a.enabled=1 AND a.started=1").bind(site),
    db.prepare("SELECT issue,expires FROM mail_jobs WHERE site=?").bind(site)
  ];
}
function infer(row){
  row.intent=['pending_sample','sample','sampled','negotiating','order','won'].includes(row.stage)?'高':
    ['inquiry','waiting','assessing','pending_quote','quoted'].includes(row.stage)?'中':'待核对';
}
function aggregate(key,events,edit,customers){
  // The latest substantive update takes precedence over generic acknowledgements.
  const latest=events[0];
  const business=events.filter(e=>!inactive.has(e.stage)&&!e.onHold);
  const pending=events.filter(e=>e.onHold);
  const active=business.length?business:pending.length?pending:events;
  const last=active[0];
  const primary=active.find(e=>e.stage!=='review')||last;
  const first=k=>active.find(e=>e[k])?.[k]||'';
  const row={key,email:first('email'),stage:primary.stage,last:last.date,direction:last.folder,count:events.length,
    incomplete:events.filter(e=>e.warning&&e.ocr?.status!=='skipped').length,
    reason:primary.reason,manual:!!edit,summary:primary.summary,grade:'',due:'',next:steps[primary.stage]||'',
    version:[events.length,events.reduce((n,e)=>Math.max(n,e.processed),0),latest.uid,edit?.revision||0].join('-')};
  // A seller offering to send samples doesn't establish that the buyer requested them.
  if(primary.folder==='sent'&&['pending_sample','pending_quote'].includes(primary.stage)&&!active.some(e=>e.folder==='inbox')){
    row.stage='review';
    row.reason='仅有我方发件，未见客户明确提出要求，请核实。';
    row.next=steps.review;
  }
  for(const field of ['name','company','country','website','phone','whatsapp'])row[field]=first(field);
  const detail=active.find(e=>e.product||e.quantity||e.price);
  row.product=detail?.product||'';
  row.quantity=detail?.quantity||'';
  row.price=detail?.price||'';
  if(active.some(e=>e!==detail&&e.price))row.reason+=' 历史报价见邮件依据，请按项目分别核对。';
  if(!inactive.has(row.stage)&&!['won','lost','review'].includes(row.stage)){
    const days=last.folder==='sent'?2:0;
    row.due=day(Date.parse(last.date)+days*86400000);
  }
  const overrides=edit?JSON.parse(edit.fields):{};
  Object.assign(row,overrides);
  const crm=customers.get(row.email);
  row.crm_id=crm?.removed?null:crm?.id||null;
  if(crm?.removed)row.crm_removed=true;
  if(crm){
    row.grade=row.grade||crm.grade||'';
    for(const k of ['name','company'])if(crm[k]&&!Object.hasOwn(overrides,k))row[k]=crm[k];
  }
  infer(row);
  return row;
}
const crmStage={new:'inquiry',waiting:'waiting',review:'assessing',quoted:'quoted',sample:'sample',won:'won',lost:'lost'};
const finalStage=stage=>stage==='won'||stage==='lost';
function applyDeal(target,deal){
  target.deal_id=deal.id;
  target.deal_title=deal.title;
  target.stage=crmStage[deal.stage]||'review';
  if(finalStage(deal.stage)){
    target.due=target.next='';
    if('title' in target)target.title=deal.title;
    if(deal.quantity)target.quantity=deal.quantity;
    target.summary=(deal.stage==='won'?'已成交':'已关闭')+' · '+deal.title;
    target.reason='以 CRM 已确认的询盘阶段为准。';
  }else{
    target.due=deal.due;
    target.next=deal.next_step;
  }
}
function applyLinks(rows,threads,events,links,edits,matches){
  const byContact=new Map();
  for(const t of threads){
    const source=events.get(t.id);
    let deal=links.threads.get(t.id);
    if(!deal){
      const candidates=new Map();
      for(const e of source){
        const match=managedMail(e)||e.ignoreQuotedOrder||e.orderConflict?links.match(e.email,'',e.mid):
          links.match(e.email,e.orderRef?'PO '+e.orderRef:e.subject,e.mid,e.refs||[]);
        if(match)candidates.set(match.id,match);
      }
      if(candidates.size===1){
        deal=candidates.values().next().value;
        t.indirect=true;
      }
    }
    if(deal){
      applyDeal(t,deal);
      if(deal.removed)t.recycled=true;
      // Only operator-checked prices on an explicitly linked message can start a calculation.
      // OCR suggestions, subject matches and other contacts of this company do not qualify.
      const verified=source.filter(e=>e.checked&&e.checked.site===e.site&&e.checked.deal_id===deal.id&&
        links.match(e.email,'',e.mid)?.id===deal.id);
      if(verified.length===1){
        const {currency,label,tiers,items}=verified[0].checked;
        t.verifiedPrices={currency,label,tiers,items};
      }
    }
    const visible=source.filter(e=>!e.registerHidden);
    for(const key of t.keys){
      if(!visible.some(e=>e.key===key))continue;
      if(!byContact.has(key))byContact.set(key,[]);
      byContact.get(key).push({deal,source:visible});
    }
  }
  for(const row of rows){
    const all=byContact.get(row.key);
    if(!all?.some(r=>r.deal))continue;
    const related=all.filter(r=>!r.deal?.removed);
    if(!related.length){row.recycled=true;continue;}
    // An unrelated RFQ for the same contact must remain actionable after a previous sale.
    const current=related.find(r=>r.deal?!finalStage(r.deal.stage):r.source.some(e=>e.key===row.key&&
      (e.stage!=='review'||e.bodyModel||/\bRFQ\b|inquir[yi]|询[价盘]/i.test(e.subject))))||related.find(r=>r.deal)||related[0];
    const selected=aggregate(row.key,current.source.filter(e=>e.key===row.key),null,matches);
    const patch=JSON.parse(edits.get(row.key)?.fields||'{}');
    for(const field of ['product','quantity','price','stage','summary','reason','next','due']){
      row[field]=patch[field]??selected[field];
    }
    if(current.deal){
      applyDeal(row,current.deal);
      if(!finalStage(row.stage)){
        row.next=patch.next??row.next;
        row.due=patch.due??row.due;
      }
    }
    infer(row);
  }
}
function ocrCounts(events){
  const counts={total:0,pending:0,review:0,read:0,skipped:0,paused:0};
  for(const event of events)if(event.ocr){
    counts.total++;counts[event.ocr.status]++;
    if(event.ocr.status==='paused')counts.pending++;
  }
  return counts;
}
async function directory(env,site,key='',sources){
  const db=env.MAIL_DB;
  const query="SELECT f.box,f.contact,f.facts,f.warning,f.processed,h.date,h.subject,h.folder,h.uid,h.mid,a.account,"+
    "coalesce(t.batch,r.batch) batch,coalesce(t.scope,r.scope) scope,coalesce(t.removed,r.removed) removed,r.batch AS hidden,"+
    (key?'o.result':"json_extract(o.result,'$.status')")+" AS scan,json_extract(o.result,'$.verifiedPrices') AS verified,a.enabled AND a.started AND a.issue='' AS available "+
    "FROM mail_facts f JOIN mail_headers h ON f.box=h.box AND f.folder=h.folder AND f.uid=h.uid "+
    "LEFT JOIN mail_ocr o ON o.site=f.site AND o.box=f.box AND o.folder=f.folder AND o.uid=f.uid "+
    "LEFT JOIN mail_trash t ON t.site=f.site AND t.box=f.box AND t.folder=f.folder AND t.uid=f.uid "+
    "LEFT JOIN mail_register_trash r ON r.site=f.site AND r.box=f.box AND r.folder=f.folder AND r.uid=f.uid "+
    "JOIN mail_accounts a ON a.id=h.box AND a.site=f.site WHERE f.site=? AND a.purpose='customer' AND NOT (f."+stale+") "+
    'ORDER BY h.date DESC,h.uid DESC,h.box,h.folder';
  // Details must use the same multi-contact thread IDs as the directory.
  const [data,customers,links]=await Promise.all([
    db.batch([db.prepare(query).bind(site),db.prepare('SELECT contact,fields,revision FROM mail_edits WHERE site=?').bind(site),
      ...(!key&&!sources?progressQueries(db,site):[])]),
    env.CRM.prepare("SELECT c.id,c.site,c.email,c.grade,c.name,c.company,t.removed FROM crm_customers c LEFT JOIN crm_record_trash t ON "+
      "t.site=c.site AND t.kind='customer' AND t.record_id=c.id WHERE c.site=? AND c.email<>''").bind(site).all(),
    orderLinks(env.CRM,site)
  ]);
  const edits=new Map(data[1].results.map(r=>[r.contact,r]));
  const matches=new Map(customers.results.map(r=>[r.email.toLowerCase(),r]));
  const groups=new Map(),trash=new Map();
  for(const {contact,facts,batch,scope,removed,hidden,box,scan,available,verified,...header} of data[0].results){
    const result=JSON.parse(facts);
    if(result.stage==='won'){
      result.stage='order';
      result.reason='历史邮件检测到付款线索，成交须在 CRM 确认。';
      result.summary=result.reason;
    }
    if(['excluded','spam'].includes(result.stage))header.subject=header.mid='';
    if(header.folder==='inbox'&&!inactive.has(result.stage)){
      const manual=JSON.parse(edits.get(contact)?.fields||'{}').stage;
      const state=disposition(result,manual,header.folder);
      header.decision=state;
      if(state==='nonlead'){
        result.stage='excluded';
        result.reason=result.override?'已人工标为非询盘':result.triage?.reason||'非采购来信';
      }else if(state==='review'){
        result.stage='review';
        header.onHold=!!(result.triage||result.override);
        result.reason=result.triage?.reason||result.reason;
      }else if(result.stage==='review')result.stage='inquiry';
      header.canReview=!inactive.has(manual)&&(!result.formSite||result.formSite===site);
    }
    if(batch){
      if(!trash.has(batch)){
        const title=scope==='thread'?result.product||header.subject:result.company||result.name;
        trash.set(batch,{id:batch,scope,removed,title:title||result.email||'未命名线索',email:result.email,count:0});
      }
      trash.get(batch).count++;
      if(!hidden)continue;
      trash.get(batch).linked=true;
      header.registerHidden=true;
    }
    if(!groups.has(contact))groups.set(contact,[]);
    header.box=box;
    if(scan){
      header.ocr=key?JSON.parse(scan):{status:scan};
      if(verified&&!key){header.checked=JSON.parse(verified);header.site=site;}
      if(key)delete header.ocr.verifiedPrices;
      if(key)for(const file of header.ocr.files||[])delete file.hash;
    }else if(available&&(header.warning||result.extractPending))header.ocr={status:'pending'};
    if(result.costTables?.length){
      header.ocr??={status:'read'};
      if(key)header.ocr.files=[...(header.ocr.files||[]),...result.costTables];
      delete result.costTables;
    }
    groups.get(contact).push({...result,...header});
  }
  const summarize=map=>Array.from(map,([id,events])=>aggregate(id,events,edits.get(id),matches)).sort((a,b)=>b.last.localeCompare(a.last));
  let rows=summarize(groups);
  const events=sources?.thread||new Map();
  const threads=await mailThreads(site,rows,groups,customers.results,events,links);
  // Group against all original evidence before hiding rows in the register only.
  if(sources)sources.originalRows=rows;
  let visible=groups;
  if(data[0].results.some(r=>r.hidden)){
    visible=new Map();
    for(const [id,list] of groups){
      const kept=list.filter(e=>!e.registerHidden);
      if(kept.length)visible.set(id,kept);
    }
    rows=summarize(visible);
  }
  applyLinks(rows,threads,events,links,edits,matches);
  // Internal callers need all linked threads, including archived ones, but no display counters.
  if(sources){
    Object.assign(sources,{lead:groups,customers:customers.results,links});
    return {rows,threads};
  }
  const archived=new Set(customers.results.filter(c=>c.removed).map(c=>c.email.trim().toLowerCase()));
  const archivedIds=new Set(customers.results.filter(c=>c.removed).map(c=>c.id));
  const removed=email=>archived.has(String(email||'').trim().toLowerCase());
  const active=rows.filter(r=>!r.recycled&&!r.crm_removed);
  const cards=[],retained=[];
  if(!key)for(const t of threads){
    if(t.recycled)continue;
    const kept=events.get(t.id).filter(e=>!e.registerHidden&&!removed(e.email));
    if(!kept.length){
      if(t.deal_id)retained.push(t);
      continue;
    }
    const people=t.people.filter(p=>!removed(p.email));
    if(people.length===t.people.length&&kept.length===t.count&&!archivedIds.has(t.customer_id)){cards.push(t);continue;}
    const keys=[...new Set(kept.map(e=>e.key))];
    const owner=people.find(p=>p.customer_id===t.customer_id)||people.find(p=>p.kind==='contact'&&p.customer_id);
    cards.push({...t,keys,people,customer_id:owner?.customer_id||null,last:kept[0].date,count:kept.length,
      events:kept.slice(0,20).map(({date,folder,subject,summary,email,product,price,quantity})=>
        ({date,folder,subject,summary,email,product,price,quantity}))});
  }
  const progressOCR=ocrCounts([]);
  for(const row of active){
    const history=visible.get(row.key);
    row.reviewCount=history.filter(e=>e.decision==='review').length;
    row.filteredCount=history.filter(e=>e.decision==='nonlead').length;
    if(row.reviewCount&&history.every(e=>e.onHold||inactive.has(e.stage))&&!row.deal_id&&!inactive.has(row.stage)){
      row.stage='review';row.due='';row.next=steps.review;
      infer(row);
    }
    row.ocr=ocrCounts(visible.get(row.key));
    for(const k of Object.keys(progressOCR))progressOCR[k]+=row.ocr[k];
  }
  if(key){
    const row=active.find(r=>r.key===key);
    requireValue(row,'该客户线索不在当前品牌，或来源已被移除。',404);
    const history=visible.get(key);
    const recent=history.filter((e,i)=>i<100||e.decision==='review');
    return {site,row,events:await Promise.all(recent.map(async({box,...event})=>{
      if(event.canReview){
        event.mailbox=box;
        event.anchor=await mailAnchor(site,box,event.folder,event.uid,event.mid,event.date);
      }
      if(event.cc)event.cc=event.cc.filter(email=>!removed(email));
      return event;
    }))};
  }
  const row=data[2].results[0],job=data[3].results[0];
  const progress={...row,pending:row.total-row.done+row.indexing,issue:job?.issue||'',busy:(job?.expires||0)>Date.now(),ocr:progressOCR};
  return {site,today:day(Date.now()),progress,
    rows:active,threads:cards,...(retained.length?{retained}:{}),
    trash:[...trash.values()].sort((a,b)=>b.removed.localeCompare(a.removed))};
}
// Pin just the existing source messages. A new inquiry from this sender must still surface.
export async function dealMessages(env,site,id){
  const ids=Array.isArray(id)?id:[id];
  const {results}=await env.CRM.prepare('SELECT deal_id,thread_id FROM crm_deal_threads WHERE site=? AND deal_id IN (SELECT value FROM json_each(?))')
    .bind(site,JSON.stringify(ids)).all();
  const threads=new Map(results.map(r=>[r.deal_id,r.thread_id]));
  const sources={thread:new Map()};
  if(threads.size)await directory(env,site,'',sources);
  const mail=ids.map(key=>(sources.thread.get(threads.get(key))||[]).map(e=>e.mid||JSON.stringify([e.box,e.folder,e.uid,e.date])));
  return Array.isArray(id)?mail:mail[0];
}
export async function threadOwner(env,site,id){
  const {threads}=await directory(env,site,'',{thread:new Map()});
  const thread=threads.find(t=>t.id===id);
  return thread?.indirect||thread?.recycled?null:thread?.customer_id;
}
function changes(input,row){
  requireValue(input&&typeof input==='object'&&!Array.isArray(input),'缺少核对资料。');
  const result={};
  for(const [key,value] of Object.entries(input)){
    requireValue(Object.hasOwn(limits,key)&&typeof value==='string'&&value.trim().length<=limits[key]&&!value.includes('\0'),'字段无效或过长，请核对资料。');
    result[key]=value.trim();
  }
  const merged={...row,...result};
  if(row.deal_id){
    requireValue(merged.stage===row.stage,'请在关联的 CRM 询盘中修改阶段。',409);
    if(finalStage(row.stage))requireValue(!merged.next&&!merged.due,'已结束的询盘不能设置跟进提醒。',409);
  }
  requireValue((row.deal_id||Object.hasOwn(steps,merged.stage))&&['','A','B','C'].includes(merged.grade),'请核对阶段和等级。');
  if(merged.due)requireValue(/^\d{4}-\d{2}-\d{2}$/.test(merged.due)&&Number.isFinite(Date.parse(merged.due))&&new Date(merged.due).toISOString().slice(0,10)===merged.due,'日期无效。');
  merged.email=merged.email.toLowerCase();
  if(merged.email)requireValue(/^[^\s@,;<>]+@[^\s@,;<>]+\.[^\s@,;<>]+$/.test(merged.email),'请填写一个有效邮箱。');
  return merged;
}
async function moveToTrash(env,site,input){
  const {scope,version}=input,key=keyOf(input.key);
  requireValue(scope==='lead'||scope==='thread','请选择要移除的线索或需求。');
  const sources={thread:new Map()};
  const {rows,threads}=await directory(env,site,'',sources);
  const targets=scope==='lead'?rows.filter(r=>r.key===key):threads.filter(t=>t.id===key);
  const changed='线索已变化，请刷新后核对再移除。';
  requireValue(targets.length===1&&targets[0].version===version,changed,409);
  const related=scope==='lead'?threads.filter(t=>t.keys.includes(key)):targets;
  const {results}=await env.CRM.prepare('SELECT thread_id FROM crm_deal_threads WHERE site=?').bind(site).all();
  const linked=new Set(results.map(r=>r.thread_id));
  const hide=input.op==='hideLinked';
  const protectedSource=related.some(t=>t.deal_id||linked.has(t.id));
  requireValue(hide?protectedSource:!protectedSource,hide?changed:'已关联正式询盘，请刷新后使用登记表的删除按钮。',409);
  const ref=e=>[e.box,e.folder,e.uid,e.processed];
  const refs=sources[scope].get(key).filter(e=>!e.registerHidden).map(ref);
  requireValue(refs.length&&!targets[0].recycled,changed,409);
  if(!hide&&linked.size){
    // An earlier CC can be the only evidence linking a later sender to this company.
    const hidden=new Set(refs.map(r=>JSON.stringify(r)));
    const remaining=new Map();
    for(const [id,events] of sources.lead)remaining.set(id,events.filter(e=>!hidden.has(JSON.stringify(ref(e)))));
    const after=await mailThreads(site,sources.originalRows,remaining,sources.customers,null,sources.links);
    const retained=new Map(after.map(t=>[t.id,t]));
    for(const t of threads)if(linked.has(t.id)){
      const next=retained.get(t.id);
      requireValue(next&&t.version===next.version&&t.customer_id===next.customer_id,
        '这些邮件影响其他正式询盘的联系人或归属，请先核对。',409);
    }
  }
  // The server chooses the exact messages. Later mail from this address stays visible.
  const table=hide?'mail_register_trash':'mail_trash';
  const written=await env.MAIL_DB.prepare(
    "WITH picked AS MATERIALIZED (SELECT f.site,f.box,f.folder,f.uid FROM json_each(?) j JOIN mail_facts f "+
    "ON f.box=json_extract(j.value,'$[0]') AND f.folder=json_extract(j.value,'$[1]') AND f.uid=json_extract(j.value,'$[2]') "+
    "AND f.processed=json_extract(j.value,'$[3]') WHERE f.site=? AND NOT EXISTS "+
    "(SELECT 1 FROM mail_trash t WHERE t.box=f.box AND t.folder=f.folder AND t.uid=f.uid) AND NOT EXISTS "+
    "(SELECT 1 FROM mail_register_trash t WHERE t.box=f.box AND t.folder=f.folder AND t.uid=f.uid)) "+
    "INSERT INTO "+table+"(site,box,folder,uid,batch,scope,removed) SELECT site,box,folder,uid,?,?,? FROM picked "+
    "WHERE (SELECT COUNT(*) FROM picked)=?").bind(JSON.stringify(refs),site,crypto.randomUUID(),scope,new Date().toISOString(),refs.length).run();
  requireValue(written.meta.changes===refs.length,changed,409);
  if(hide)return {message:'已移入登记表回收站，正式询盘及原邮件未更改。'};
  return {message:'已移到回收站，可随时恢复。邮箱原件和 CRM 档案均保留。'};
}
async function classify(db,site,input){
  const {box,uid,processed,decision,anchor}=input,key=keyOf(input.key);
  requireValue(typeof box==='string'&&Number.isSafeInteger(uid)&&Number.isSafeInteger(processed)&&
    ['lead','nonlead','review'].includes(decision),'请核对邮件和分类。');
  const guard="site=?1 AND box=?2 AND folder='inbox' AND uid=?3 AND contact=?4 AND processed=?5 "+
    "AND NOT EXISTS(SELECT 1 FROM mail_trash WHERE box=?2 AND folder='inbox' AND uid=?3) "+
    "AND NOT EXISTS(SELECT 1 FROM mail_register_trash WHERE box=?2 AND folder='inbox' AND uid=?3)";
  const args=[site,box,uid,key,processed];
  const row=await db.prepare("SELECT f.facts,h.mid,h.date,json_extract(e.fields,'$.stage') manual FROM "+
    "(SELECT * FROM mail_facts WHERE "+guard+") f JOIN mail_headers h USING(box,folder,uid) "+
    "JOIN mail_accounts a ON a.id=f.box AND a.site=f.site AND a.purpose='customer' "+
    "LEFT JOIN mail_edits e ON e.site=f.site AND e.contact=f.contact").bind(...args).first();
  const stale='来信或分类已变化，请刷新后核对。';
  requireValue(row&&await mailAnchor(site,box,'inbox',uid,row.mid,row.date)===anchor,stale,409);
  const facts=JSON.parse(row.facts);
  requireValue(!inactive.has(facts.stage)&&!inactive.has(row.manual)&&(!facts.formSite||facts.formSite===site),stale,409);
  const r=await db.prepare("UPDATE mail_facts SET facts=json_set(facts,'$.override',?6),processed=max(processed+1,?7) "+
    "WHERE "+guard+" AND facts=?8 AND EXISTS(SELECT 1 FROM mail_headers WHERE box=?2 AND folder='inbox' AND uid=?3 AND mid=?9 AND date=?10)")
    .bind(...args,decision,Date.now(),row.facts,row.mid,row.date).run();
  requireValue(r.meta.changes,stale,409);
  return {message:'已将本封来信标为'+({lead:'客户业务',review:'待核对',nonlead:'非询盘'})[decision]+'，其他来信和已登记的订单保持不变。'};
}
async function update(env,input){
  const site=siteOf(input.site);
  if(input.op==='classify')return classify(env.MAIL_DB,site,input);
  if(input.op==='mailCRM')return mailCRM(env,input,directory);
  if(input.op==='trash'||input.op==='hideLinked')return moveToTrash(env,site,input);
  if(input.op==='restore'){
    requireValue(typeof input.id==='string'&&/^[0-9a-f-]{36}$/.test(input.id),'请选择要恢复的线索。');
    const table=input.linked===true?'mail_register_trash':'mail_trash';
    const result=await env.MAIL_DB.prepare('DELETE FROM '+table+' WHERE site=? AND batch=?').bind(site,input.id).run();
    requireValue(result.meta.changes,'记录已恢复或来源已移除，请刷新核对。',409);
    return {message:'已恢复，原有登记资料及邮件依据重新可见。'};
  }
  if(input.op==='scan'){
    const started=await startScan(env,site,true);
    return {message:started?'后台识别已启动。可以离开页面。':'没有新的待处理邮件，或当前批次正在处理。'};
  }
  requireValue(input.op==='save'||input.op==='confirm','操作无效。');
  const key=keyOf(input.key);
  const {row}=await directory(env,site,key);
  const changed='线索已更新，请刷新后重新核对。';
  requireValue(row.version===input.version,changed,409);
  const merged=changes(input.fields,row);
  const db=env.MAIL_DB;
  const prior=await db.prepare('SELECT revision,fields FROM mail_edits WHERE site=? AND contact=?').bind(site,key).first();
  const revision=prior?.revision||0;
  requireValue(String(revision)===row.version.split('-').at(-1),changed,409);
  const patch=JSON.parse(prior?.fields||'{}');
  for(const field of Object.keys(limits))if(merged[field]!==row[field])patch[field]=merged[field];
  if(input.op==='confirm'){
    requireValue(!await env.CRM.prepare("SELECT 1 FROM crm_customers c JOIN crm_record_trash t ON "+
      "t.site=c.site AND t.kind='customer' AND t.record_id=c.id WHERE c.site=? AND c.email=? COLLATE NOCASE").bind(site,merged.email).first(),
      '联系人已移入 CRM 回收站，请先恢复原档案。',409);
    requireValue(!inactive.has(row.stage)&&row.stage!=='review'&&!inactive.has(merged.stage)&&merged.stage!=='review'&&merged.name&&merged.email,
      '请核实客户身份、阶段、姓名及邮箱。');
    requireValue(!row.crm_id&&!row.deal_id&&!await env.CRM.prepare('SELECT 1 FROM crm_customers WHERE site=? AND email=? COLLATE NOCASE').bind(site,merged.email).first(),
      '客户已存在，请直接打开原档案。',409);
    requireValue(!ownedAddress(merged.email),'请核对客户邮箱，不能登记自有域名。');
  }
  const written=await db.prepare("INSERT INTO mail_edits(site,contact,fields,revision) SELECT ?,?,?,1 WHERE "+
    "(SELECT count(*) FROM mail_facts f WHERE f.site=? AND f.contact=? AND NOT (f."+stale+") AND NOT EXISTS "+
    "(SELECT 1 FROM mail_trash t WHERE t.box=f.box AND t.folder=f.folder AND t.uid=f.uid) AND NOT EXISTS "+
    "(SELECT 1 FROM mail_register_trash t WHERE t.box=f.box AND t.folder=f.folder AND t.uid=f.uid))=? AND coalesce((SELECT revision FROM mail_edits WHERE site=? AND contact=?),0)=? "+
    "ON CONFLICT(site,contact) DO UPDATE SET fields=excluded.fields,revision=mail_edits.revision+1 WHERE mail_edits.revision=?")
    .bind(site,key,JSON.stringify(patch),site,key,row.count,site,key,revision,revision).run();
  requireValue(written.meta.changes,changed,409);
  if(input.op==='save')return {message:'已保存登记表核对结果，未修改 CRM。'};
  const note=['来源：云端邮箱客户登记表',merged.website&&'官网 '+merged.website,merged.whatsapp&&'WhatsApp '+merged.whatsapp,
    merged.product&&'产品 '+merged.product,merged.quantity&&'数量 '+merged.quantity,
    merged.price&&'历史单价线索 '+merged.price,merged.next,merged.due&&'下次跟进 '+merged.due].filter(Boolean).join('\n');
  try{
    const {name,company,phone,country,email,grade}=merged;
    const current=await crmRevision(env.CRM,site);
    const saved=await saveCRM(env.CRM,'customer',{site,name,company,phone,country,email,grade,note},current);
    return {message:'已新增云端 CRM 客户。',crm_id:saved.id};
  }catch{
    throw Object.assign(new Error('已保存核对结果。CRM 可能已有此邮箱或暂时不可用，请刷新核对，未覆盖原档案。'),{publicStatus:409});
  }
}
export async function register(req,url,env,safe,bounded){
  if(url.pathname==='/register'||url.pathname==='/register-assets/style.css'){
    if(!['GET','HEAD'].includes(req.method))return new Response(null,{status:405,headers:safe});
    if(url.pathname==='/register'){
      const brand=url.searchParams.get('site')==='meadow'?'meadow':'orbit';
      return new Response(null,{status:302,headers:{...safe,Location:'/crm?site='+brand+'&view=register'}});
    }
    return new Response(req.method==='HEAD'?null:css,{headers:{...safe,'Content-Type':'text/css; charset=utf-8'}});
  }
  if(!['/api/register','/api/register/extract'].includes(url.pathname))return null;
  const send=(data,status=200)=>Response.json(data,{headers:safe,status});
  try{
    if(url.pathname==='/api/register/extract'){
      requireValue(req.method==='POST'&&req.headers.get('origin')===url.origin&&req.headers.get('x-exportcrm')==='1','请在已登录的工作台内操作。',403);
      requireValue(url.searchParams.getAll('site').length===1);
      const site=siteOf(url.searchParams.get('site')),mode=req.headers.get('x-document-type');
      requireValue(['card','drawing','supplier'].includes(mode),'请选择文件用途。');
      const type=req.headers.get('content-type'),types={'application/pdf':'pdf','image/png':'png','image/jpeg':'jpg','image/webp':'webp'};
      const sheets={'text/csv':'csv','application/vnd.ms-excel':'xls','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':'xlsx'};
      if(mode==='supplier'&&Object.hasOwn(sheets,type)){
        let sheet;
        try{sheet=await attachmentText({name:'upload.'+sheets[type],bytes:await bounded(req,1024*1024)});}
        catch{requireValue(false,'表格无法读取，请检查格式和 1 MiB 大小限制。');}
        return send({site,result:{kind:'采购成本候选',offers:sheetOffers(sheet)}});
      }
      requireValue(Object.hasOwn(types,type),'仅支持 PDF、PNG、JPEG 或静态 WebP。');
      let file;
      try{file=ocrFile('document.'+types[type],type,await bounded(req,4*1024*1024),'binary',false);}
      catch{requireValue(false,'文件超过 4 MiB 或无法读取。');}
      requireValue(file?.bytes?.length,'文件内容与格式不符、图片过小或尺寸超限，请换用清晰原件。');
      const result=await recognize(env,file,null,mode);
      requireValue(result&&!result.stopped,result?'识别已暂停，请前往模型管理核对。':'今日余额不足，请在额度重置后再试。',409);
      return send({site,result});
    }
    if(req.method==='GET'){
      const p=url.searchParams;
      requireValue(p.getAll('site').length===1&&p.getAll('key').length<=1);
      return send(await directory(env,siteOf(p.get('site')),p.has('key')?keyOf(p.get('key')):''));
    }
    if(req.method!=='POST'||url.search||req.headers.get('origin')!==url.origin||req.headers.get('x-exportcrm')!=='1')
      return send({error:'请在已登录的私有工作台内操作。'},403);
    requireValue(req.headers.get('content-type')?.split(';')[0]==='application/json');
    let input;
    try{input=JSON.parse(new TextDecoder().decode(await bounded(req,16384)));}
    catch{requireValue(false,'资料格式无效或内容过长。');}
    requireValue(input&&typeof input==='object'&&!Array.isArray(input));
    return send(await update(env,input));
  }catch(e){
    if([400,403,404,409].includes(e?.publicStatus))return send({error:e.message},e.publicStatus);
    return send({error:url.pathname==='/api/register/extract'?'文件识别暂不可用，请稍后再试。':'登记表暂不可用，保存前请刷新页面核对。'},503);
  }
}
