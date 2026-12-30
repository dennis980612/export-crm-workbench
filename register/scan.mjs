import {crypt} from '../cloudmail/route.mjs';
import {readSources} from '../cloudmail/imap.mjs';
import {analyze,copiedContacts,factSummary} from '../cloudmail/signals.mjs';
import {attachmentText} from './documents.mjs';
import {sheetOffers} from './extract.mjs';
import {triage} from './intent.mjs';

const active="a.purpose='customer' AND a.enabled=1 AND a.started=1";
// Earlier IMAP servers could advertise a different RFC822.SIZE from the literal length.
export const stale="warning='邮件长度与原件不符，未识别。'";
const retryCC=' 未能补取抄送信息。';
export const missingCC="(f.uid IS NOT NULL AND NOT (f."+stale+") AND json_extract(f.facts,'$.email')<>'' AND (json_type(f.facts,'$.cc') IS NULL OR instr(f.warning,'"+retryCC+"')>0) AND json_extract(f.facts,'$.stage') NOT IN ('excluded','spam','supplier','editor'))";
// One full read for legacy warnings or a failed initial attempt. A failed reread is terminal.
const recoverBody="(json_extract(f.facts,'$.readStatus') IS 'failed' AND json_extract(f.facts,'$.bodyTried') IS NOT 1 AND f.warning LIKE '邮件格式或大小超出范围%')";
export const retryRead="(f.uid IS NOT NULL AND NOT (f."+stale+") AND ((coalesce(json_extract(f.facts,'$.readVersion'),0)<2 AND (f.warning<>'' OR json_extract(f.facts,'$.requestRead') IS 2)) OR json_extract(f.facts,'$.retryRead') IS 1 OR "+recoverBody+"))";
const visible="NOT EXISTS (SELECT 1 FROM mail_trash t WHERE t.box=h.box AND t.folder=h.folder AND t.uid=h.uid)";
const mode="("+missingCC+" AND NOT "+retryRead+") AS headersOnly,"+retryRead+" AS reread";
// Only an explicitly requested audit of a removed message may record a read result, never restore it.
const auditRemoved="(json_extract(f.facts,'$.reviewTrash') IS 2 AND "+retryRead+")";
const pending=" FROM mail_accounts a JOIN mail_headers h ON a.id=h.box LEFT JOIN mail_facts f ON f.box=h.box AND f.folder=h.folder AND f.uid=h.uid WHERE "+active+" AND a.site=? AND ("+visible+" OR "+auditRemoved+") AND (f.uid IS NULL OR f."+stale+" OR "+missingCC+" OR "+retryRead+")";
const valid=site=>site==='orbit'||site==='meadow';

async function release(db,site,token,issue=''){
  await db.prepare("UPDATE mail_jobs SET token='',expires=0,issue=?,retry_at=? WHERE site=? AND token=?")
    .bind(issue,issue?Date.now()+900000:0,site,token).run();
}
async function send(env,site,token,delaySeconds=0){
  try{await env.MAIL_ANALYSIS.send({site,token},{delaySeconds});}
  catch{
    await release(env.MAIL_DB,site,token,'识别队列暂时不可用，请稍后重试。');
    throw Error('Queue unavailable');
  }
}

export async function startScan(env,site,manual=false){
  if(!valid(site)||!env.MAIL_ANALYSIS)return false;
  const db=env.MAIL_DB,now=Date.now(),token=crypto.randomUUID();
  if(!await db.prepare('SELECT 1'+pending+' LIMIT 1').bind(site).first())return false;
  const row=await db.prepare("INSERT INTO mail_jobs(site,token,expires) VALUES(?,?,?) ON CONFLICT(site) DO UPDATE SET token=excluded.token,expires=excluded.expires,issue='',retry_at=0 WHERE mail_jobs.expires<=? AND (mail_jobs.retry_at<=? OR ?=1) RETURNING site")
    .bind(site,token,now+120000,now,now,manual?1:0).first();
  if(!row)return false;
  await send(env,site,token);
  return true;
}
export async function enqueueDue(env){
  if(env.MAIL_ANALYSIS)for(const site of ['orbit','meadow'])await startScan(env,site);
}

async function identity(site,peer,row){
  // Keep personal addresses out of links, logs and queue payloads.
  const key=peer?peer.trim().toLowerCase():[row.box,row.folder,row.uid].join(':');
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(site+'|'+key));
  return Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
}

function reconcile(site,row,facts,readable,warnings){
  const old=JSON.parse(row.prior);
  if(!readable)return old;
  if(!row.edited&&row.folder==='inbox'&&/^notify(?:\+[\w.-]+)?@web3forms\.com$/i.test(old.email)&&facts.formSite===site&&facts.email&&!/@web3forms\.com$/i.test(facts.email))return facts;
  if((old.email||row.edited)&&old.email!==facts.email){
    warnings.unshift('重读结果与原联系人不一致，已保留原记录，请核对。'+facts.reason);
    return {...old,readCandidate:facts.stage,readCandidateReason:facts.reason};
  }
  if(!old.email)return facts;
  // Keep the original thread identity and evidence, including manually verified order references.
  if(old.refs?.length)facts.refs=old.refs;
  if(old.cc?.length)facts.cc=old.cc;
  if(old.bodyModel!==undefined)facts.bodyModel=old.bodyModel;
  for(const k of ['name','company','website','country','phone','whatsapp']){
    if(!facts[k]&&old[k])facts[k]=old[k];
  }
  if(old.orderRef&&facts.orderRef&&old.orderRef!==facts.orderRef){
    facts.evidence='待核对单号 · '+old.orderRef+' / '+facts.orderRef;
    facts.orderRef='';facts.orderConflict=true;
    facts.reason='重读单号与历史记录不一致，请核对是否为复购。';
  }
  if(!facts.orderConflict&&!facts.orderSignal&&
    (old.orderSignal||old.orderConflict||old.price&&!facts.price||old.evidence&&!facts.evidence||
      ['quoted','sampled','negotiating','won','lost'].includes(old.stage)&&['review','inquiry','pending_quote'].includes(facts.stage))){
    for(const k of ['stage','reason','evidence','orderRef','orderConflict','orderSignal']){
      if(old[k]!==undefined)facts[k]=old[k];
    }
  }
  if(!facts.orderConflict){
    if(!facts.price&&old.price)facts.price=old.price;
    if(!facts.product&&old.product)facts.product=old.product;
    if(!facts.quantity&&old.quantity){facts.quantity=old.quantity;facts.quantitySource=old.quantitySource;}
  }
  facts.summary=factSummary(facts);
  return facts;
}

async function fact(env,site,account,row,source,token,skipFiles){
  const db=env.MAIL_DB;
  const links=peer=>({cc:copiedContacts(source.cc||[],account.account,peer),refs:source.refs||[],
    ...(source.ambiguousRefs?{ambiguousRefs:true}:source.parent?{parent:source.parent}:{})});
  if(row.headersOnly){
    // Enrich older messages in place, without reprocessing their text or changing manual edits.
    // Retry once, then keep a specific reason instead of continually polling an unavailable message.
    const issue=!source.warning?'':row.retry?' 抄送未补全。'+source.warning:retryCC;
    return db.prepare("UPDATE mail_facts SET facts=json_patch(facts,?),warning=substr(replace(warning,?,'')||?,1,260) WHERE site=? AND box=? AND folder=? AND uid=? AND (json_type(facts,'$.cc') IS NULL OR instr(warning,?)>0) AND EXISTS (SELECT 1 FROM mail_headers h JOIN mail_accounts a ON a.id=h.box JOIN mail_jobs j ON j.site=a.site WHERE h.box=? AND h.folder=? AND h.uid=? AND h.mid=? AND h.date=? AND a.site=? AND a.updated=? AND j.token=? AND "+active+" AND "+visible+" AND json_extract(a.cursors,?)=?)")
      .bind(JSON.stringify(links(row.peer)),retryCC,issue,site,row.box,row.folder,row.uid,retryCC,
        row.box,row.folder,row.uid,row.mid,row.date,site,account.updated,token,'$.'+row.folder+'.validity',account.validity);
  }
  const warnings=source.warning?[source.warning]:[],attachments=[];
  for(const file of source.attachments||[]){
    if(skipFiles){warnings.push('附件待人工核对。');break;}
    try{
      const count=warnings.length;
      const text=await attachmentText(file,warnings);
      if(text?.trim())attachments.push({name:file.name,text,partial:warnings.length>count});
      else if(count===warnings.length)warnings.push('附件无可用文字，请在云端邮箱打开原件核对。');
    }catch{warnings.push('部分附件未能提取文字，请在云端邮箱打开原件核对。');}
  }
  const input={site,account:account.account,folder:row.folder,subject:row.subject,from:row.sender,to:row.recipient,
    date:row.date,mid:row.mid,text:source.text||'',attachments,incomplete:warnings.length>0};
  let facts=analyze(input);
  if(facts.email)Object.assign(facts,links(facts.email));
  if(!input.text&&!attachments.length&&warnings.length&&!['excluded','supplier','editor','spam'].includes(facts.stage)){
    facts.stage='review';facts.summary=facts.reason='仅有邮件头，需复核原件。';
    facts.product=facts.quantity=facts.price=facts.evidence='';
  }
  const readable=!!(input.text.trim()||attachments.length);
  if(!readable&&!warnings.length)warnings.push('未找到可用正文或附件，请核对原件。');
  if(row.reviewRemoved){
    return db.prepare("UPDATE mail_facts SET facts=json_remove(json_patch(facts,?),'$.reviewTrash','$.requestRead') "+
      "WHERE site=? AND box=? AND folder=? AND uid=? AND facts=? AND processed=? AND EXISTS "+
      "(SELECT 1 FROM mail_headers h JOIN mail_accounts a ON a.id=h.box JOIN mail_jobs j ON j.site=a.site "+
      "WHERE h.box=? AND h.folder=? AND h.uid=? AND h.mid=? AND h.date=? AND a.site=? AND a.updated=? AND j.token=? AND "+
      active+" AND NOT "+visible+" AND json_extract(a.cursors,?)=?)")
      .bind(JSON.stringify({readVersion:2,reread:true,readStatus:!readable?'failed':warnings.length?'partial':'ok',
        readCandidate:facts.stage,readCandidateReason:(warnings[0]||facts.reason||'').slice(0,160)}),site,row.box,row.folder,row.uid,row.prior,row.processed,
        row.box,row.folder,row.uid,row.mid,row.date,site,account.updated,token,'$.'+row.folder+'.validity',account.validity);
  }
  if(row.reread||row.edited)facts=reconcile(site,row,facts,readable,warnings);
  if(row.folder==='inbox'){
    if(row.prior){
      const old=JSON.parse(row.prior);
      if(old.triage)facts.triage=old.triage;
      if(old.override)facts.override=old.override;
    }else{
      facts.triage=await triage(env,{site,subject:row.subject,text:input.text,facts,readable,warnings});
    }
  }
  if(row.folder==='inbox'&&!['spam','editor','excluded'].includes(facts.stage)&&
    source.attachments?.some(f=>/\.pdf$/i.test(f.name)))facts.extractPending=true;
  if(row.folder==='inbox'&&!['spam','editor','excluded'].includes(facts.stage)&&
    (facts.stage==='supplier'||/报价|quotation|price list|unit price|offer/i.test(row.subject))){
    const tables=attachments.filter(f=>!f.partial&&/\.(xlsx?|csv)$/i.test(f.name))
      .map(f=>({name:f.name,kind:'采购成本候选',offers:sheetOffers(f.text)})).filter(f=>f.offers.length);
    if(tables.length)facts.costTables=tables;
  }
  facts.readVersion=2;
  if(row.bodyOnly)facts.bodyTried=true;
  facts.readStatus=!readable?'failed':warnings.length?'partial':'ok';
  if(row.reread){facts.reread=true;delete facts.retryRead;delete facts.requestRead;}
  else if(warnings.some(w=>/解码|格式异常|格式或大小|未完成识别|待人工核对|未能提取文字|原邮件为空|未找到索引|超过 1 MiB/.test(w)))facts.retryRead=true;
  const contact=row.prior&&(!facts.email||row.peer===facts.email)?row.originalContact:await identity(site,facts.email,row);
  // Check the mailbox and message again after IMAP I/O. A removal, pause, epoch change or
  // newer run must prevent an in-flight task from attaching stale facts to a new message.
  return db.prepare("INSERT INTO mail_facts(box,folder,uid,site,contact,facts,warning,processed) SELECT h.box,h.folder,h.uid,a.site,?,?,?,? FROM mail_headers h JOIN mail_accounts a ON a.id=h.box JOIN mail_jobs j ON j.site=a.site WHERE h.box=? AND h.folder=? AND h.uid=? AND h.mid=? AND h.date=? AND a.site=? AND a.updated=? AND j.token=? AND "+active+" AND "+visible+" AND json_extract(a.cursors,?)=? "+
    "ON CONFLICT(box,folder,uid) DO UPDATE SET contact=excluded.contact,facts=excluded.facts,warning=excluded.warning,processed=excluded.processed WHERE mail_facts.site=excluded.site AND mail_facts.processed=? AND mail_facts.facts=? "+
    "AND (mail_facts.contact=excluded.contact OR NOT EXISTS(SELECT 1 FROM mail_edits e WHERE e.site=mail_facts.site AND e.contact=mail_facts.contact))")
    .bind(contact,JSON.stringify(facts),[...new Set(warnings)].join(' ').slice(0,260),Date.now(),
      row.box,row.folder,row.uid,row.mid,row.date,site,account.updated,token,'$.'+row.folder+'.validity',account.validity,row.processed,row.prior);
}

async function run(env,{site,token},attempt=1){
  const db=env.MAIL_DB,now=Date.now();
  if(!valid(site)||typeof token!=='string'||token.length!==36)return;
  const job=await db.prepare('SELECT 1 FROM mail_jobs WHERE site=? AND token=? AND expires>?').bind(site,token,now).first();
  if(!job)return;
  const pick=await db.prepare("SELECT h.box,h.folder,"+mode+pending+" AND a.held_until<=? ORDER BY headersOnly,reread,h.folder,h.date DESC,h.uid DESC LIMIT 1").bind(site,now).first();
  if(!pick)return release(db,site,token);
  const box=await db.prepare("SELECT id,site,provider,account,updated,sealed,json_extract(cursors,?) AS validity FROM mail_accounts a WHERE id=? AND site=? AND "+active)
    .bind('$.'+pick.folder+'.validity',pick.box,site).first();
  if(!box?.validity)return release(db,site,token,'请先同步邮箱索引。');
  const {results:rows}=await db.prepare("SELECT h.box,h.folder,h.uid,h.date,h.mid,h.subject,h.sender,h.recipient,json_extract(f.facts,'$.email') AS peer,instr(f.warning,'"+retryCC+"') AS retry,"+
    "f.facts AS prior,f.processed,f.contact AS originalContact,NOT "+visible+" AS reviewRemoved,"+recoverBody+" AS bodyOnly,EXISTS(SELECT 1 FROM mail_edits e WHERE e.site=f.site AND e.contact=f.contact) AS edited,"+mode+pending+
    " AND h.box=? AND h.folder=? AND headersOnly=? AND reread=? ORDER BY h.date DESC,h.uid DESC LIMIT ?")
    .bind(site,pick.box,pick.folder,pick.headersOnly,pick.reread,attempt>1||pick.reread?1:3).all();
  if(!rows.length)return release(db,site,token);
  let sources;
  if(!pick.headersOnly&&rows[0].mid&&(attempt>1||pick.reread&&JSON.parse(rows[0].prior).bodyTried))rows[0].bodyOnly=true;
  if(attempt>=3){
    sources=rows.map(r=>({uid:r.uid,text:'',warning:'多次未完成识别，仅保留邮件头线索。'}));
  }else{
    try{
      sources=await readSources({provider:box.provider,account:box.account,secret:await crypt(env,box),
        folder:pick.folder,validity:box.validity,headersOnly:!!pick.headersOnly,bodyOnly:!!rows[0].bodyOnly,analyzeAttachments:attempt===1,items:rows.map(({uid,mid})=>({uid,mid}))});
    }catch(err){
      if(err?.code==='AUTH')return release(db,site,token,'邮箱认证已失效，请到云端邮箱核对授权。');
      if(attempt===1)throw Error('Temporary read error');
      if(!['PROTOCOL','LIMIT'].includes(err?.code))return release(db,site,token,'邮箱暂时不可用，保留原进度，稍后自动重试。');
      sources=rows.map(r=>({uid:r.uid,text:'',warning:'邮件格式或大小超出范围，请复核原件。'}));
    }
  }
  const statements=[];
  for(const row of rows){
    const source=sources.find(s=>s.uid===row.uid);
    if(!source)throw Error('Incomplete response');
    statements.push(await fact(env,site,box,row,source,token,attempt>1));
  }
  await db.batch(statements);
  if(!await db.prepare("SELECT 1"+pending+" LIMIT 1").bind(site).first())return release(db,site,token);
  const next=crypto.randomUUID();
  const result=await db.prepare("UPDATE mail_jobs SET token=?,expires=? WHERE site=? AND token=?")
    .bind(next,Date.now()+120000,site,token).run();
  if(result.meta.changes)await send(env,site,next,1);
}

// Only an opaque wakeup crosses the queue. No mail, attachment or account secret leaves the Worker.
export async function processQueue(batch,env){
  if(batch.queue!==(env.MAIL_QUEUE||'community-mail-analysis'))return;
  for(const message of batch.messages){
    try{await run(env,message.body||{},message.attempts||1);message.ack();}
    catch{message.retry({delaySeconds:10});}
  }
}
