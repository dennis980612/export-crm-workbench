import {mailContacts} from '../cloudmail/signals.mjs';
import {saveMailCRM} from '../crm/model.mjs';

function check(value,message,status=400){
  if(!value)throw Object.assign(Error(message),{publicStatus:status});
}
const lower=s=>String(s||'').trim().toLowerCase();
const normalize=s=>lower(s).normalize('NFKC').replace(/\s+/g,' ');

// Never use the sender's display name, domain or subject as a customer key.
export async function mailCRM(env,input,directory){
  const {site,mode,box,folder,uid,mid,date}=input;
  check(['orbit','meadow'].includes(site)&&['customer','new','attach'].includes(mode),'请核对品牌及操作。');
  check(typeof box==='string'&&box&&['inbox','sent'].includes(folder)&&Number.isSafeInteger(uid)&&uid>0&&
    typeof mid==='string'&&typeof date==='string','邮件编号不完整，请刷新邮箱。');
  const message=await env.MAIL_DB.prepare(
    "SELECT h.subject,h.sender,h.recipient,a.account,a.enabled,a.purpose,f.facts,e.fields,t.batch FROM mail_headers h "+
    "JOIN mail_accounts a ON a.id=h.box LEFT JOIN mail_facts f ON f.site=a.site AND f.box=h.box AND f.folder=h.folder AND f.uid=h.uid "+
    "LEFT JOIN mail_edits e ON e.site=f.site AND e.contact=f.contact LEFT JOIN mail_trash t ON t.site=f.site AND t.box=f.box AND t.folder=f.folder AND t.uid=f.uid "+
    "WHERE a.site=? AND h.box=? AND h.folder=? AND h.uid=? AND h.mid=? AND h.date=?")
    .bind(site,box,folder,uid,mid,date).first();
  check(message&&message.enabled,'邮件已变化、邮箱已暂停或不属于当前品牌，请刷新后核对。',409);
  check(!message.batch,'此线索已移入回收站，请先在客户登记表恢复。',409);
  const facts={...JSON.parse(message.facts||'{}'),...JSON.parse(message.fields||'{}')};
  check(!facts.formSite||facts.formSite===site,'官网表单与当前品牌不一致，请先在客户登记表核对。',409);
  const source=folder==='inbox'?message.sender:message.recipient;
  const emails=mailContacts(source,message.account);
  const formEmail=lower(facts.email);
  if(folder==='inbox'&&formEmail&&mailContacts(formEmail,message.account).includes(formEmail)&&
    (facts.formSite===site||message.fields)){
    emails.splice(0,emails.length,formEmail);
  }
  check(emails.length,'未找到可核实的外部客户邮箱。官网表单请先在客户登记表完成识别并核对客户邮箱。');
  const email=lower(input.email)||(emails.length===1?emails[0]:'');
  if(!email&&!input.confirmed)return {site,emails};
  check(emails.includes(email),'请选择这封邮件的客户邮箱。');
  // Without an Internet Message-ID, pin this indexed copy only.
  const reference=mid||JSON.stringify([box,folder,uid,date]);
  const db=env.CRM;
  const [v,people,refs,projects]=await db.batch([
    db.prepare('SELECT revision FROM crm_versions WHERE site=?').bind(site),
    db.prepare("SELECT c.id,c.name,c.company,c.email,t.removed FROM crm_customers c LEFT JOIN crm_record_trash t ON t.site=c.site AND t.kind='customer' AND t.record_id=c.id WHERE c.site=? AND lower(trim(c.email))=? LIMIT 2").bind(site,email),
    ...mode==='customer'?[]:[
    db.prepare('SELECT deal_id FROM crm_deal_mail_refs WHERE site=? AND mid=? AND email=?').bind(site,reference,email),
    db.prepare('SELECT d.id,d.title,d.stage,d.customer_id,c.name,c.company,o.number,'+
      'EXISTS(SELECT 1 FROM crm_deal_contacts p JOIN crm_customers u ON u.site=p.site AND u.id=p.customer_id '+
      'WHERE p.site=d.site AND p.deal_id=d.id AND lower(trim(u.email))=?) AS participant '+
      'FROM crm_active_deals d JOIN crm_customers c ON c.site=d.site AND c.id=d.customer_id '+
      'LEFT JOIN crm_orders o ON o.site=d.site AND o.deal_id=d.id WHERE d.site=? ORDER BY d.id DESC').bind(email,site)]
  ]);
  check(people.results.length<=1,'匹配到多位同邮箱联系人，请先在客户档案核对。',409);
  const revision=v.results[0].revision,known=people.results[0];
  check(!known?.removed,'该联系人在 CRM 回收站中，请先恢复，避免重复登记。',409);
  if(mode==='customer'&&known)return {site,emails,email,existing:true,customer_id:known.id,contact:known};
  const deals=(projects?.results||[]).map(({participant,...d})=>({...d,member:!!participant||known?.id===d.customer_id}));
  let linked=refs?.results[0]?.deal_id;
  if(!linked&&mode!=='customer'&&known&&message.facts&&message.purpose==='customer'&&formEmail===email){
    const sources={thread:new Map()};
    const {threads}=await directory(env,site,'',sources);
    const current=threads.find(t=>sources.thread.get(t.id)?.some(m=>m.box===box&&m.uid===uid&&m.folder===folder&&m.mid===mid));
    linked=current?.deal_id;
  }
  if(mode!=='customer'&&linked){
    const target=deals.find(d=>d.id===linked);
    check(target,'原询盘已移入回收站，请到「客户与询盘 → 询盘回收站」恢复后再操作。',409);
    return {site,emails,email,existing:true,deal_id:target.id,title:target.title};
  }
  if(!input.confirmed){
    const profile=formEmail===email?facts:{};
    const display=emails.length===1&&emails[0]===lower(source.match(/<([^<>]+)>/)?.[1])?source.split('<')[0].trim().replace(/^"|"$/g,''):'';
    return {site,email,emails,revision,known:!!known,contact:known||{email,name:profile.name||display,
      company:profile.company||'',phone:profile.phone||'',country:profile.country||''},
      deals:mode==='attach'?deals:mode==='new'?deals.filter(d=>d.member):[],title:message.subject.slice(0,255),purpose:message.purpose};
  }
  check(input.confirmed===true&&input.revision===revision&&input.customer_id===(known?.id||null),'客户或询盘已更新，请重新打开邮件核对。',409);
  let target;
  if(mode==='attach'){
    target=deals.find(d=>d.id===input.deal_id);
    check(target,'请选择本品牌的有效询盘。');
    check(target.member||input.addContact===true,'请先确认将此联系人添加到询盘。');
  }
  if(mode==='new'){
    const duplicate=deals.find(d=>d.member&&normalize(d.title)===normalize(input.title));
    check(!duplicate||input.separate===true,'该客户已有同名询盘，请核对是否为独立需求。',409);
  }
  const result=await saveMailCRM(db,site,input,{email,mid:reference},known,target);
  return {site,email,...result};
}
