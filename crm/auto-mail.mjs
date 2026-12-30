import {analyze,mailContacts,mailModels} from '../cloudmail/signals.mjs';
import {mailStart,rootThread} from '../register/threads.mjs';
import {disposition} from '../register/decisions.mjs';
import {commit,crmRevision} from './model.mjs';
import {orderLinks} from './order-links.mjs';

const active="a.site=? AND a.purpose='customer' AND a.enabled=1 AND a.started=1";
const headers="SELECT h.mid,h.date,h.subject,h.folder,h.sender,h.recipient,a.account,f.facts,e.fields,t.batch "+
  "FROM mail_facts f JOIN mail_headers h USING(box,folder,uid) JOIN mail_accounts a ON a.id=f.box AND a.site=f.site "+
  "LEFT JOIN mail_edits e ON e.site=f.site AND e.contact=f.contact LEFT JOIN mail_trash t ON t.site=f.site AND t.box=f.box AND t.folder=f.folder AND t.uid=f.uid WHERE "+active;
const excluded=new Set(['excluded','spam','supplier','editor']);
const validId=id=>/^<[^<>\s@]+@[^<>\s@]+>$/.test(id);
const lower=s=>String(s||'').trim().toLowerCase();

function indexed(row,site,asParent=false){
  const f=JSON.parse(row.facts),edit=JSON.parse(row.fields||'{}');
  const peers=mailContacts(row.folder==='sent'?row.recipient:row.sender,row.account);
  const state=disposition(f,edit.stage,row.folder);
  // Older direct replies can still identify their already confirmed parent.
  if(row.batch||state==='nonlead'||state==='review'&&(f.triage||f.override||edit.stage||!asParent&&!f.parent)||f.formSite&&f.formSite!==site||
     !f.email||edit.email&&lower(edit.email)!==lower(f.email)||peers.length!==1||peers[0]!==lower(f.email))return null;
  return {...f,email:peers[0],date:row.date,mid:row.mid,subject:row.subject,folder:row.folder};
}

function outbound(row,site){
  const {to,body,subject,parent}=JSON.parse(row.content);
  if(to.length!==1)return null;
  const f=analyze({site,account:row.account,folder:'sent',subject,from:row.account,to:to[0],text:body});
  if(!f.email||excluded.has(f.stage))return null;
  return {...f,folder:'sent',mid:row.mid,date:new Date(row.changed).toISOString(),subject,parent,refs:parent?[parent]:[]};
}

function match(e,links,anchors,quotes){
  if(e.ambiguousRefs||e.orderConflict||e.newRequest||e.readStatus&&e.readStatus!=='ok'||e.readCandidate||
    /^(?:fw|fwd|wg|转发)\s*[:：]/i.test(e.subject)||/^(?:new (?:order|inquiry|project|rfq)|新订单|新需求|新询盘)/i.test(e.subject))return;
  const orders=new Set([...links.references(e.subject),...e.bodyOrders||[]]);
  if(e.orderRef)orders.add(e.orderRef);
  const numbers=new Set([...(e.subject.toUpperCase().match(/\b(?:QA|QB)-\d{6}-\d{4,}\b/g)||[]),...e.bodyQuotes||[]]);
  if(orders.size>1||numbers.size>1)return;
  const ids=new Set();
  let reason='';
  // References only veto conflicts. A distant ancestor must never rescue an unknown direct parent.
  if(e.parent){
    const parent=anchors.get(e.parent);
    if(!parent||parent.date>e.date||e.parent===e.mid)return;
    ids.add(parent.id);
    reason='直接回复';
  }
  for(const mid of e.refs||[])if(anchors.has(mid))ids.add(anchors.get(mid)?.id);
  for(const po of orders){
    const candidate=links.byNumber(e.email,po);
    if(!candidate)return;
    ids.add(candidate.id);
    reason='订单号 '+po;
  }
  for(const number of numbers){
    const targets=new Set(quotes.filter(q=>q.number===number).map(q=>q.deal_id));
    if(targets.size!==1)return;
    ids.add([...targets][0]);
    reason='报价号 '+number;
  }
  if(!reason||ids.size!==1)return;
  const id=[...ids][0],entry=links.byDeal.get(id);
  // Keep archived anchors in conflict checks so a shared PO cannot match a different inquiry.
  if(!entry?.emails.has(e.email)||entry.deal.removed)return;
  const expected=mailModels(entry.deal.title+' '+entry.model_spec);
  const actual=mailModels(e.subject+' '+(e.bodyModel||''));
  if(actual.some(m=>!expected.includes(m)))return;
  return {id,reason};
}

export async function syncMailActivity(env,site,since=Date.parse(mailStart)){
  if(!['orbit','meadow'].includes(site))throw Error('Invalid site');
  const db=env.MAIL_DB,crm=env.CRM,recent=Date.now()-86400000;
  const [incoming,sent]=await db.batch([
    db.prepare(headers+" AND f.processed>=? AND h.date>=? AND h.mid<>''").bind(site,recent,new Date(since).toISOString()),
    db.prepare("SELECT o.mid,o.changed,o.content,a.account FROM mail_outbox o JOIN mail_accounts a ON a.id=o.box AND a.site=o.site WHERE "+
      active+" AND o.status='accepted' AND o.changed>=?").bind(site,Math.max(since,recent))
  ]);
  if(!incoming.results.length&&!sent.results.length)return 0;
  const messages=new Map();
  function add(mid,e){
    if(!validId(mid))return;
    if(messages.has(mid)){
      const prior=messages.get(mid);
      // An accepted send may return via IMAP or multiple boxes. Conflicting copies veto one another.
      if(!prior||!e||['email','folder','subject','bodyModel','newRequest','orderConflict','orderRef','ambiguousRefs',
        'bodyOrders','bodyQuotes','readCandidate'].some(key=>JSON.stringify(prior[key])!==JSON.stringify(e[key]))||
        e.readStatus&&e.readStatus!=='ok'||prior.parent&&e.parent&&prior.parent!==e.parent)messages.set(mid,null);
      else{
        prior.parent ||= e.parent;
        prior.refs=[...new Set([...(prior.refs||[]),...(e.refs||[])])];
      }
      return;
    }
    messages.set(mid,e);
  }
  for(const row of incoming.results)add(row.mid,indexed(row,site));
  for(const row of sent.results)add(row.mid,outbound(row,site));
  const revision=await crmRevision(crm,site);
  const links=await orderLinks(crm,site);
  const anchors=new Map();
  function anchor(mid,id,email,date){
    const prior=anchors.get(mid);
    if(anchors.has(mid)&&prior?.id!==id||!links.byDeal.get(id)?.emails.has(lower(email)))anchors.set(mid,null);
    else anchors.set(mid,{id,date});
  }
  for(const r of links.verified)anchor(r.mid,r.deal_id,r.email);
  const pending=[...messages.values()].filter(e=>e&&!links.archivedEmails.has(lower(e.email))&&!anchors.has(e.mid)&&!links.muted.has(e.mid)).sort((a,b)=>a.date.localeCompare(b.date));
  if(!pending.length)return 0;
  const ids=new Set(pending.flatMap(e=>[e.mid,e.parent,...e.refs||[]]).filter(validId));
  if(ids.size&&links.threads.size){
    // Confirm the original message ID, participant and model, never a subject-based group.
    const {results}=await db.prepare(headers+" AND h.mid IN (SELECT value FROM json_each(?))").bind(site,JSON.stringify([...ids])).all();
    const legacy=[];
    for(const row of results){
      const e=indexed(row,site,true);
      if(!e){anchors.set(row.mid,null);continue;}
      const deal=links.threads.get(await rootThread(site,e));
      if(deal)anchor(e.mid,deal.id,e.email,e.date);
      // An imported thread can begin with a reply whose original message was never indexed.
      const seed=e.refs?.at(-1);
      if(e.date<mailStart&&!e.ambiguousRefs&&!e.orderConflict&&validId(seed)&&!anchors.has(seed)){
        const saved=links.threads.get(await rootThread(site,{...e,mid:seed}));
        if(saved)legacy.push({e,id:saved.id,seed});
      }
    }
    if(legacy.length){
      const {results:unique}=await db.prepare(
        "SELECT min(h.mid) mid FROM mail_facts f JOIN mail_headers h USING(box,folder,uid) WHERE f.site=?1 AND h.date<?2 "+
        "AND json_extract(f.facts,'$.refs[#-1]') IN (SELECT value FROM json_each(?3)) "+
        "GROUP BY lower(json_extract(f.facts,'$.email')),json_extract(f.facts,'$.refs[#-1]') HAVING count(DISTINCT h.mid)=1")
        .bind(site,mailStart,JSON.stringify(legacy.map(r=>r.seed))).all();
      for(const {e,id} of legacy)if(unique.some(r=>r.mid===e.mid))anchor(e.mid,id,e.email,e.date);
    }
  }
  const {results:quotes}=await crm.prepare("SELECT number,deal_id FROM crm_visible_quotes WHERE site=? AND status IN ('sent','accepted','declined')").bind(site).all();
  const changes=[];
  for(const e of pending){
    if(anchors.has(e.mid))continue;
    const target=match(e,links,anchors,quotes);
    if(!target)continue;
    const created=new Date(Date.parse(e.date)+28800000).toISOString().slice(0,19).replace('T',' ');
    const text=(e.folder==='sent'?'发件':'收件')+' · 自动关联（'+target.reason+'）\n'+e.email+'\n'+(e.subject||'（无主题）');
    changes.push(crm.prepare("INSERT INTO crm_deal_mail_refs(site,deal_id,email,mid,order_ref) VALUES(?,?,?,?,'')").bind(site,target.id,e.email,e.mid),
      crm.prepare("INSERT INTO crm_logs(site,created,deal_id,text,channel,next_step,due) VALUES(?,?,?,?,'email','','')").bind(site,created,target.id,text));
    anchor(e.mid,target.id,e.email,e.date);
    if(changes.length>=20)break;
  }
  if(!changes.length)return 0;
  // One CRM revision check protects both inserts, including concurrent manual assignments.
  try{await commit(crm,site,revision,changes);}
  catch(err){if(err.publicStatus===409)return 0;throw err;}
  return changes.length/2;
}
