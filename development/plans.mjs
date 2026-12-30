import {check,changed,validId,validEmail,field,local,digest,preview,approval,consume,exclusions,stopContact,finish} from './common.mjs';
import {parseList} from './book.mjs';

const day=86400000;
const whole=(v,min,max)=>Number.isInteger(v)&&v>=min&&v<=max;
const revision=v=>whole(v,0,Number.MAX_SAFE_INTEGER);
const senderScope="site=? AND purpose='prospect' AND enabled=1 AND started=1 AND last_sync<>'' AND issue='' AND more=0";
export async function sender(env,site,account){
  check(validEmail(account),'请选择已同步的客户开发专用邮箱。');
  const box=await env.MAIL_DB.prepare('SELECT * FROM mail_accounts WHERE '+senderScope+' AND account=?').bind(site,account).first();
  check(box&&box.account===account&&env.MAIL_MASTER_V1,'仅可使用本品牌已启用、完成同步的客户开发专用邮箱。',409);
  return box;
}

export function render(subject,body,person){
  const fill=s=>s.replace(/\{\{ *(name|email|company) *\}\}/g,(_,k)=>{
    check(person[k],'部分联系人缺少模板变量对应的资料，请补全姓名或公司。');
    return person[k];
  });
  const result={subject:field(fill(subject),200,true),body:field(fill(body),20000,true,true)};
  check(!/\{\{|\}\}/.test(result.subject+result.body),'仅支持 {{name}}、{{company}}、{{email}} 三个占位符。');
  return result;
}
function message(input,ready=true){
  const wording={subject:field(input.subject,200,ready),body:field(input.body,20000,ready,true),follow_days:input.follow_days??0,
    follow_subject:field(input.follow_subject??'',200),follow_body:field(input.follow_body??'',20000,false,true)};
  if(ready){
    check(whole(wording.follow_days,0,90)&&(wording.follow_days||!wording.follow_subject&&!wording.follow_body),'第二封须设置 1 至 90 天的等待时间。');
    const sample={name:'A',company:'B',email:'a@example.org'};
    render(wording.subject,wording.body,sample);
    if(wording.follow_days)render(wording.follow_subject,wording.follow_body,sample);
  }
  return wording;
}

export async function templates(db,op,input){
  const {site,id}=input;
  if(op==='list'){
    const rows=await db.prepare('SELECT * FROM dev_mail_templates WHERE site=? ORDER BY name').bind(site).all();
    return {site,templates:rows.results};
  }
  check(['create','update','rename','delete'].includes(op));
  const fields={};
  if(op==='create'||op==='rename')fields.name=field(input.name,60,true);
  if(op==='create'||op==='update')Object.assign(fields,message(input));
  const keys=Object.keys(fields);
  if(op==='create'){
    const row=await db.prepare('INSERT OR IGNORE INTO dev_mail_templates(site,'+keys.join(',')+') VALUES(?,?,?,?,?,?,?) RETURNING id')
      .bind(site,...Object.values(fields)).first();
    check(row,'本品牌已有同名模板。',409);return row;
  }
  check(validId(id)&&revision(input.revision)&&(op!=='delete'||input.confirmed===true),'请核对模板并确认操作。');
  const sql=op==='delete'?'DELETE FROM dev_mail_templates':'UPDATE OR IGNORE dev_mail_templates SET '+keys.map(k=>k+'=?').join(',')+',revision=revision+1';
  const result=await db.prepare(sql+' WHERE site=? AND id=? AND revision=?').bind(...Object.values(fields),site,id,input.revision).run();
  check(result.meta.changes===1,'模板已变化或名称重复，请刷新后核对。',409);
  return {id};
}
async function overview(env,site){
  const [boxes,[drafts,plans,rows,stops]]=await Promise.all([
    env.MAIL_DB.prepare('SELECT account FROM mail_accounts WHERE '+senderScope+' ORDER BY account').bind(site).all(),
    env.DB.batch([
      env.DB.prepare('SELECT content,revision FROM dev_campaign_drafts WHERE site=?').bind(site),
      env.DB.prepare("SELECT id,account,subject,start,end_time,spacing,spacing_max,daily_cap,state,created,note,follow_days,follow_subject,approved,"+
        "CASE WHEN state='pending' THEN body END AS body,CASE WHEN state='pending' THEN follow_body END AS follow_body FROM dev_campaigns WHERE site=? ORDER BY created DESC,rowid DESC").bind(site),
      env.DB.prepare("SELECT d.id,d.campaign,d.email,d.name,d.company,d.due,d.state,d.attempted,d.note,d.parent_mid<>'' AS follow FROM dev_deliveries d JOIN dev_campaigns c ON d.campaign=c.id WHERE c.site=? ORDER BY d.id").bind(site),
      env.DB.prepare('SELECT email,created FROM dev_do_not_contact ORDER BY created DESC,email')
    ])
  ]);
  const draft=drafts.results[0],batches=new Map();
  for(const p of plans.results){
    if(!p.approved&&['active','paused','pending'].includes(p.state))p.state='archived';
    batches.set(p.id,{...p,rows:[]});
  }
  for(const r of rows.results)batches.get(r.campaign).rows.push(r);
  return {site,accounts:env.MAIL_MASTER_V1?boxes.results.map(r=>r.account):[],draft:draft?JSON.parse(draft.content):null,
    revision:draft?.revision||0,batches:[...batches.values()],stops:stops.results};
}
async function action(env,input){
  const {site,id,action,delivery_id}=input,db=env.DB;
  if(action==='block'){
    const email=field(input.email,254,true).toLowerCase();
    check(validEmail(email),'请填写有效的邮箱。');
    await stopContact(db,[email]);
    return {message:'已在两个品牌停止联系该邮箱。'};
  }
  check(typeof id==='string'&&['skip','pause','cancel','resume','activate'].includes(action));
  const b=await db.prepare("SELECT * FROM dev_campaigns WHERE site=? AND id=? AND approved=1 AND state IN ('active','paused','pending')").bind(site,id).first();
  check(b,changed,409);
  const writes=[];
  if(action==='skip'){
    check(validId(delivery_id));
    writes.push(db.prepare("UPDATE dev_deliveries SET state='skipped',note='已手动跳过' WHERE campaign=? AND id=? AND state='queued' AND attempted=''").bind(id,delivery_id));
  }else{
    if(action==='activate'){
      check(b.state==='pending'&&input.confirmed===true&&input.enable===true&&validId(input.count)&&
        (!b.follow_days||b.follow_approved&&input.confirm_follow===true),'请先单独核对发送计划及第二封，再确认启用。');
      check(Date.parse(b.start+':00+08:00')>Date.now(),'开始时间已经过期，请取消后重新预览。',409);
      const box=await sender(env,site,b.account);
      check(box.id===b.box&&box.updated===b.box_updated,'专用邮箱已变化，请取消后重新预览。',409);
      writes.push(db.prepare("UPDATE OR IGNORE dev_campaigns SET state='active' WHERE site=? AND id=? AND state='pending' "+
        "AND (SELECT count(*) FROM dev_deliveries WHERE campaign=? AND state='queued')=?").bind(site,id,id,input.count));
    }else if(action==='resume'){
      check(input.confirmed===true&&b.state==='paused','请确认恢复发送。');
      const box=await sender(env,site,b.account);
      check(box.id===b.box,'专用邮箱已更换，请取消原计划后重新核对。',409);
      writes.push(db.prepare("UPDATE dev_campaigns SET state='active',note='',box_updated=? WHERE id=? AND site=? AND state='paused' AND lease='' "+
        "AND NOT EXISTS(SELECT 1 FROM dev_deliveries WHERE campaign=? AND state IN ('sending','unknown'))").bind(box.updated,id,site,id));
    }else if(action==='pause'){
      writes.push(db.prepare("UPDATE dev_campaigns SET state='paused' WHERE id=? AND site=? AND state='active'").bind(id,site));
    }else{
      writes.push(db.prepare("UPDATE dev_campaigns SET state='cancelled' WHERE id=? AND site=? AND state IN ('active','paused','pending')").bind(id,site));
      writes.push(db.prepare("UPDATE dev_deliveries SET state='cancelled' WHERE campaign=? AND state='queued'").bind(id));
    }
  }
  const result=await db.batch([...writes,finish(db)]);
  check(result[0].meta.changes===1,'操作未完成，请核对计划状态及待核实的发送记录。',409);
  return {message:'计划状态已更新。'};
}

export const randomDelay=(lo,hi)=>(lo+Math.floor(Math.random()*(hi-lo+1)))*60;
export const messageId=account=>'<'+crypto.randomUUID()+'@'+account.split('@')[1]+'>';
// All persisted schedule times use Beijing wall time, independent of the browser or Worker locale.
export function slot(at,start,end){
  const stamp=local(at),clock=stamp.slice(11,16);
  if(clock>=start&&clock<end)return at;
  return Date.parse(stamp.slice(0,10)+'T'+start+':00+08:00')+(clock>=end?day:0);
}
async function plan(env,op,input){
  const {site}=input,db=env.DB;
  const payload={site,...message(input,op!=='draft'),account:field(input.account??'',254),recipients:field(input.recipients,500000,false,true),
    start:field(input.start,16),end:field(input.end,5),interval:input.interval,interval_max:input.interval_max??null,
    batch_size:input.batch_size,limit:input.limit};
  if(op==='draft'){
    check(revision(input.revision),changed,409);
    const row=await db.prepare('INSERT INTO dev_campaign_drafts(site,content,revision) VALUES(?,?,1) ON CONFLICT(site) DO UPDATE SET content=excluded.content,'+
      'revision=dev_campaign_drafts.revision+1 WHERE dev_campaign_drafts.revision=? RETURNING revision').bind(site,JSON.stringify(payload),input.revision).first();
    check(row,changed,409);return {...row,message:'草稿已保存到云端，不会自动发送。'};
  }
  const save=op==='schedule';
  const {account,start,end,interval,limit,batch_size,follow_days}=payload;
  const begin=Date.parse(start+':00+08:00'),clock=start.slice(11),upper=payload.interval_max??interval;
  check(begin>Date.now()&&begin<Date.now()+366*day&&local(begin).slice(0,16).replace(' ','T')===start&&
    /^([01]\d|2[0-3]):[0-5]\d$/.test(end)&&end>clock,'请选择未来一年内的北京时间，每日结束时间须晚于开始时间。');
  check(whole(interval,1,1440)&&whole(upper,interval,1440)&&whole(limit,1,500)&&whole(batch_size,1,500),'请核对发送间隔、本批人数和每日上限。');
  const permit=save?await approval(db,site,'plan',input):null;
  if(save)check(account&&input.enable===undefined&&(!follow_days||input.confirm_follow===true),'请分别确认首封和第二封，再单独启用计划。');
  const box=account?await sender(env,site,account):null;
  const parsed=parseList({text:payload.recipients},true),blocked=await exclusions(env,site);
  const rows=[],issues=parsed.issues,delays=permit?JSON.parse(permit.delays):[];
  let cursor=begin,count=0,deferred=0;
  for(const {line,...person} of parsed.rows){
    const reason=blocked(person.email);
    if(reason){issues.push({line,email:person.email,reason});continue;}
    if(rows.length>=batch_size){deferred++;continue;}
    render(payload.subject,payload.body,person);
    if(follow_days)render(payload.follow_subject,payload.follow_body,person);
    if(!permit)delays.push(randomDelay(interval,upper));
    const delay=delays[rows.length];
    check(whole(delay,interval*60,upper*60),changed,409);
    if(rows.length){
      const last=local(cursor).slice(0,10);
      cursor=slot(cursor+delay*1000,clock,end);
      if(count>=limit&&local(cursor).startsWith(last))cursor=Date.parse(last+'T'+clock+':00+08:00')+day;
      if(!local(cursor).startsWith(last))count=0;
    }
    rows.push({...person,due:local(cursor),delay_seconds:delay});count++;
  }
  const hash=await digest([payload,box?.id,box?.updated,rows]);
  if(!save)return {site,rows,issues,deferred,token:await preview(db,site,'plan',hash,delays)};
  check(rows.length&&hash===permit.digest,changed,409);
  const id=crypto.randomUUID();
  const insert=db.prepare('INSERT INTO dev_campaigns(id,site,account,subject,body,start,end_time,spacing,spacing_max,daily_cap,state,created,follow_days,follow_subject,follow_body,box,box_updated,approved,follow_approved) '+
    "SELECT ?,?,?,?,?,?,?,?,?,?,'pending',?,?,?,?,?,?,1,? WHERE EXISTS (SELECT 1 FROM dev_previews WHERE site=? AND kind='plan' AND token=? AND expires>?)")
    .bind(id,site,account,payload.subject,payload.body,start,end,interval,upper,limit,local(),follow_days,payload.follow_subject,payload.follow_body,box.id,box.updated,follow_days?1:0,site,input.token,Date.now());
  const queue=db.prepare("INSERT INTO dev_deliveries(campaign,email,name,company,due,mid,delay_seconds) SELECT ?,json_extract(value,'$.email'),"+
    "json_extract(value,'$.name'),json_extract(value,'$.company'),json_extract(value,'$.due'),json_extract(value,'$.mid'),json_extract(value,'$.delay_seconds') FROM json_each(?)")
    .bind(id,JSON.stringify(rows.map(r=>({...r,mid:messageId(account)}))));
  try{await db.batch([insert,queue,consume(db,site,'plan',input.token)]);}
  catch{check(false,'未能新建计划。请检查该邮箱是否已有未结束的计划，刷新后再试。',409);}
  return {id,message:'已创建 '+rows.length+' 人的待启用计划。请在下方核对并启用，启用前不会发信。'};
}
export function campaigns(env,op,input){
  if(op==='list')return overview(env,input.site);
  if(op==='action')return action(env,input);
  check(['draft','preview','schedule'].includes(op));
  return plan(env,op,input);
}
