export const local=(ms=Date.now())=>new Date(ms+28800000).toISOString().slice(0,19).replace('T',' ');
export function check(ok,message='请核对表单内容。',status=400){
  if(!ok)throw Object.assign(Error(message),{publicStatus:status});
}
export const changed='记录或预览已变化，请刷新后重新核对。';
export const validId=n=>Number.isSafeInteger(n)&&n>0;
export function field(value,max,required=false,multi=false){
  check(typeof value==='string'&&value.length<=max&&!(multi?/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/:/[\x00-\x1f\x7f]/).test(value)&&
    (!required||value.trim()),'请核对必填项及长度，单行字段不能换行。');
  return multi?value:value.trim();
}
export const validEmail=v=>typeof v==='string'&&v.length<=254&&!v.startsWith('.')&&!v.includes('..')&&!v.includes('.@')&&
  /^[a-z0-9._%+-]{1,64}@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(v);
import {ownedAddress as own} from '../core/identity.mjs';
export {own};
export async function digest(input){
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(input)));
  return btoa(String.fromCharCode(...new Uint8Array(bytes)));
}
// Only opaque, expiring approval data is retained. A new preview replaces the old one.
export async function preview(db,site,kind,hash,delays=[]){
  const token=crypto.randomUUID();
  await db.prepare('INSERT OR REPLACE INTO dev_previews(site,kind,token,digest,delays,expires) VALUES(?,?,?,?,?,?)')
    .bind(site,kind,token,hash,JSON.stringify(delays),Date.now()+600000).run();
  return token;
}
export async function approval(db,site,kind,input){
  check(input.confirmed===true&&typeof input.token==='string','请预览后明确确认。');
  const row=await db.prepare('SELECT digest,delays FROM dev_previews WHERE site=? AND kind=? AND token=? AND expires>?')
    .bind(site,kind,input.token,Date.now()).first();
  check(row,changed,409);
  return row;
}
export const consume=(db,site,kind,token)=>db.prepare('DELETE FROM dev_previews WHERE site=? AND kind=? AND token=?').bind(site,kind,token);

export async function stopContact(db,emails){
  const addresses=JSON.stringify(emails);
  await db.batch([
    db.prepare('INSERT OR IGNORE INTO dev_do_not_contact(email,created) SELECT value,? FROM json_each(?)').bind(local(),addresses),
    db.prepare("UPDATE dev_deliveries SET state='skipped',note='已列为不再联系' WHERE email IN (SELECT value FROM json_each(?)) AND state='queued'").bind(addresses),
    finish(db)
  ]);
}
export const finish=db=>db.prepare("UPDATE dev_campaigns SET state='done' WHERE approved=1 AND state IN ('active','paused','pending') AND lease='' "+
  "AND NOT EXISTS(SELECT 1 FROM dev_deliveries WHERE campaign=dev_campaigns.id AND state IN ('queued','sending','unknown'))");

// Keep both brands' explicit stop list effective even for addresses added to later campaigns.
export const historicalStop="folder='inbox' AND (category='bounce' OR instr(lower(subject),'unsubscribe') OR instr(lower(subject),'remove me') OR instr(subject,'退订') OR instr(subject,'请勿联系'))";
export const inboxStop="h.folder='inbox' AND (instr(lower(h.subject),'unsubscribe') OR instr(lower(h.subject),'remove me') OR instr(lower(h.subject),'do not contact') OR instr(h.subject,'退订') OR instr(h.subject,'请勿联系'))";
// SEARCH and instr only identify candidates. A mailbox can be a suffix of another mailbox.
export function headerAddresses(header){
  return header.toLowerCase().replace(/"(?:[^"\\]|\\.)*"\s*(?=<)/g,'').match(/[a-z0-9.!#$%&'*+/=?^_\x60{|}~-]+@[a-z0-9.-]+\.[a-z]{2,63}\b/g)||[];
}
export async function exclusions(env,site){
  const [blocked,history,accounts,mail,legacy,localBoxes]=await Promise.all([
    env.DB.prepare('SELECT email FROM dev_do_not_contact').all(),
    env.DB.prepare("SELECT DISTINCT d.email,d.state FROM dev_deliveries d JOIN dev_campaigns c ON c.id=d.campaign WHERE c.site=? AND d.state IN ('sent','queued','unknown','sending')").bind(site).all(),
    env.MAIL_DB.prepare('SELECT account FROM mail_accounts').all(),
    env.MAIL_DB.prepare("SELECT DISTINCT CASE WHEN h.folder='inbox' THEN h.sender ELSE h.recipient END AS peer,("+inboxStop+") AS stopped FROM mail_headers h JOIN mail_accounts a ON a.id=h.box WHERE a.site=? OR ("+inboxStop+")").bind(site).all(),
    env.DB.prepare("SELECT DISTINCT peer,CASE WHEN folder='inbox' THEN from_addr ELSE to_addr END AS counterpart,("+historicalStop+") AS stopped FROM biz_letters WHERE site=? OR ("+historicalStop+")").bind(site).all(),
    env.DB.prepare('SELECT account FROM biz_mailboxes').all()
  ]);
  const reasons=new Map();
  for(const {peer,counterpart='',stopped} of [...mail.results,...legacy.results]){
    for(const match of headerAddresses(peer+' '+counterpart)){
      if(stopped||!reasons.has(match))reasons.set(match,stopped?'退订或退信记录':'本品牌已有邮件往来');
    }
  }
  for(const {email,state} of history.results)reasons.set(email.toLowerCase(),state==='sent'?'服务器已接受':state==='queued'?'已有排程':'提交结果待核实');
  for(const {account} of [...accounts.results,...localBoxes.results])reasons.set(account.toLowerCase(),'发件账号');
  for(const {email} of blocked.results)reasons.set(email.toLowerCase(),'已列为不再联系');
  return email=>own(email)?'自有邮箱':reasons.get(email.toLowerCase())||'';
}
