import {crypt} from './route.mjs';
import {sendMail,validRecipient,validMessageId} from './send.mjs';
import {capacity,storageLimit} from '../storage/capacity.mjs';

const maxBytes=8*1024*1024,minute=60000;
const uuid=s=>typeof s==='string'&&/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(s);
const iso=n=>n?new Date(n).toISOString():'';
const pending='提交中，请查看发件记录，不要重复发送。';
const unknown='未能确认邮件服务器是否接收，请核实原邮箱，工作台不会自动重发。';
const accepted='邮件服务器已接受，请留意退信。';
const failed='未发送，请核对邮箱状态、发件权限与文件后重新预览。';
const errors={
  AUTH:'邮箱拒绝 SMTP 登录，请核对客户端授权码和 SMTP 权限。',
  RECIPIENT:'邮件服务器拒绝了收件地址，本次未提交邮件正文。',
  REJECTED:'邮件服务器拒绝接收本次邮件，请核对服务商限制。',
  CONNECT:'提交前未能连接发件服务器，请稍后重试。',
  INVALID:'邮件格式不符合发件要求，请核对收件人、主题和附件。'
};
class Problem extends Error {}
function check(test,message='请检查邮箱、站点和提交内容。'){
  if(!test)throw new Problem(message);
}
function text(value,max){
  check(typeof value==='string'&&value.length<=max&&!value.includes('\0'),'内容为空或超过长度限制。');
  return value;
}
function normalize(input,preview){
  check(input&&typeof input==='object');
  const {to=[],cc=[],bcc=[],subject='',body='',parent=''}=input;
  for(const list of [to,cc,bcc])check(Array.isArray(list));
  const all=[...to,...cc,...bcc];
  check(all.length<=20&&(!preview||to.length),'请填写收件人，每封最多 20 人。');
  check(all.every(validRecipient),'请核对邮箱地址，只填写完整地址。');
  check(new Set(all.map(a=>a.toLowerCase())).size===all.length,'收件、抄送或密送中有重复地址。');
  check(!/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(text(subject,200)),'主题包含无效字符。');
  text(body,30000);
  check(!preview||(subject.trim()&&body.trim()),'发送前请填写主题和正文。');
  check(parent===''||validMessageId(parent),'原邮件标识无效，请新建邮件。');
  return {to,cc,bcc,subject,body,parent};
}
async function allowed(env,mail){
  const targets=JSON.stringify([...mail.to,...mail.cc,...mail.bcc]);
  const stop=await env.DB.prepare('SELECT 1 FROM dev_do_not_contact WHERE email IN (SELECT value FROM json_each(?)) LIMIT 1').bind(targets).first();
  check(!stop,'所选地址中有已标记「不再联系」的联系人，未发送。');
}
async function boxFor(env,site,id,sending=false){
  check(['orbit','meadow'].includes(site)&&uuid(id));
  const box=await env.MAIL_DB.prepare('SELECT id,site,account,updated,enabled'+(sending?',provider,sealed':'')+' FROM mail_accounts WHERE id=? AND site=?').bind(id,site).first();
  check(box,'邮箱已移除或不属于该品牌，请重新选择。');
  return box;
}
async function list(db,box,view,id){
  const signature=db.prepare('SELECT signature FROM mail_signatures WHERE box=?').bind(box.id);
  const sent="status NOT IN ('draft','preview')";
  if(view==='detail'||view==='draft'||view==='accepted'){
    check(uuid(id));
    const draft=view==='draft';
    const state=draft?"status='draft'":view==='accepted'?"status='accepted'":sent;
    const row=await db.prepare('SELECT content,note,changed FROM mail_outbox WHERE box=? AND site=? AND id=? AND '+state).bind(box.id,box.site,id).first();
    check(row,'记录已变动，请刷新后再试。');
    return {item:{...JSON.parse(row.content),id,changed:row.changed,note:row.note},
      ...(draft?{signature:(await signature.first())?.signature||''}:{})};
  }
  check(id===null&&[null,'signature','drafts','history'].includes(view));
  if(view==='signature')return {signature:(await signature.first())?.signature||''};
  // Keep the original response available to open tabs. Lists in the new UI fetch
  // only visible columns, leaving bodies and Bcc in D1 until a row is opened.
  const fields=view?"json_extract(content,'$.to') AS recipients,json_extract(content,'$.subject') AS subject":"content";
  const drafts=db.prepare("SELECT id,created,changed,"+fields+" FROM mail_outbox WHERE box=? AND status='draft' ORDER BY changed DESC LIMIT 50").bind(box.id);
  const history=db.prepare("SELECT id,created,due,status,"+fields+(view?'':',note')+" FROM mail_outbox WHERE box=? AND "+sent+" ORDER BY status IN ('scheduled','sending','transmitting') DESC,changed DESC LIMIT 100").bind(box.id);
  const summary=r=>({...view?{subject:r.subject,to:JSON.parse(r.recipients)}:JSON.parse(r.content),id:r.id,created:iso(r.created)});
  const draftRow=r=>({...summary(r),changed:r.changed});
  const sentRow=r=>({...summary(r),due:iso(r.due),status:r.status==='transmitting'?'sending':r.status,note:r.note});
  if(view==='drafts')return {drafts:(await drafts.all()).results.map(draftRow)};
  if(view==='history')return {outbox:(await history.all()).results.map(sentRow)};
  const [pref,d,h]=await db.batch([signature,drafts,history]);
  return {signature:pref.results[0]?.signature||'',drafts:d.results.map(draftRow),outbox:h.results.map(sentRow)};
}
const fileKey=id=>'mail-out/v1/'+id;
async function release(env,row){
  if(!row.has_file)return;
  await env.BACKUPS.delete(fileKey(row.id));
  await env.MAIL_DB.prepare('UPDATE mail_outbox SET has_file=0 WHERE id=?').bind(row.id).run();
}
// Keep ciphertext owned by D1 until deletion succeeds. Cleanup retries interrupted deletes.
function retire(db,box,id,changed,replacement=''){
  return db.prepare("UPDATE mail_outbox SET status='preview',version='',created=0,content='{}' "+
    "WHERE id=? AND box=? AND changed=? AND status='draft' AND (?='' OR EXISTS "+
    "(SELECT 1 FROM mail_outbox WHERE id=? AND box=? AND status='draft')) RETURNING id,has_file")
    .bind(id,box,changed,replacement,replacement,box);
}
async function readFiles(env,id,files){
  const obj=await env.BACKUPS.get(fileKey(id));
  check(obj,'附件不可用，请核对原件。');
  const bytes=await fileCipher(env,id,new Uint8Array(await obj.arrayBuffer()),false);
  check(files.reduce((n,f)=>n+f.size,0)===bytes.length,'附件不完整，请核对原件。');
  return bytes;
}
async function fileCipher(env,id,data,encrypt){
  const key=await crypto.subtle.importKey('raw',Uint8Array.from(atob(env.MAIL_MASTER_V1),c=>c.charCodeAt(0)),'AES-GCM',false,['encrypt','decrypt']);
  const iv=encrypt?crypto.getRandomValues(new Uint8Array(12)):data.slice(0,12);
  const p={name:'AES-GCM',iv,additionalData:new TextEncoder().encode(fileKey(id))};
  if(!encrypt)return new Uint8Array(await crypto.subtle.decrypt(p,key,data.subarray(12)));
  const sealed=await crypto.subtle.encrypt(p,key,data);
  const payload=new Uint8Array(sealed.byteLength+12);
  payload.set(iv);payload.set(new Uint8Array(sealed),12);
  return payload;
}
async function prepare(env,box,data,files){
  const preview=data.op==='preview',db=env.MAIL_DB,mail=normalize(data.mail,preview);
  const now=Date.now(),draft=data.mail.id||'',id=crypto.randomUUID();
  const mid='<'+id+'@'+box.account.split('@')[1]+'>';
  if(draft)check(uuid(draft));
  const previous=draft&&await db.prepare("SELECT changed,has_file,json_extract(content,'$.due') AS due FROM mail_outbox WHERE id=? AND box=? AND status='draft'").bind(draft,box.id).first();
  check(!draft||previous&&data.mail.changed===previous.changed,'草稿或页面版本已变动，请先保留当前输入，再刷新核对。');
  check(!previous?.has_file&&!previous?.due||data.mail.fullDraft===true,'此草稿含附件或定时设置，请刷新工作台后重开草稿。');
  let due=0;
  if(data.mail.due){
    const at=Date.parse(data.mail.due);
    check(typeof data.mail.due==='string'&&data.mail.due.endsWith('Z')&&Number.isFinite(at),'请核对定时时间。');
    if(preview){
      check(at>=now+minute&&at<=now+30*86400000,'定时时间须为 1 分钟后至未来 30 天内。');
      due=at;
    }else mail.due=iso(at);
  }
  if(!preview&&draft&&!files.length&&!previous.has_file){
    const stamp=Math.max(now,previous.changed+1);
    const changed=await db.prepare("UPDATE mail_outbox SET content=?,changed=? WHERE id=? AND box=? AND status='draft' AND changed=?")
      .bind(JSON.stringify(mail),stamp,draft,box.id,previous.changed).run();
    check(changed.meta.changes,'草稿已变动。');
    return {id:draft,changed:stamp,message:'已保存草稿。'};
  }
  if(preview){
    check(box.enabled,'此邮箱已暂停。');
    await allowed(env,mail);
  }
  if(preview||files.length){
    check(files.length<=10&&files.reduce((sum,f)=>sum+f.size,0)<=maxBytes,'每封最多携带 10 个附件，合计不超过 8 MiB。');
    mail.files=files.map(file=>{
      check(file.size&&file.name?.trim()&&file.name.length<=180&&!/[\\/\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(file.name),'请核对附件大小和文件名。');
      return {name:file.name,size:file.size};
    });
  }
  if(files.length){
    const {bytes,estimate}=await capacity(env);
    check((estimate??bytes)+files.reduce((n,f)=>n+f.size,28)<storageLimit*.95,'文件存储将达到 95%，请先清理附件。');
  }
  // Stage a new encrypted attachment version before replacing the old draft.
  // An interrupted upload has no valid sender version and expires as a preview.
  const staged=!preview&&(files.length>0||!!draft);
  await db.prepare('INSERT INTO mail_outbox(id,box,site,version,mid,content,created,changed,due,status,draft,draft_time,has_file) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)')
    .bind(id,box.id,box.site,staged?'':box.updated,mid,JSON.stringify(mail),now,now,due,preview||staged?'preview':'draft',preview?draft:'',preview&&previous?previous.changed:0,+!!files.length).run();
  if(files.length){
    const bytes=await new Blob(files).arrayBuffer();
    await env.BACKUPS.put(fileKey(id),await fileCipher(env,id,bytes,true));
  }
  if(staged){
    const promote=db.prepare("UPDATE mail_outbox SET status='draft',version=? WHERE id=? AND status='preview' AND version='' "+
      "AND (?='' OR EXISTS (SELECT 1 FROM mail_outbox WHERE id=? AND box=? AND changed=? AND status='draft'))")
      .bind(box.updated,id,draft,draft,box.id,previous?.changed||0);
    const [saved,old]=await db.batch(draft?[promote,retire(db,box.id,draft,previous.changed,id)]:[promote]);
    if(!saved.meta.changes)await release(env,{id,has_file:files.length}).catch(()=>{});
    check(saved.meta.changes,'草稿已在其他窗口修改，请刷新后核对。');
    if(old?.results[0])await release(env,old.results[0]).catch(()=>{});
  }
  return {id,changed:now,message:preview?'请核对本次邮件，预览 10 分钟内有效。':'已保存草稿。'};
}
async function deliver(env,row){
  const db=env.MAIL_DB,mail=JSON.parse(row.content);
  let status='failed',message=failed,transmitting=false;
  try{
    const box=await boxFor(env,row.site,row.box,true);
    check(box.enabled&&box.updated===row.version,'发件邮箱已暂停或授权发生变化，请重新确认。');
    const secret=await crypt(env,box);
    const files=[];
    if(mail.files.length){
      const bytes=await readFiles(env,row.id,mail.files);
      let start=0;
      for(const f of mail.files){
        files.push({name:f.name,bytes:bytes.subarray(start,start+f.size)});
        start+=f.size;
      }
    }
    await allowed(env,mail);
    const sent=await sendMail(box,secret,{...mail,files,mid:row.mid},async()=>{
      await allowed(env,mail);
      const claim=await db.prepare("UPDATE mail_outbox SET status='transmitting',changed=? WHERE id=? AND box=? AND status='sending' "+
        "AND EXISTS(SELECT 1 FROM mail_accounts WHERE id=? AND site=? AND enabled=1 AND updated=?)")
        .bind(Date.now(),row.id,box.id,box.id,box.site,row.version).run();
      transmitting=claim.meta.changes===1;
      return transmitting;
    });
    if(sent){status='accepted';message=accepted;}
  }catch(e){
    if(e.code==='UNKNOWN'||transmitting&&e.code!=='REJECTED'){status='unknown';message=unknown;}
    else if(e instanceof Problem)message=e.message;
    else if(Object.hasOwn(errors,e.code))message=errors[e.code];
  }
  const writes=[db.prepare("UPDATE mail_outbox SET status=?,note=?,changed=? WHERE id=? AND status IN ('sending','transmitting')").bind(status,message,Date.now(),row.id)];
  if(status==='accepted'){
    if(row.draft)writes.push(retire(db,row.box,row.draft,row.draft_time));
    writes.push(db.prepare('UPDATE mail_accounts SET next_at=0 WHERE id=? AND enabled=1 AND started=1').bind(row.box));
  }
  const [,prior]=await db.batch(writes);
  if(prior?.results[0])await release(env,prior.results[0]).catch(()=>{});
  await release(env,row).catch(()=>{});
  return {status,message};
}
async function confirm(env,box,id,ctx){
  const now=Date.now(),db=env.MAIL_DB;
  const row=await db.prepare("UPDATE mail_outbox SET status=CASE WHEN due>0 THEN 'scheduled' ELSE 'sending' END,changed=?,note=CASE WHEN due>0 THEN '已定时，可在发件记录取消。' ELSE ? END "+
    "WHERE id=? AND box=? AND site=? AND status='preview' AND version<>'' AND created>? AND (due=0 OR due>?) AND version=? "+
    "AND (draft='' OR (EXISTS(SELECT 1 FROM mail_outbox d WHERE d.id=mail_outbox.draft AND d.status='draft' AND d.changed=mail_outbox.draft_time) "+
    "AND NOT EXISTS(SELECT 1 FROM mail_outbox x WHERE x.draft=mail_outbox.draft AND x.draft_time=mail_outbox.draft_time "+
    "AND x.status IN ('scheduled','sending','transmitting','accepted','unknown')))) RETURNING *")
    .bind(now,pending,id,box.id,box.site,now-10*minute,now,box.updated).first();
  check(row,'预览已过期、已确认或邮箱已变动。请先查看发件记录，不要重复发送。');
  if(row.due)return {status:row.status,message:row.note};
  const job=deliver(env,row);
  ctx?.waitUntil(job.then(()=>{},()=>{}));
  return await job;
}
async function cleanup(env,now){
  const db=env.MAIL_DB;
  await db.batch([
    db.prepare("UPDATE mail_outbox SET status='unknown',note=? WHERE status='transmitting' AND changed<?").bind(unknown,now-5*minute),
    db.prepare("UPDATE mail_outbox SET status='failed',note=? WHERE status='sending' AND changed<?").bind(failed,now-5*minute)
  ]);
  const stale=await db.prepare("SELECT id,has_file FROM mail_outbox WHERE has_file=1 AND ((status='preview' AND created<?) OR status IN ('failed','accepted','unknown','cancelled')) LIMIT 12")
    .bind(now-10*minute).all();
  for(const row of stale.results)await release(env,row);
  await db.prepare("DELETE FROM mail_outbox WHERE status='preview' AND created<? AND has_file=0").bind(now-10*minute).run();
}
export async function tickMail(env,minuteNumber){
  const now=Date.now();
  const row=await env.MAIL_DB.prepare("UPDATE mail_outbox SET status='sending',changed=?,note=? WHERE id=(SELECT id FROM mail_outbox "+
    "WHERE status='scheduled' AND due<=? ORDER BY due,id LIMIT 1) AND status='scheduled' RETURNING *").bind(now,pending,now).first();
  if(row)await deliver(env,row);
  if(minuteNumber%5===2)await cleanup(env,now);
}
export async function correspondence(req,url,env,safe,bounded,ctx){
  if(url.pathname!=='/api/correspondence')return null;
  const json=(data,status=200)=>Response.json(data,{status,headers:safe});
  try{
    if(req.method==='GET'){
      const p=url.searchParams;
      check([...p.keys()].every(k=>['site','box','view','id'].includes(k)&&p.getAll(k).length===1));
      return json(await list(env.MAIL_DB,await boxFor(env,p.get('site'),p.get('box')),p.get('view'),p.get('id')));
    }
    if(req.method!=='POST')return json({error:'不支持的操作。'},405);
    if(url.search||req.headers.get('origin')!==url.origin||req.headers.get('x-exportcrm')!=='1')return json({error:'请从本人登录的工作台操作。'},403);
    const type=req.headers.get('content-type')||'',multipart=type.startsWith('multipart/form-data;');
    check(multipart||type.split(';')[0]==='application/json');
    const raw=await bounded(req,multipart?maxBytes+256*1024:256*1024);
    const form=multipart?await new Response(raw,{headers:{'Content-Type':type}}).formData():null;
    const data=JSON.parse(form?form.get('data'):new TextDecoder().decode(raw));
    const box=await boxFor(env,data?.site,data?.box),db=env.MAIL_DB;
    const {op,id}=data;
    check(op==='draft'||multipart===(op==='preview'));
    if(op==='signature'){
      await db.prepare('INSERT INTO mail_signatures(box,signature) VALUES(?,?) ON CONFLICT(box) DO UPDATE SET signature=excluded.signature')
        .bind(box.id,text(data.signature,2000)).run();
      return json({message:'已保存当前邮箱的签名。'});
    }
    if(op==='preview'||op==='draft')return json(await prepare(env,box,data,form?.getAll('file')||[]));
    check(uuid(id));
    if(op==='draft-files'){
      check(Number.isSafeInteger(data.changed));
      const row=await db.prepare("SELECT content FROM mail_outbox WHERE id=? AND box=? AND site=? AND changed=? AND status='draft' AND has_file=1")
        .bind(id,box.id,box.site,data.changed).first();
      check(row,'草稿已变动，请重新打开。');
      return new Response(await readFiles(env,id,JSON.parse(row.content).files),
        {headers:{...safe,'Content-Type':'application/octet-stream','Cache-Control':'private, no-store'}});
    }
    if(op==='confirm'){
      check(box.enabled,'此邮箱已暂停。');
      return json(await confirm(env,box,id,ctx));
    }
    if(op==='discard'){
      check(Number.isSafeInteger(data.changed),'未能核对草稿版本，请刷新后重试。');
      const removed=await retire(db,box.id,id,data.changed).first();
      check(removed,'草稿已变动，请刷新。');
      await release(env,removed).catch(()=>{});
      return json({message:'草稿已删除。'});
    }
    check(op==='cancel');
    const row=await db.prepare("UPDATE mail_outbox SET status='cancelled',changed=?,note='已取消' WHERE id=? AND box=? AND status='scheduled' RETURNING *")
      .bind(Date.now(),id,box.id).first();
    check(row,'邮件已变动或开始提交，请刷新发件记录核对。');
    await release(env,row).catch(()=>{});
    return json({message:'已取消定时发送。'});
  }catch(e){
    if(e instanceof Problem)return json({error:e.message},400);
    if(e instanceof RangeError)return json({error:'邮件过大，请减小附件。'},413);
    if(e instanceof SyntaxError)return json({error:'提交内容格式无效。'},400);
    return json({error:'未能确认操作结果。发送前请先核对发件记录，避免重复发送。'},503);
  }
}
