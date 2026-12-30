// A purchase order is scoped to a brand and a verified participant, never a whole domain.
export function orderRefs(text){
  const refs=new Set(),s=String(text||'').normalize('NFKC').toUpperCase();
  const labels=/(?:\b(?:PURCHASE[ \t]+ORDER|P\.?O\.?|ORDER)\b|采购订单|采购单|订单号?)[ \t]*(?:\([ \t]*)?(?:(?:NO\.?|NUMBER|REF(?:ERENCE)?\.?|编号|号)[ \t]*)?(?:[:#-][ \t]*){0,2}([A-Z0-9][A-Z0-9_/-]{3,39})(?![A-Z0-9_/-])/g;
  for(const [,id] of s.matchAll(labels)){
    if(!/\d{3}/.test(id)||/^(?:PI[-_/]|INV[-_/]|20\d\d[-/]\d\d[-/]\d\d)/.test(id))continue;
    refs.add(id);
  }
  for(const [id] of s.matchAll(/\bP\d{5,10}\b/g))refs.add(id);
  return [...refs];
}
const normalize=email=>String(email||'').trim().toLowerCase();
const scoped=(email,value)=>normalize(email)+'\n'+value;
// The parser reads "PO-778899" as "778899". Keep both spellings in one collision domain.
const orderKey=ref=>ref.normalize('NFKC').trim().toUpperCase().replace(/^PO[ #:.-]+(?=[A-Z0-9][A-Z0-9_/-]{3,39}$)/,'');
function index(map,key,deal){
  if(!map.has(key))map.set(key,deal);
  else if(map.get(key)?.id!==deal.id)map.set(key,null);
}
export async function orderLinks(db,site,orders=null){
  if(!['orbit','meadow'].includes(site))throw Error('Invalid site');
  const [participants,verified,trash,removed]=await db.batch([db.prepare(
    "WITH people AS (SELECT site,id AS deal_id,customer_id FROM crm_deals WHERE site=?1 UNION "+
    "SELECT site,deal_id,customer_id FROM crm_deal_contacts WHERE site=?1) "+
    "SELECT d.id,d.stage,d.title,d.due,d.next_step,d.customer_id,t.thread_id,c.email,b.removed,o.number,"+
    "coalesce(json_extract(d.specs,'$.coding'),json_extract(d.specs,'$.alloy'),'') AS model_spec,"+
    (orders?"c.id AS person,c.name,c.company,":"")+
    "coalesce(json_extract(d.specs,'$.qty'),json_extract(d.specs,'$.first_qty'),'') AS quantity "+
    "FROM people p JOIN crm_deals d ON d.site=p.site AND d.id=p.deal_id "+
    "JOIN crm_customers c ON c.site=p.site AND c.id=p.customer_id "+
    "LEFT JOIN crm_orders o ON o.site=d.site AND o.deal_id=d.id "+
    "LEFT JOIN crm_deal_threads t ON t.site=d.site AND t.deal_id=d.id "+
    "LEFT JOIN crm_deal_trash b ON b.site=d.site AND b.deal_id=d.id "+
    "WHERE d.site=?1").bind(site),
    db.prepare('SELECT deal_id,email,mid,order_ref FROM crm_deal_mail_refs WHERE site=?').bind(site),
    db.prepare('SELECT messages FROM crm_deal_trash WHERE site=?').bind(site),
    db.prepare("SELECT c.email FROM crm_record_trash r JOIN crm_customers c ON c.site=r.site AND c.id=r.record_id WHERE r.site=? AND r.kind='customer' AND c.email<>''").bind(site)]);
  const archivedEmails=new Set(removed.results.map(r=>normalize(r.email)));
  const muted=new Set(trash.results.flatMap(r=>JSON.parse(r.messages)));
  const closed=new Set(),threads=new Map(),byMid=new Map(),byOrder=new Map(),byDeal=new Map();
  const formal=new Set();
  for(const {email,thread_id,person,name,company,model_spec,number,...info} of participants.results){
    if(orders&&!info.removed&&info.stage==='won'&&!archivedEmails.has(normalize(email))){
      const order=orders[info.id]??={id:info.id,customer_id:info.customer_id,title:info.title,contacts:[]};
      if(person===info.customer_id)order.company=company;
      order.contacts.push({id:person,name,email});
    }
    if(!byDeal.has(info.id))byDeal.set(info.id,{deal:info,model_spec,emails:new Set(),refs:new Set(orderRefs(info.title))});
    const {deal,emails,refs}=byDeal.get(info.id);
    if(number){
      const key=number.normalize('NFKC').trim().toUpperCase();
      formal.add(key);
      refs.add(key);
    }
    if(thread_id)threads.set(thread_id,deal);
    if(deal.removed||deal.stage==='won'||deal.stage==='lost')closed.add(deal.id);
    if(email)emails.add(normalize(email));
  }
  // A manually verified ERP forwarding address only identifies the exact message.
  for(const {deal_id,email,mid,order_ref} of verified.results){
    const entry=byDeal.get(deal_id);
    if(!entry||!email||!mid)continue;
    if(entry.deal.removed)muted.add(mid);
    index(byMid,scoped(email,mid),entry.deal);
    if(order_ref&&entry.emails.has(normalize(email)))entry.refs.add(order_ref.toUpperCase());
  }
  for(const {deal,emails,refs} of byDeal.values()){
    for(const email of emails)for(const ref of refs)index(byOrder,scoped(email,orderKey(ref)),deal);
  }
  const byNumber=(email,ref)=>byOrder.get(scoped(email,orderKey(ref)))||null;
  function references(text){
    const numbers=new Set(orderRefs(text));
    const title=String(text||'').normalize('NFKC').toUpperCase();
    // Accept an unlabelled code only as a whole, known identifier. A quantity isn't a PO.
    for(const [token] of title.matchAll(/[A-Z0-9_/-]+/g)){
      if(!formal.has(token)||!/\d{3}/.test(token)||token.length<5)continue;
      if(/^\d+$/.test(token)&&title.trim()!==token)continue;
      if(!orderRefs(token).some(alias=>numbers.has(alias)))numbers.add(token);
    }
    return [...numbers];
  }
  function match(email,text,mid='',refs=[]){
    if(!email)return null;
    const exact=mid&&byMid.get(scoped(email,mid));
    if(exact)return exact;
    const numbers=references(text);
    if(numbers.length)return numbers.length===1?byNumber(email,numbers[0]):null;
    if(!/payment|remittance|paid|shipment|dispatch|delivery|付款|收款|发货|汇款/i.test(text)||/new (?:order|inquiry)|RFQ|新订单|新询盘/i.test(text))return null;
    const targets=new Set(refs.map(id=>byMid.get(scoped(email,id))).filter(d=>d&&byDeal.get(d.id).emails.has(normalize(email))));
    return targets.size===1?[...targets][0]:null;
  }
  // A live, manually verified link takes precedence over an inferred conversation.
  if(muted.size)for(const r of verified.results)if(!byDeal.get(r.deal_id)?.deal.removed)muted.delete(r.mid);
  return {closed,threads,match,references,byNumber,muted,archivedEmails,byDeal,verified:verified.results,deal:id=>byDeal.get(id)?.deal||null};
}
