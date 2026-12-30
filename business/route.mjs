import html from './index.html';
import css from './style.css';
import js from './app.js';
import {ledger,local,stages} from './ledger.mjs';
import {orderLinks} from '../crm/order-links.mjs';
import {disposition} from '../register/decisions.mjs';
import {mailModels} from '../cloudmail/signals.mjs';

const pages=new Set(['/mail','/followups','/outreach','/pipeline']);
const assets=new Map([['/business-assets/style.css',[css,'text/css']],['/business-assets/app.js',[js,'text/javascript']]]);
function check(ok,message='请核对提交内容。',code=400){
  if(!ok)throw Object.assign(new Error(message),{businessStatus:code});
}
export async function businessOverview(env,site){
  check(['orbit','meadow'].includes(site));
  const {accounts,threads,today,reviewMail}=await read(env,site,true);
  const cutoff=new Date(Date.parse(today)-29*86400000).toISOString().slice(0,10);
  const split={today:{editor:0,customer:0},late:{editor:0,customer:0}};
  let inbox=0,unread=0;
  for(const t of threads){
    if(t.status==='due')split[t.due===today?'today':'late'][t.purpose==='editor'?'editor':'customer']++;
    for(const m of t.messages)if(m.folder==='inbox'){
      inbox++;
      if(m.unread&&m.date>=cutoff)unread++;
    }
  }
  const last_mail=accounts.map(a=>a.last_success).filter(Boolean).sort()[0]||'';
  return {inbox:last_mail?inbox:null,unread,reviewMail,last_mail,failed:accounts.some(a=>a.error),
    followup_split:split,reminders:{editor:split.today.editor+split.late.editor,customer:split.today.customer+split.late.customer,
      today:split.today.editor+split.today.customer}};
}
function text(value,max){
  check(typeof value==='string'&&value.length<=max&&!value.includes('\0'));
  return value.trim();
}
function date(value){
  const v=text(value,10);
  check(!v||(/^\d{4}-\d\d-\d\d$/.test(v)&&Number.isFinite(Date.parse(v))&&new Date(v).toISOString().slice(0,10)===v),'请填写有效日期。');
  return v;
}
export {read as readBusiness};
async function read(env,site,overview=false,pipeline=false){
  const db=env.DB,mail=env.MAIL_DB;
  const orders=pipeline?{}:null;
  // Counts need the same contact/opt-out rules, but not the full sales and outreach histories.
  const letterDetails=overview?' FROM biz_letters l ':
    ',l.name,n.stage,n.snippet,n.reason FROM biz_letters l LEFT JOIN biz_sales_notes n ON n.site=l.site AND n.account=l.account AND n.letter_id=l.id ';
  const factDetails=overview?'':",json_extract(f.facts,'$.summary') AS snippet,json_extract(f.facts,'$.reason') AS reason";
  const changesQuery=overview?
    "SELECT account,thread,anchor,action,json_object('purpose',json_extract(fields,'$.purpose'),'next_date',json_extract(fields,'$.next_date'),'stage',json_extract(fields,'$.stage')) AS fields FROM biz_changes WHERE site=? AND action IN ('schedule','followed','replied','reopen','close','purpose','stage','trash','restore') ORDER BY id DESC":
    'SELECT * FROM biz_changes WHERE site=? ORDER BY id DESC';
  const [archive,online,links]=await Promise.all([
    db.batch([
      db.prepare('SELECT account,purpose,last_success,error<>? AS error,0 AS enabled FROM biz_mailboxes WHERE site=?').bind('',site),
      db.prepare('SELECT l.id,l.account,l.folder,l.epoch,l.uid,l.mid,l.thread,l.date,l.subject,l.peer,l.from_addr,l.to_addr,l.unread,l.category,l.deal_id'+letterDetails+'WHERE l.site=?').bind(site),
      db.prepare('SELECT account,thread,anchor,action,purpose,next_date'+(overview?'':',at,note')+' FROM biz_followup_events WHERE site=? ORDER BY id DESC').bind(site),
      db.prepare(changesQuery).bind(site),
      db.prepare('SELECT email FROM dev_do_not_contact'),
      db.prepare("SELECT c.account,d.parent_mid,d.state,d.due FROM dev_deliveries d JOIN dev_campaigns c ON c.id=d.campaign "+
        "WHERE c.site=? AND c.approved=1 AND c.follow_approved=1 AND c.state='active' AND d.parent_mid<>'' AND d.state IN ('queued','sending','unknown')").bind(site),
      ...overview?[]:[
        db.prepare('SELECT * FROM biz_outreach_records WHERE site=?').bind(site),
        db.prepare('SELECT kind,code,label FROM biz_outreach_stages WHERE site=?').bind(site),
        db.prepare('SELECT account,contact,project,candidate,stage,latest FROM biz_sales_stage WHERE site=?').bind(site)
      ]
    ]),
    mail.batch([
      mail.prepare("SELECT id,account,purpose,enabled,last_sync AS last_success,issue<>'' AS error,more FROM mail_accounts WHERE site=?").bind(site),
      mail.prepare("SELECT a.account,h.box,h.folder,h.uid,h.date,h.subject,h.sender AS from_addr,h.recipient AS to_addr,h.mid,h.unread,"+
        "json_extract(a.cursors,'$.'||h.folder||'.validity') AS epoch,json_extract(f.facts,'$.email') AS contact,json_extract(f.facts,'$.refs') AS refs,"+
        "a.purpose='customer' AS customerBox,t.batch IS NOT NULL AS nonLead,json_extract(e.fields,'$.stage') AS manual,"+
        "json_extract(f.facts,'$.stage') AS stage,json_extract(f.facts,'$.override') AS override,"+
        "json_extract(f.facts,'$.triage.decision') AS verdict,json_extract(f.facts,'$.evidence') AS evidence,"+
        "json_extract(f.facts,'$.newRequest') AS newRequest,json_extract(f.facts,'$.bodyModel') AS model,"+
        "json_extract(f.facts,'$.ambiguousRefs') AS ambiguousRefs,json_extract(f.facts,'$.parent') AS parent,"+
        "EXISTS(SELECT 1 FROM mail_register_trash r WHERE r.box=f.box AND r.folder=f.folder AND r.uid=f.uid) AS hidden,"+
        "json_extract(f.facts,'$.orderConflict') AS orderConflict,json_extract(f.facts,'$.orderRef') AS orderRef"+factDetails+
        " FROM mail_headers h JOIN mail_accounts a ON a.id=h.box LEFT JOIN mail_facts f ON a.purpose='customer' AND f.site=a.site "+
        "AND f.box=h.box AND f.folder=h.folder AND f.uid=h.uid LEFT JOIN mail_edits e ON e.site=f.site AND e.contact=f.contact "+
        "LEFT JOIN mail_trash t ON t.site=f.site AND t.box=f.box AND t.folder=f.folder AND t.uid=f.uid WHERE a.site=?").bind(site),
      mail.prepare("SELECT a.account,m.box,'sent' AS folder,m.id AS uid,strftime('%Y-%m-%dT%H:%M:%fZ',m.changed/1000.0,'unixepoch') AS date,"+
        "json_extract(m.content,'$.subject') AS subject,a.account AS from_addr,"+
        "(SELECT group_concat(value,', ') FROM json_each(m.content,'$.to')) AS to_addr,m.mid,json_array(json_extract(m.content,'$.parent')) AS refs,0 AS unread,'outbox' AS epoch "+
        "FROM mail_outbox m JOIN mail_accounts a ON a.id=m.box AND a.site=m.site WHERE m.site=? AND m.status='accepted'").bind(site)
    ]),
    orderLinks(env.CRM,site,orders)
  ]);
  const [legacyBoxes,legacy,events,changes,stops,scheduled,records=[],stages=[],sales=[]]=archive.map(r=>r.results);
  const indexed=online[1].results.map(({customerBox,manual,override,verdict,evidence,hidden,newRequest,model,ambiguousRefs,parent,...m})=>{
    if(!customerBox)return m;
    const f=m.stage&&{stage:m.stage,override,evidence,triage:verdict&&{decision:verdict}};
    const state=disposition(f,manual,m.folder);
    if(state==='nonlead')m.nonLead=true;
    else if(m.folder==='inbox'&&state!=='lead'){
      m.hold=true;
      if(!hidden&&(override||verdict))m.awaitingReview=true;
    }
    else if(m.stage==='review'&&m.folder==='inbox')m.stage='inquiry';
    if(m.folder==='inbox'&&!m.nonLead){
      const topicModels=model?mailModels(m.subject):[];
      if(newRequest||topicModels.length&&mailModels(model).some(x=>!topicModels.includes(x)))m.separate=true;
      else if(!ambiguousRefs&&!m.orderConflict)m.parent=parent;
    }
    return m;
  });
  const data=ledger(site,{overview,legacyBoxes,legacy,events,records,stages,sales,changes,stops,scheduled,links,
    boxes:online[0].results,cloud:[...online[2].results,...indexed]});
  if(pipeline){
    data.orders={};
    for(const t of data.threads){
      if(t.closed&&t.stage==='won'&&orders[t.deal_id])data.orders[t.deal_id]=orders[t.deal_id];
    }
  }
  return data;
}
function validate(item,body,labels){
  if(body.action==='trash'||body.action==='restore'){
    check(item.purpose==='customer'&&!item.second,'只可处理没有待发开发信的客户往来。',409);
    check(!!item.trashed===(body.action==='restore'),'往来状态已变更，请刷新后核对。',409);
    return {};
  }
  check(!item.trashed,'请先从业务进展回收站恢复这条往来。',409);
  const {action,kind}=body,fields={note:text(body.note??'',2000)};
  if(action==='purpose'){
    check(['auto','editor','prospect','customer','ignore'].includes(body.purpose),'请核对往来用途。');
    fields.purpose=body.purpose;
  }else if(action==='outreach'){
    check(['editor','prospect'].includes(kind)&&item.purpose===kind,'业务用途不匹配。');
    fields.kind=kind;
    check(body.stage===''||Object.hasOwn(labels[kind],body.stage),'请选择有效阶段。');
    fields.stage=body.stage;
    if(kind==='editor'){
      for(const k of ['draft_date','submitted_date','live_date'])fields[k]=date(body[k]??'');
      check(['','pending','passed','revise','rejected'].includes(body.approval??''),'请核对审批状态。');
      fields.approval=body.approval||'';fields.url=text(body.url??'',2048);
      if(fields.url){
        let url;
        try{url=new URL(fields.url);}catch{}
        check(url&&['http:','https:'].includes(url.protocol)&&!url.username&&!url.password,'请填写完整的网页链接。');
      }
    }
  }else if(action==='stage'){
    check(item.purpose==='customer'&&(body.stage===''||Object.hasOwn(labels.customer,body.stage)),'请核对询盘阶段和用途。');
    fields.stage=body.stage;
  }else if(action==='followed'||action==='schedule'){
    check(!['blocked','closed'].includes(item.status),'本条已暂停或不应联系。',409);
    fields.next_date=date(body.next_date??'');
    check(action!=='schedule'||fields.next_date,'请选择下次跟进日期。');
  }else check(['replied','close','reopen'].includes(action),'请选择已有操作。');
  return fields;
}
async function save(env,body){
  const {site,account,thread,version,anchor,action}=body;
  if(action==='addStage'){
    const label=text(body.label,32);
    check(label&&['editor','prospect'].includes(body.kind),'请输入有效的阶段名称。');
    check(!Object.values(stages[body.kind]).includes(label),'已有同名阶段。',409);
    const pending=await env.DB.prepare("INSERT INTO biz_outreach_stages(site,kind,code,label) SELECT ?,?,?,? WHERE NOT EXISTS "+
      "(SELECT 1 FROM biz_outreach_stages WHERE site=? AND kind=? AND label=? COLLATE NOCASE)")
      .bind(site,body.kind,'custom-'+crypto.randomUUID(),label,site,body.kind,label).run();
    check(pending.meta.changes===1,'已有同名阶段。',409);
    return;
  }
  check(typeof account==='string'&&typeof thread==='string'&&Number.isSafeInteger(version));
  const data=await read(env,site);
  const item=data.threads.find(t=>t.thread===thread&&t.account===account);
  check(item,'找不到当前品牌和邮箱下的往来。',404);
  const stale='往来或进度已更新，请刷新后重新核对。';
  check(version===item.version&&anchor===item.anchor,stale,409);
  check(!item.closed,'关联询盘已结束。请先在 CRM 核对询盘阶段。',409);
  const fields=validate(item,body,data.stages);
  const saved=await env.DB.prepare('INSERT INTO biz_changes(site,account,thread,previous,anchor,action,fields,at) VALUES(?,?,?,?,?,?,?,?) '+
    'ON CONFLICT(site,account,thread,previous) DO NOTHING').bind(site,account,thread,version,String(anchor),action,JSON.stringify(fields),local(Date.now())).run();
  check(saved.meta.changes===1,stale,409);
}
export async function business(req,url,env,safe,bounded,ctx){
  const path=url.pathname,headers={...safe,'Cache-Control':'private, no-store'};
  const asset=pages.has(path)?[html,'text/html']:assets.get(path);
  if(asset){
    if(!['GET','HEAD'].includes(req.method))return new Response(null,{status:405,headers});
    return new Response(req.method==='HEAD'?null:asset[0],{headers:{...headers,'Content-Type':asset[1]+'; charset=utf-8'}});
  }
  if(path!=='/api/business')return null;
  const json=(value,status=200)=>Response.json(value,{headers,status});
  try{
    const get=req.method==='GET';
    check(get||req.method==='POST','不支持此操作。',405);
    let body;
    if(get){
      check(url.searchParams.getAll('site').length===1,'请选择单个品牌。');
      body={site:url.searchParams.get('site')};
    }else{
      check(!url.search&&req.headers.get('origin')===url.origin&&req.headers.get('x-exportcrm')==='1'&&
        req.headers.get('content-type')?.startsWith('application/json'),'请从工作台提交。',403);
      try{body=JSON.parse(new TextDecoder().decode(await bounded(req,24576)));}catch{return json({error:'请核对提交内容大小。'},400);}
    }
    check(['orbit','meadow'].includes(body?.site),'请选择支持业务邮件的品牌。');
    if(get)return json(await read(env,body.site,false,url.searchParams.get('view')==='pipeline'));
    await save(env,body);
    return json({ok:true,site:body.site});
  }catch(error){
    return error.businessStatus?json({error:error.message},error.businessStatus):json({error:'云端业务数据暂时无法读取，请刷新核对。'},503);
  }
}
