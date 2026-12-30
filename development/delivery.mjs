import {crypt} from '../cloudmail/route.mjs';
import {validEmail,own,local,check,finish,stopContact,historicalStop,inboxStop,headerAddresses} from './common.mjs';
import {randomDelay,render,sender,slot,messageId} from './plans.mjs';
import {priorContact,submit} from './transport.mjs';

const timeout='发送结果不明，已暂停。请先核对发件箱，不能重复提交。';
const invalid='邮箱、回复或投递状态无法核实，已暂停。请检查专用邮箱后再恢复。';
const mailId=/^<[a-f0-9-]+@[a-z0-9.-]+>$/;
const permitted="approved=1 AND state='active' AND box<>''";
const duplicate="SELECT 1 FROM dev_deliveries d JOIN dev_campaigns c ON c.id=d.campaign WHERE c.site=? AND d.email=? "+
  "AND d.id<>? AND d.mid<>? AND d.state IN ('sent','queued','sending','unknown')";
const stop="SELECT 1 FROM dev_do_not_contact WHERE email=?";

async function verifyBox(env,b){
  const box=await sender(env,b.site,b.account);
  check(box.id===b.box&&box.updated===b.box_updated);
  return box;
}
// The mailto unsubscribe link sets this exact subject. Only use the actual From
// mailbox, never a second address inside a display name or a quoted message.
async function collectStops(env){
  const found=await env.MAIL_DB.prepare("SELECT DISTINCT sender FROM mail_headers WHERE folder='inbox' "+
    "AND box IN (SELECT id FROM mail_accounts WHERE purpose='prospect') "+
    "AND lower(trim(subject)) IN ('unsubscribe','remove me','do not contact','退订','取消订阅','请勿联系')").all();
  const addresses=new Set();
  for(const {sender} of found.results){
    const email=(sender.match(/^[^<>]*<([^<>]+)>\s*$/)?.[1]||sender).trim().toLowerCase();
    if(validEmail(email)&&!own(email))addresses.add(email);
  }
  if(addresses.size)await stopContact(env.DB,[...addresses]);
}
async function hasHistory(env,b,p){
  const db=env.MAIL_DB;
  if(await db.prepare('SELECT 1 FROM mail_accounts WHERE account=?').bind(p.email).first())return true;
  if(await db.prepare("SELECT 1 FROM mail_outbox WHERE site=?1 AND status IN ('accepted','unknown','scheduled','sending','transmitting') "+
    "AND (EXISTS(SELECT 1 FROM json_each(content,'$.to') WHERE lower(value)=?2) "+
    "OR EXISTS(SELECT 1 FROM json_each(content,'$.cc') WHERE lower(value)=?2) "+
    "OR EXISTS(SELECT 1 FROM json_each(content,'$.bcc') WHERE lower(value)=?2)) LIMIT 1")
    .bind(b.site,p.email).first())return true;
  const matches=({peer,counterpart=''})=>headerAddresses(peer+' '+counterpart).includes(p.email);
  const archived=await env.DB.prepare("SELECT DISTINCT peer,CASE WHEN folder='inbox' THEN from_addr ELSE to_addr END AS counterpart "+
    "FROM biz_letters WHERE ((site=? AND NOT (folder='sent' AND account=? AND mid<>'' AND lower(mid)=?)) OR ("+
    historicalStop+")) AND (instr(lower(peer),?) OR instr(lower(counterpart),?)) "+
    "UNION ALL SELECT account,'' FROM biz_mailboxes WHERE lower(account)=?").bind(b.site,b.account,p.parent_mid,p.email,p.email,p.email).all();
  if(archived.results.some(matches))return true;
  const old=await db.prepare("SELECT DISTINCT CASE WHEN h.folder='inbox' THEN h.sender ELSE h.recipient END AS peer FROM mail_headers h JOIN mail_accounts a ON a.id=h.box WHERE "+
    "((a.site=? AND NOT (h.folder='sent' AND h.box=? AND h.mid=? AND h.mid<>'')) OR ("+inboxStop+")) AND instr(lower(peer),?)")
    .bind(b.site,b.box,p.parent_mid,p.email).all();
  if(old.results.some(matches))return true;
  if(!p.parent_mid)return false;
  // A human follow-up, reply, date or pause overrides the automatic second message.
  const source=await db.prepare("SELECT h.uid,json_extract(a.cursors,'$.sent.validity') AS epoch FROM mail_headers h JOIN mail_accounts a ON a.id=h.box "+
    "WHERE h.box=? AND h.folder='sent' AND lower(h.mid)=?").bind(b.box,p.parent_mid).first();
  const anchor=source?'cloud:'+b.box+':sent:'+(source.epoch||'')+':'+source.uid:'';
  const manual=await env.DB.prepare("SELECT 1 FROM biz_changes c LEFT JOIN biz_letters l ON l.site=c.site AND l.account=c.account AND l.id=c.anchor "+
    "WHERE c.site=? AND c.account=? AND (c.anchor=? OR lower(l.mid)=? OR instr(lower(c.thread),?)=1) "+
    "AND (c.action IN ('followed','schedule','replied','close','stage','outreach') OR "+
    "(c.action='purpose' AND json_extract(c.fields,'$.purpose') IN ('ignore','editor','customer'))) LIMIT 1")
    .bind(b.site,b.account,anchor,p.parent_mid,'cloud:'+p.email+'\n').first();
  return !!manual;
}
async function dispatch(env,b){
  const db=env.DB,now=Date.now();
  const person=await db.prepare("SELECT * FROM dev_deliveries WHERE campaign=? AND state='queued' AND attempted='' ORDER BY due,id LIMIT 1").bind(b.id).first();
  const unlock=(next=0)=>db.prepare("UPDATE dev_campaigns SET held_until=0,lease='',next_at=? WHERE id=? AND lease=?").bind(next,b.id,b.lease);
  if(!person)return db.batch([unlock(),finish(db)]);
  const p=person;
  const skip=reason=>db.batch([
    db.prepare("UPDATE dev_deliveries SET state='skipped',note=? WHERE id=? AND state='queued'").bind(reason,p.id),
    unlock(),finish(db)
  ]);
  check(validEmail(p.email)&&!own(p.email)&&mailId.test(p.mid));
  if(p.parent_mid){
    check(b.follow_approved===1&&b.follow_days>0&&mailId.test(p.parent_mid));
    const parent=await db.prepare("SELECT attempted FROM dev_deliveries WHERE campaign=? AND email=? AND mid=? AND parent_mid='' AND state='sent'").bind(b.id,p.email,p.parent_mid).first();
    check(parent&&Date.parse(parent.attempted.replace(' ','T')+'+08:00')+b.follow_days*86400000<=now);
  }
  const args=[b.site,p.email,p.id,p.parent_mid];
  if(await db.prepare(stop).bind(p.email).first())return skip('已列为不再联系');
  if(await db.prepare(duplicate).bind(...args).first())return skip('已存在其他发送记录或计划');
  const start=b.start.slice(11),today=local(now).slice(0,10);
  const pacing=await db.prepare("SELECT max(d.attempted) AS last,sum(CASE WHEN substr(d.attempted,1,10)=? THEN 1 ELSE 0 END) AS n "+
    "FROM dev_deliveries d JOIN dev_campaigns c ON c.id=d.campaign WHERE c.account=? AND d.attempted<>''").bind(today,b.account).first();
  const earliest=pacing.last?Date.parse(pacing.last.replace(' ','T')+'+08:00')+p.delay_seconds*1000:now;
  const tomorrow=Date.parse(today+'T'+start+':00+08:00')+86400000;
  const next=slot(Math.max(now,earliest,pacing.n>=b.daily_cap?tomorrow:now),start,b.end_time);
  check(Number.isFinite(next)&&p.delay_seconds>=60);
  if(next>now)return unlock(next).run();
  const sync=await env.MAIL_DB.prepare("SELECT held_until,more,issue FROM mail_accounts WHERE id=? AND site=? AND enabled=1 AND purpose='prospect'").bind(b.box,b.site).first();
  if(sync&&!sync.issue&&(sync.more||sync.held_until>now))return unlock(now+60000).run();
  const box=await verifyBox(env,b);
  if(await hasHistory(env,b,p))return skip('已有往来或人工处理记录');
  const password=await crypt(env,box);
  if(await priorContact(box,password,p))return skip('邮箱中已有往来、回复或退信');
  const email=p.parent_mid?render(b.follow_subject,b.follow_body,p):render(b.subject,b.body,p);
  const accepted=await submit(box,password,p,email,async()=>{
    // Final claim immediately before SMTP DATA. A crash after this transition is
    // uncertain and never retried automatically, even if the Worker lease expires.
    if((await verifyBox(env,b)).held_until>Date.now())return false;
    if(await hasHistory(env,b,p)||slot(Date.now(),start,b.end_time)>Date.now())return false;
    const result=await db.prepare("UPDATE dev_deliveries SET state='sending',attempted=? WHERE id=? AND state='queued' AND attempted='' "+
      "AND EXISTS(SELECT 1 FROM dev_campaigns WHERE id=? AND lease=? AND held_until>? AND "+permitted+") "+
      'AND NOT EXISTS('+stop+') AND NOT EXISTS('+duplicate+')')
      .bind(local(),p.id,b.id,b.lease,Date.now(),p.email,...args).run();
    return result.meta.changes===1;
  });
  if(!accepted)return db.batch([unlock(),finish(db)]);
  const writes=[db.prepare("UPDATE dev_deliveries SET state='sent',note='服务器已接受，送达情况待核实' WHERE id=? AND state='sending'").bind(p.id)];
  if(!p.parent_mid&&b.follow_approved===1&&b.follow_days>0){
    const due=slot(Date.now()+b.follow_days*86400000,start,b.end_time);
    writes.push(db.prepare('INSERT INTO dev_deliveries(campaign,email,name,company,due,mid,parent_mid,delay_seconds) '+
      "SELECT id,?,?,?,?,?,?,? FROM dev_campaigns WHERE id=? AND lease=? AND state IN ('active','paused') AND approved=1 AND follow_approved=1 AND NOT EXISTS("+stop+')')
      .bind(p.email,p.name,p.company,local(due),messageId(b.account),p.mid,randomDelay(b.spacing,b.spacing_max),b.id,b.lease,p.email));
  }
  await db.batch([...writes,unlock(),finish(db)]);
}

export async function runCampaigns(env,ctx){
  if(!env.DB||!env.MAIL_DB||!env.MAIL_MASTER_V1)return;
  const db=env.DB,lease=crypto.randomUUID(),now=Date.now();
  if(Math.floor(now/60000)%15===0)await collectStops(env);
  // Claim at most one due campaign per tick. Imported desktop plans are never approved.
  const b=await db.prepare("UPDATE dev_campaigns SET lease=?,held_until=? WHERE id=(SELECT id FROM dev_campaigns WHERE "+permitted+
    " AND held_until<=? AND next_at<=? AND EXISTS(SELECT 1 FROM dev_deliveries WHERE campaign=dev_campaigns.id AND "+
    "(state IN ('sending','unknown') OR (state='queued' AND due<=?))) ORDER BY next_at,created,id LIMIT 1) RETURNING *")
    .bind(lease,now+120000,now,now,local(now)).first();
  if(!b)return;
  try{
    const uncertain=await db.prepare("SELECT 1 FROM dev_deliveries WHERE campaign=? AND state IN ('sending','unknown')").bind(b.id).first();
    check(!uncertain);
    await dispatch(env,b);
  }catch{
    await db.batch([
      db.prepare("UPDATE dev_deliveries SET state='unknown',note=? WHERE campaign=? AND state='sending' AND EXISTS(SELECT 1 FROM dev_campaigns WHERE id=? AND lease=?)").bind(timeout,b.id,b.id,lease),
      db.prepare("UPDATE dev_campaigns SET state=CASE WHEN state='active' THEN 'paused' ELSE state END,lease='',held_until=0,"+
        "note=CASE WHEN EXISTS(SELECT 1 FROM dev_deliveries WHERE campaign=? AND state='unknown') THEN ? ELSE ? END WHERE id=? AND lease=?")
        .bind(b.id,timeout,invalid,b.id,lease)
    ]);
  }
}
