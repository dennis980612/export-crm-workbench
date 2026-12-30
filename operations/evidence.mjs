import {mailFiles} from '../cloudmail/files.mjs';
import {attachmentText} from '../register/documents.mjs';
import {extractOrder,sameOrder} from './extract.mjs';
import {orderLinks} from '../crm/order-links.mjs';
import {amount as money,units} from './math.mjs';

const check=(ok,message)=>{if(!ok)throw Object.assign(Error(message),{publicStatus:409});};
const tidy=s=>String(s||'').replace(/[\0-\x1f\u202a-\u202e\u2066-\u2069]/g,' ').trim().slice(0,160);
const trading=/invoice|order|proforma|swift|payment|remitt|bestellung|rechnung|(?:^|[^a-z])(?:pi|po)(?:[^a-z]|$)|汇款|发票|订单|回单|水单/i;

// An address or similar subject alone must never choose a message for an order.
async function sources(env,site,id,mid){
  const [state,links]=await Promise.all([
    env.CRM.prepare("SELECT v.revision FROM crm_active_deals d JOIN crm_versions v USING(site) WHERE d.site=? AND d.id=? AND d.stage='won' "+
      "AND NOT EXISTS (SELECT 1 FROM crm_orders o WHERE o.site=d.site AND o.deal_id=d.id)").bind(site,id).first(),
    orderLinks(env.CRM,site)
  ]);
  if(!state)return;
  const deal=links.byDeal.get(id);
  if(!deal||deal.deal.removed)return;
  const refs=[];
  for(const ref of deal.refs)if(!refs.some(n=>sameOrder(n,ref)))refs.push(ref);
  const owners=new Map(),allowed=new Map();
  for(const r of links.verified){
    if(mid&&r.mid!==mid)continue;
    if(owners.has(r.mid)&&owners.get(r.mid)!==r.deal_id)owners.set(r.mid,null);
    else owners.set(r.mid,r.deal_id);
    const email=r.email.trim().toLowerCase();
    // An explicit reference to a verified ERP message applies to this MID alone.
    const pinned=r.order_ref&&refs.length===1&&sameOrder(refs[0],r.order_ref);
    if(r.deal_id===id&&(deal.emails.has(email)||pinned)&&!links.archivedEmails.has(email)&&!links.muted.has(r.mid)){
      if(!allowed.has(r.mid))allowed.set(r.mid,new Set());
      allowed.get(r.mid).add(email);
    }
  }
  const ids=[...allowed.keys()].filter(key=>owners.get(key)===id&&/^<[^<>\s]+>$/.test(key));
  const messages=new Map();
  if(ids.length){
    const {results}=await env.MAIL_DB.prepare(
      "SELECT h.box,h.folder,h.uid,h.mid,h.date,h.subject,f.facts,o.result AS ocr,e.fields "+
      "FROM mail_headers h JOIN mail_accounts a ON a.id=h.box JOIN mail_facts f ON f.site=a.site AND f.box=h.box AND f.folder=h.folder AND f.uid=h.uid "+
      "LEFT JOIN mail_edits e ON e.site=f.site AND e.contact=f.contact "+
      "LEFT JOIN mail_ocr o ON o.site=f.site AND o.box=h.box AND o.folder=h.folder AND o.uid=h.uid "+
      "WHERE a.site=? AND a.purpose='customer' AND a.enabled=1 AND a.started=1 AND h.mid IN (SELECT value FROM json_each(?)) "+
      "AND NOT EXISTS (SELECT 1 FROM mail_trash t WHERE t.box=h.box AND t.folder=h.folder AND t.uid=h.uid) "+
      "AND NOT EXISTS (SELECT 1 FROM mail_register_trash t WHERE t.box=h.box AND t.folder=h.folder AND t.uid=h.uid) "+
      "ORDER BY o.result IS NULL,h.date DESC,h.box").bind(site,JSON.stringify(ids)).all();
    for(const row of results){
      const facts=JSON.parse(row.facts),edit=JSON.parse(row.fields||'{}');
      const peer=String(facts.email||'').toLowerCase();
      if(!allowed.get(row.mid)?.has(peer)||edit.email&&edit.email.toLowerCase()!==peer||
        [facts.stage,edit.stage].some(stage=>['spam','excluded','editor','supplier'].includes(stage))||
        facts.formSite&&facts.formSite!==site||messages.has(row.mid))continue;
      messages.set(row.mid,{...row,facts,ocr:JSON.parse(row.ocr||'{}')});
    }
  }
  return {site,id,revision:state.revision,refs,messages};
}

function indexed(row,ctx){
  const out=[],f=row.facts,v=row.ocr.verifiedPrices;
  if(f.orderConflict||f.orderRef&&ctx.refs.length&&!ctx.refs.some(n=>sameOrder(n,f.orderRef)))return [];
  if(v?.site===ctx.site&&v.deal_id===ctx.id&&v.tiers===false&&['USD','EUR','CNY'].includes(v.currency)&&
    v.items?.length&&v.items.every(i=>[i.qty,i.unit_price].every(x=>/^\d{1,12}(?:\.\d{1,6})?$/.test(x)))){
    const cents=v.items.reduce((a,i)=>a+(units(i.qty,6)*units(i.unit_price,6)+5000000000n)/10000000000n,0n);
    if(cents>0n)out.push({kind:'pi',name:tidy(v.label),source:'verified',currency:v.currency,amount:money(cents),
      reason:'已核对明细的行金额合计，不含另列的运费、税费或折扣。'});
  }
  const signal=f.orderSignal;
  if(signal==='receipt'&&row.folder==='sent'||signal==='payment'&&row.folder==='inbox'||signal==='po'){
    out.push({kind:signal==='po'?'po':'mail',signal:signal==='po'?'':signal,source:'index',name:tidy(row.subject),
      reason:signal==='po'?'客户采购单邮件，发信日仅供参考。':signal==='receipt'?'我方发信确认收到款项，请查银行记录。':'客户提供汇款材料，尚需核实银行入账。'});
  }
  return out;
}

export async function scanMessage(row,refs,message){
  const suggestions=[],warnings=[];
  const add=(source,text,name)=>{
    const r=extractOrder({text,subject:source==='body'?row.subject:'',name:source==='body'?'':name,source,folder:row.folder,refs});
    if(!r)return;
    if(r.conflict||r.amount||r.signal||['pi','po','payment','invoice'].includes(r.kind)){
      const {kind,amount,currency,date,signal,conflict,reason}=r;
      suggestions.push({source,name:tidy(name),kind,amount,currency,date,signal,conflict,reason:tidy(reason)});
    }
  };
  if(message.detail)add('body',message.detail.text||'',row.subject);
  if(message.warning)warnings.push(tidy(message.warning));
  for(const file of message.files){
    if(!/\.(pdf|xlsx?|csv)$/i.test(file.name))continue;
    const issues=[];
    try{
      const text=await attachmentText(file,issues,{orderCells:true});
      if(text?.trim())add('file',text,file.name);
      else if(trading.test(file.name))issues.push('无可用文字层');
    }catch{issues.push('无法完整读取');}
    if(issues.length&&trading.test(file.name))warnings.push(tidy(file.name)+' · 请复核附件原件');
  }
  for(const file of row.ocr.files||[]){
    if(!file.lines?.length||!trading.test(file.name)||suggestions.some(s=>s.source==='file'&&s.name===tidy(file.name)&&s.amount))continue;
    add('ocr',file.lines.join('\n'),file.name);
  }
  return {suggestions:suggestions.slice(0,18),warnings:warnings.slice(0,5)};
}

// Tokens are opaque and rotate on every attempt. No mailbox credentials or body enter the queue.
export async function dispatchScans(env){
  if(!env.MAIL_ANALYSIS||!env.CRM)return;
  const db=env.CRM,now=Date.now();
  const {results}=await db.prepare("UPDATE crm_order_scans SET token=lower(hex(randomblob(16))),due=?,attempts=attempts+1 "+
    "WHERE rowid IN (SELECT rowid FROM crm_order_scans WHERE result IS NULL AND due<=? AND attempts<2 ORDER BY due,rowid LIMIT 24) RETURNING token")
    .bind(now+240000,now).all();
  if(results.length)await env.MAIL_ANALYSIS.sendBatch(results.map(({token},i)=>({body:{task:'order-evidence',token},delaySeconds:i*2})));
}

export async function processScan(env,token,read=mailFiles){
  if(!/^[a-f0-9]{32}$/.test(token))return;
  const db=env.CRM;
  const task=await db.prepare('SELECT site,deal_id,mid,attempts FROM crm_order_scans WHERE token=? AND result IS NULL').bind(token).first();
  if(!task)return;
  const ctx=await sources(env,task.site,task.deal_id,task.mid);
  const row=ctx?.messages.get(task.mid);
  if(!row){
    await db.prepare('DELETE FROM crm_order_scans WHERE token=?').bind(token).run();
    return;
  }
  let result;
  try{
    const mail=await read(env,task.site,row.box,row.folder,row.uid,row.mid);
    if(!mail.detail&&!mail.files.length&&task.attempts<2){
      await db.prepare('UPDATE crm_order_scans SET due=? WHERE token=?').bind(Date.now()+20000,token).run();
      return;
    }
    result=await scanMessage(row,ctx.refs,mail);
  }catch{
    result={suggestions:[],warnings:['部分邮件或附件未能读取，请查看原件。']};
  }
  await db.prepare('UPDATE crm_order_scans SET result=?,updated=? WHERE token=? AND result IS NULL')
    .bind(JSON.stringify(result),Date.now(),token).run();
}

export async function reviewOrder(env,site,id,start,revision){
  check(Number.isSafeInteger(id)&&id>0,'请核对待补录询盘。');
  const ctx=await sources(env,site,id);
  check(ctx,'仅可识别本品牌已成交、尚未登记的订单。');
  const db=env.CRM,now=Date.now();
  if(start){
    check(revision===ctx.revision,'记录已变化，请刷新后重试。');
    check(env.MAIL_ANALYSIS,'邮件识别暂不可用，请稍后重试。');
    const ids=[...ctx.messages.keys()];
    if(ids.length){
      await db.prepare("INSERT INTO crm_order_scans(site,deal_id,mid,token,updated) SELECT ?,?,value,lower(hex(randomblob(16))),? FROM json_each(?) WHERE 1 "+
        "ON CONFLICT(site,deal_id,mid) DO UPDATE SET token=excluded.token,due=0,attempts=0,result=NULL,updated=excluded.updated "+
        "WHERE (crm_order_scans.result IS NOT NULL AND crm_order_scans.updated<?) OR (crm_order_scans.attempts>=2 AND crm_order_scans.due<=?)")
        .bind(site,id,now,JSON.stringify(ids),now-60000,now).run();
      await dispatchScans(env);
    }
  }
  const {results}=await db.prepare('SELECT mid,result,due,attempts,updated FROM crm_order_scans WHERE site=? AND deal_id=?').bind(site,id).all();
  const scans=new Map(results.map(r=>[r.mid,r]));
  const suggestions=[],warnings=new Set(),seen=new Set();
  let done=0,queued=0;
  for(const row of ctx.messages.values()){
    const scan=scans.get(row.mid);
    let items=[];
    if(scan?.result){
      const parsed=JSON.parse(scan.result);
      items=parsed.suggestions;
      for(const warning of parsed.warnings)warnings.add(warning);
      done++;
    }else if(scan&&scan.attempts>=2&&scan.due<=now){
      warnings.add('部分邮件超时，可重新读取或手动核对。');done++;
    }else if(scan)queued++;
    for(const hit of indexed(row,ctx)){
      if(hit.source==='verified'||!items.some(s=>!s.conflict&&(hit.signal?s.signal===hit.signal:s.kind===hit.kind)))items.push(hit);
    }
    for(const s of items){
      const conflict=s.conflict||row.facts.orderConflict||ctx.refs.length>1;
      if(s.source==='file'||s.source==='ocr'){
        const key=JSON.stringify([s.source,s.kind,s.signal,s.name,s.amount,s.currency,s.date,!!conflict]);
        if(seen.has(key))continue;
        seen.add(key);
      }
      suggestions.push({...s,conflict:!!conflict,id:String(suggestions.length+1),folder:row.folder,
        mailDate:new Date(Date.parse(row.date)+28800000).toISOString().slice(0,10)});
    }
  }
  if(!ctx.messages.size)warnings.add('暂无能明确归入本单的邮件。请在云端邮箱关联具体邮件，再回来识别。');
  if(ctx.refs.length>1)warnings.add('关联了多个订单号，请先核对归属。');
  return {site,deal_id:id,revision:ctx.revision,number:ctx.refs.length===1?ctx.refs[0]:'',
    total:ctx.messages.size,queued,done,suggestions,warnings:[...warnings].slice(0,10)};
}
