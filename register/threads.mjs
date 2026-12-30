import {ownedAddress} from '../core/identity.mjs';
import {factSummary} from '../cloudmail/signals.mjs';
import {orderRefs} from '../crm/order-links.mjs';
// Earlier correspondence can anchor a reply but must not be logged again.
export const mailStart='2000-01-01T00:00:00.000Z';
// Legacy imported records without a scan result keep their original register grouping.
export const managedMail=e=>e.date>=mailStart&&!!e.readStatus;
const ignore=new Set(['excluded','spam','editor','supplier']);
const privateHosts=/^(?:gmail|googlemail|icloud|hotmail|outlook|live|msn|yahoo|aol|protonmail|proton|qq|163|126|foxmail|sina|yeah|gmx|mail|me|mac|yandex)\./;
const normalize=s=>String(s||'').normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' ');
const host=s=>s.split('@')[1];
const subject=s=>normalize(s).replace(/^(?:(?:re|fw|fwd|aw|wg|答复|回复|转发|回覆)(?:\[\d+\])?\s*:\s*)+/,'').trim();
const valid=email=>/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(email)&&!ownedAddress(email)&&
  !/^(?:no[._-]?reply|mailer-daemon|postmaster|bounce|notifications?|do[._-]?not[._-]?reply)[+@.-]/.test(email);
const models=s=>[...new Set(String(s||'').toUpperCase().match(/\b(?:M\d{1,3}|606[13])\b/g)||[])].sort().join('/');
async function digest(s){
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s));
  return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}

// Only an exact original message can anchor a CRM thread without a per-message link.
export function rootThread(site,e){
  const model=(e.bodyModel===undefined?models(e.evidence)||models(e.product):models(e.bodyModel))||models(e.subject)||models(e.product);
  return digest(JSON.stringify([site,normalize(e.mid),normalize(e.email),model]));
}

export async function mailThreads(site,rows,groups,customers,sources,links){
  const byEmail=new Map(),companies=new Map(),own=new Set(),entries=[];
  for(const c of customers){
    const address=normalize(c.email);
    if(c.site!==site||!valid(address))continue;
    byEmail.set(address,c);
    const domain=host(address);
    if(!companies.has(domain))companies.set(domain,new Set());
    if(normalize(c.company))companies.get(domain).add(normalize(c.company));
  }
  for(const row of rows){
    if(row.site&&row.site!==site)continue;
    for(const e of groups.get(row.key)||[]){
      own.add(normalize(e.account));
      if(e.onHold||ignore.has(row.stage)||ignore.has(e.stage)||e.site&&e.site!==site)continue;
      const email=normalize(row.email||e.email);
      if(valid(email))entries.push({...e,key:row.key,email,customer:byEmail.get(email)});
    }
  }
  entries.sort((a,b)=>a.date.localeCompare(b.date)||a.uid-b.uid);
  const buckets=new Map(),threads=[],introduced=new Map();
  const safeCC=(e,address)=>host(address)===host(e.email)&&!privateHosts.test(host(address))&&companies.get(host(address))?.size<=1;
  for(const e of entries){
    if(own.has(e.email))continue;
    // Only a direct CRM match or an actual prior CC establishes the company.
    const owner=e.customer||introduced.get(e.email);
    const domain=host(e.email),names=companies.get(domain);
    const company=normalize(owner?.company)||(owner&&names?.size===1?[...names][0]:'');
    const scope=company?'c:'+company:owner&&!privateHosts.test(domain)?'d:'+domain:'e:'+e.email;
    if(!buckets.has(scope))buckets.set(scope,{ids:new Map(),titles:new Map()});
    const {ids,titles}=buckets.get(scope);
    const title=subject(e.subject);
    const refs=(e.refs||[]).map(normalize).filter(Boolean);
    const mid=normalize(e.mid);
    // References can be oldest-first, or prefixed with In-Reply-To.
    const parent=refs.map(id=>ids.get(id)).filter(Boolean).sort((a,b)=>b.order-a.order)[0]?.thread;
    const body=e.bodyModel===undefined?models(e.evidence)||models(e.product):models(e.bodyModel);
    const changedTitle=parent&&title!==parent.subject&&models(title);
    const model=body||changedTitle||parent?.model||models(title)||models(e.product);
    const refsInTitle=orderRefs(e.subject||'');
    const order=e.orderRef||(refsInTitle.length===1?refsInTitle[0]:'');
    // A repeat order can have the very same subject as an old inquiry.
    const reply=title!==normalize(e.subject)||e.folder==='sent';
    const same=mid&&ids.get(mid)?.thread;
    const duplicate=same&&same.events.some(x=>normalize(x.mid)===mid&&x.email===e.email&&x.folder===e.folder);
    let t=parent||(!refs.length&&title&&reply?titles.get(title):null);
    const differentModel=t&&model&&t.model&&model!==t.model;
    if(differentModel)t=parent?null:titles.get(title+'|'+model);
    const newRequest=parent&&e.folder==='inbox'&&!e.orderRef&&/\bnew (?:order|rfq|project|inquiry)\b|新(?:订单|项目|询价|需求)/i.test(e.evidence||'');
    if(newRequest||e.orderConflict||e.newRequest||e.ambiguousRefs)t=null;
    if(t&&order&&t.order&&order!==t.order)t=null;
    // A guessed grouping must not turn an unresolved new message into a confirmed CRM link.
    const confirmed=links?.match(e.email,'',e.mid)?.id;
    if(t&&links&&managedMail(e)){
      const prior=links.threads.get(await t.id)?.id||t.confirmed;
      if(prior!==confirmed)t=null;
    }
    // A single submission delivered to two of our mailboxes is still one inquiry.
    if(duplicate)t=same;
    if(model&&models(title)&&models(title)!==model){
      if(!e.product||models(e.product)===models(title))e.product=model;
      if(e.quantitySource==='title')e.quantity='';
      e.summary=factSummary(e);
    }
    if(!t){
      const origin=parent||e.orderConflict||managedMail(e)?mid:refs.at(-1)||mid;
      const seed=origin||[e.account,e.folder,e.uid,e.date].join('|');
      t={id:digest(JSON.stringify([site,seed,e.email,model])),customer_id:owner?.id||null,company:owner?.company||'',
        title:model&&models(title)&&models(title)!==model?model:String(e.subject||'').replace(/^(?:(?:re|fw|fwd|aw|wg|答复|回复|转发|回覆)\s*[:：]\s*)+/i,'').trim()||e.product||'未命名需求',
        model,order,subject:title,separate:!!(differentModel||newRequest||e.orderConflict),events:[],people:new Map(),keys:new Set()};
      threads.push(t);
    }
    if(mid)ids.set(mid,{order:ids.size,thread:t});
    if(confirmed)t.confirmed=confirmed;
    for(const ref of refs)if(!ids.has(ref))ids.set(ref,{order:-1,thread:t});
    t.model ||= model;
    t.order ||= order;
    // A distinct request can still quote the old PO in its subject or reference chain.
    if(t.separate&&!e.orderRef)e.ignoreQuotedOrder=true;
    if(title){titles.set(title,t);if(t.model)titles.set(title+'|'+t.model,t);}
    t.events.push(e);t.keys.add(e.key);
    t.people.set(e.email,{email:e.email,kind:'contact',customer_id:e.customer?.id||null});
    for(const raw of e.cc||[]){
      const email=normalize(raw);
      if(!valid(email)||own.has(email)||t.people.has(email))continue;
      const safe=owner&&safeCC(e,email);
      if(safe&&!introduced.has(email))introduced.set(email,owner);
      t.people.set(email,{email,kind:safe?'cc':'review',customer_id:safe?byEmail.get(email)?.id||null:null});
    }
  }
  return Promise.all(threads.sort((a,b)=>b.events.at(-1).date.localeCompare(a.events.at(-1).date)).map(async t=>{
    const events=t.events.reverse(),last=events[0],progress=events.find(e=>e.stage!=='review')||last;
    const detail=events.find(e=>e.quantity||e.price)||last;
    const product=events.find(e=>e.product)?.product||t.model;
    const id=await t.id;
    const version=await digest(JSON.stringify(events.map(e=>[e.box,e.folder,e.uid,e.processed,e.key,e.email])));
    if(sources)sources.set(id,events);
    return {id,version,customer_id:t.customer_id,company:t.company,title:t.title,product,
      quantity:detail.quantity||'',price:detail.price||'',stage:t.customer_id?progress.stage:'review',last:last.date,count:events.length,
      summary:progress.summary||'',keys:[...t.keys],people:[...t.people.values()],
      events:events.slice(0,20).map(({date,folder,subject,summary,email,product,price,quantity})=>
        ({date,folder,subject,summary,email,product,price,quantity}))};
  }));
}
