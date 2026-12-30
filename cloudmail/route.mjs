import registry from '../core/brands.json' with {type:'json'};
import {brandOf} from '../core/identity.mjs';
import {readMailbox} from './imap.mjs';
import {mailAnchor} from './anchor.mjs';
import {mailContacts} from './signals.mjs';
import setup from './index.html';
import style from './style.css';
import client from './app.js';
import compose from './compose.js';
import mailCRM from './mail-crm.js';
import composeStyle from './compose.css';
import read from './read.js';
import decode from './mail-decode.js';
import pdfView from './pdf-view.js';
import pdfStyle from './pdf-view.css';

const assets=new Map([
  ['/cloud-mail-assets/mail-crm.js',[mailCRM,'text/javascript']],
  ['/cloud-mail-assets/read.js',[read,'text/javascript']],['/cloud-mail-assets/mail-decode.js',[decode,'text/javascript']],
  ['/cloud-mail-assets/pdf-view.js',[pdfView,'text/javascript']],['/cloud-mail-assets/pdf-view.css',[pdfStyle,'text/css']],
  ['/cloud-mail-assets/compose.js',[compose,'text/javascript']],['/cloud-mail-assets/compose.css',[composeStyle,'text/css']],
  ['/mail-setup',[setup,'text/html']],['/cloud-mail',[setup,'text/html']],
  ['/cloud-mail-assets/style.css',[style,'text/css']],['/cloud-mail-assets/app.js',[client,'text/javascript']]
]);
const encoder=new TextEncoder();
const errors={
  AUTH:'邮箱拒绝登录。请核对完整地址、IMAP 权限和客户端授权码，再更换授权码。',
  CONNECT:'云端暂时无法连接邮箱服务商，请稍后重试。',
  TIMEOUT:'连接邮箱服务商超时，请稍后重试。',
  FOLDER:'未能只读打开邮件文件夹，请核对 IMAP 权限及已发送文件夹。',
  PROTOCOL:'邮箱服务器返回了无法识别的响应，请稍后重试。',
  LIMIT:'邮箱服务器返回的数据量过大，本次未能完成同步。'
};
class Problem extends Error {
  constructor(message,status=400){super(message);this.status=status;}
}
function failure(error){return Object.hasOwn(errors,error?.code)?errors[error.code]:'云端邮箱暂时不可用，请稍后重试。';}
function checkSite(site){
  if(!['orbit','meadow'].includes(site))throw new Problem('请选择 Orbit 或 Meadow。');
}
function requireId(id){
  if(typeof id!=='string'||!/^[a-f0-9-]{36}$/.test(id))throw new Problem('请重新选择云端邮箱。');
}
function validateAccount(data){
  const account=typeof data.account==='string'?data.account.trim().toLowerCase():'';
  if(!/^[a-z0-9_+%.-]{1,64}@[a-z0-9-]+(?:\.[a-z0-9-]+)+$/.test(account)||account.length>254||
      account.includes('..')||account.startsWith('.')||account.includes('.@'))throw new Problem('请填写完整的邮箱地址。');
  const {site,provider,purpose}=data;
  const domain=account.split('@')[1],owner=brandOf(domain);
  const hosts={'gmail.com':'gmail','googlemail.com':'gmail'};
  if(!['tencent','aliyun','gmail'].includes(provider)||!['editor','customer','mixed','prospect'].includes(purpose))
    throw new Problem('请核对服务商及邮箱用途。');
  if((owner&&(owner!==site||registry[owner].provider&&registry[owner].provider!==provider))||
     (Object.hasOwn(hosts,domain)&&hosts[domain]!==provider))throw new Problem('邮箱与品牌或服务商不匹配。');
  return account;
}
function password(input,provider){
  if(typeof input!=='string'||!/^[ -~]{1,256}$/.test(input)||!input.trim())throw new Problem('请使用邮箱服务商生成的客户端专用密码。');
  return provider==='gmail'?input.replaceAll(' ',''):input.trim();
}

export async function crypt(env,box,secret){
  const raw=Uint8Array.from(atob(env.MAIL_MASTER_V1),c=>c.charCodeAt(0));
  if(raw.length!==32)throw new Error('key');
  const key=await crypto.subtle.importKey('raw',raw,'AES-GCM',false,['encrypt','decrypt']);
  raw.fill(0);
  const additionalData=encoder.encode(JSON.stringify(['ExportCRM.Mail.v1',box.id,box.site,box.account,box.provider]));
  if(secret!==undefined){
    const iv=crypto.getRandomValues(new Uint8Array(12));
    const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData},key,encoder.encode(secret));
    return btoa(String.fromCharCode(...iv,...new Uint8Array(ciphertext)));
  }
  const bytes=Uint8Array.from(atob(box.sealed),c=>c.charCodeAt(0));
  const clear=await crypto.subtle.decrypt({name:'AES-GCM',iv:bytes.subarray(0,12),additionalData},key,bytes.subarray(12));
  return new TextDecoder().decode(clear);
}

async function list(env,url){
  const q=url.searchParams,site=q.get('site'),id=q.get('id');
  checkSite(site);
  if([...q.keys()].some(k=>!['site','id','folder','offset','q','open'].includes(k)||q.getAll(k).length!==1))
    throw new Problem('查询条件不正确。');
  const anchor=q.get('open');
  if(anchor!==null&&(!id||!q.get('folder')||!/^[1-9]\d{0,9}\.[a-f0-9]{64}$/.test(anchor)||q.get('q')||Number(q.get('offset'))))
    throw new Problem('原邮件链接不完整，请从关联记录重新进入。');
  const db=env.MAIL_DB;
  const data=await db.prepare("SELECT id,site,account,provider,purpose,enabled,started,updated,last_sync,issue,more,held_until,next_at,"+
    "(SELECT count(*) FROM mail_headers WHERE box=a.id AND folder='inbox') AS inbox,"+
    "(SELECT count(*) FROM mail_headers WHERE box=a.id AND folder='sent') AS sent "+
    "FROM mail_accounts a WHERE site=? ORDER BY account").bind(site).all();
  const now=Date.now();
  const accounts=data.results.map(({held_until,next_at,...row})=>({
    ...row,enabled:!!row.enabled,started:!!row.started,more:!!row.more,
    syncing:held_until>now,interrupted:held_until>0&&held_until<=now,
    retry_after:Math.max(0,Math.ceil((held_until-now)/1000)),
    next_at:next_at?new Date(next_at).toISOString():''
  }));
  if(id===null&&(!q.has('folder')||!accounts.length))return {accounts};
  if(id!==null)requireId(id);
  const box=id===null?accounts[0]:accounts.find(a=>a.id===id);
  if(!box)throw new Problem('此品牌下没有该云端邮箱。',404);
  const folder=q.get('folder')||'inbox',offset=q.get('offset')||'0';
  if(!['inbox','sent'].includes(folder)||!/^\d{1,8}$/.test(offset))throw new Problem('文件夹或页码无效。');
  const search=(q.get('q')||'').trim().toLowerCase();
  if(search.length>128)throw new Problem('搜索词过长。');
  const filter=' FROM mail_headers WHERE box=? AND folder=?'+(anchor?' AND uid=?':search?' AND (instr(lower(subject),?) OR instr(lower(sender),?) OR instr(lower(recipient),?))':'');
  const args=anchor?[box.id,folder,Number(anchor.split('.')[0])]:search?[box.id,folder,search,search,search]:[box.id,folder];
  const total=anchor?1:search?(await db.prepare('SELECT COUNT(*) AS n'+filter).bind(...args).first()).n:box[folder];
  const mail=await db.prepare('SELECT uid,date,subject,sender AS "from",recipient AS "to",mid,unread'+filter+' ORDER BY uid DESC LIMIT 30 OFFSET ?')
    .bind(...args,Number(offset)).all();
  if(anchor){
    const row=mail.results[0];
    if(!row||anchor!==await mailAnchor(site,box.id,folder,row.uid,row.mid,row.date))
      throw new Problem('原邮件已移除或索引已变化。请同步邮箱后，从关联记录重新打开。',409);
  }
  if(env.CRM&&box.purpose==='customer'&&mail.results.length){
    const mids=mail.results.map(m=>m.mid).filter(Boolean);
    const links=await env.CRM.prepare("SELECT r.mid,r.email,r.deal_id FROM crm_deal_mail_refs r JOIN crm_active_deals d ON d.site=r.site AND d.id=r.deal_id WHERE r.site=? AND r.mid IN (SELECT value FROM json_each(?))")
      .bind(site,JSON.stringify(mids)).all().catch(()=>null);
    for(const m of mail.results){
      const peers=mailContacts(folder==='sent'?m.to:m.from,box.account);
      const hits=links?.results.filter(r=>r.mid===m.mid&&peers.includes(r.email.toLowerCase()));
      if(hits?.length===1)m.deal_id=hits[0].deal_id;
    }
  }
  return {accounts,selected:box.id,total,...(anchor?{open:anchor}:{}),messages:mail.results.map(row=>({...row,unread:!!row.unread}))};
}

async function save(env,input){
  const {site,op}=input,db=env.MAIL_DB;
  let box;
  if(op==='add'){
    const account=validateAccount(input);
    if(await db.prepare('SELECT 1 FROM mail_accounts WHERE account=?').bind(account).first())
      throw new Problem('该地址已接入云端。请切换到对应品牌更换授权码。',409);
    box={id:crypto.randomUUID(),site,account,provider:input.provider,purpose:input.purpose};
  }else{
    requireId(input.id);
    box=await db.prepare('SELECT id,site,account,provider,purpose,updated FROM mail_accounts WHERE site=? AND id=?').bind(site,input.id).first();
    if(!box)throw new Problem('该云端邮箱不存在，请刷新。',404);
  }
  const secret=password(input.secret,box.provider);
  const sealed=await crypt(env,box,secret);
  try{await readMailbox({provider:box.provider,account:box.account,secret,folder:'inbox',verifyOnly:true});}
  catch(err){throw new Problem(failure(err)+' 未保存本次更改。',err?.code==='AUTH'?400:502);}
  const now=new Date().toISOString();
  const statement=op==='add'?
    db.prepare('INSERT INTO mail_accounts(id,site,account,provider,purpose,sealed,updated) VALUES(?,?,?,?,?,?,?) ON CONFLICT(account) DO NOTHING')
      .bind(box.id,site,box.account,box.provider,box.purpose,sealed,now):
    db.prepare("UPDATE mail_accounts SET sealed=?,updated=?,issue='',lease='',held_until=0,next_at=0 WHERE site=? AND id=? AND updated=?")
      .bind(sealed,now,site,box.id,box.updated);
  if(!(await statement.run()).meta.changes)throw new Problem('邮箱设置已经变更，请刷新后核对。',409);
  return {id:box.id,message:op==='add'?'云端邮箱已验证。点击首次同步后开始只读同步。':'云端授权码已更新。'};
}

function addPage(db,statements,box,folder,prior,page){
  const where='EXISTS(SELECT 1 FROM mail_accounts WHERE id=? AND site=? AND lease=? AND enabled=1)';
  const guard=[box.id,box.site,box.lease];
  if(prior&&prior.validity!==page.validity)
    statements.push(db.prepare('DELETE FROM mail_headers WHERE box=? AND folder=? AND '+where).bind(box.id,folder,...guard));
  if(!page.messages.length)return;
  const rows=page.messages.map(m=>[m.uid,m.date,m.subject,m.from,m.to,m.mid,m.unread?1:0]);
  const sql="INSERT INTO mail_headers(box,folder,uid,date,subject,sender,recipient,mid,unread) SELECT ?,?,"+
    [0,1,2,3,4,5,6].map(i=>"json_extract(value,'$["+i+"]')").join(',')+
    " FROM json_each(?) WHERE "+where+" ON CONFLICT(box,folder,uid) DO UPDATE SET unread=excluded.unread";
  statements.push(db.prepare(sql).bind(box.id,folder,JSON.stringify(rows),...guard));
}

async function sync(env,site,id,auto=false,ctx){
  const db=env.MAIL_DB,now=Date.now();
  const box=await db.prepare("UPDATE mail_accounts SET lease=?,held_until=?,started=1 WHERE site=? AND id=? AND enabled=1 AND held_until<=?"+
    (auto?" AND started=1 AND next_at<=?":"")+" RETURNING *")
    .bind(crypto.randomUUID(),now+45000,site,id,now,...(auto?[now]:[])).first();
  if(!box){
    if(auto)return;
    const state=await db.prepare("SELECT enabled,held_until FROM mail_accounts WHERE site=? AND id=?").bind(site,id).first();
    if(!state)throw new Problem('当前品牌下没有该邮箱，请重新选择。',404);
    if(!state.enabled)throw new Problem('此邮箱已暂停，请先恢复同步。',409);
    if(state.held_until>now)return {id,pending:true,message:'云端正在同步，请等待列表自动更新。'};
    return {id,message:'上一次同步已结束，正在刷新列表。'};
  }
  const job=readBatch(env,box,now,auto);
  if(!ctx)return job;
  // Keep the batch alive even if the browser leaves. Status is persisted on the account.
  ctx.waitUntil(job.catch(e=>{if(!(e instanceof Problem))console.warn('cloud-mail batch failed');}));
  return {id,pending:true,message:'云端已开始同步。'};
}

async function readBatch(env,box,startedAt,auto){
  const {id,site}=box,db=env.MAIL_DB;
  const guard=[id,site,box.lease];
  try{
    const secret=await crypt(env,box);
    const cursors=JSON.parse(box.cursors);
    const folders=cursors.resume==='sent'?['sent','inbox']:['inbox','sent'];
    for(const [i,folder] of folders.entries()){
      const statements=[];
      let page;
      try{
        page=await readMailbox({account:box.account,provider:box.provider,secret,folder,cursor:cursors[folder]||null});
      }catch(err){
        const issue=(folder==='sent'?'已发送':'收件箱')+' · '+failure(err);
        const stop=err?.code==='AUTH';
        delete cursors.resume;
        await db.prepare("UPDATE mail_accounts SET cursors=?,issue=?,started=?,next_at=?,lease='',held_until=0 WHERE id=? AND site=? AND lease=?")
          .bind(JSON.stringify(cursors),issue,stop?0:1,Date.now()+1800000,...guard).run();
        throw new Problem(issue,502);
      }
      addPage(db,statements,box,folder,cursors[folder],page);
      cursors[folder]={validity:page.validity,high:page.high,before:page.before,more:page.more};
      // Commit each folder independently. Reserve 18 s for IMAP within the 30 s HTTP background window.
      if(i===0)cursors.resume=folders[1];
      else delete cursors.resume;
      const finish=i===1||(!auto&&Date.now()-startedAt>=8000);
      const more=!!(cursors.resume||cursors.inbox?.more||cursors.sent?.more);
      const next=Date.now()+(more?240000:box.purpose==='customer'?300000:900000);
      const release=finish?",lease='',held_until=0":"";
      statements.push(db.prepare("UPDATE mail_accounts SET cursors=?,more=?,last_sync=?,issue='',next_at=?"+release+" WHERE id=? AND site=? AND lease=? AND enabled=1")
        .bind(JSON.stringify(cursors),more?1:0,new Date().toISOString(),next,...guard));
      const results=await db.batch(statements);
      if(!results.at(-1).meta.changes)throw new Problem('设置已更改，已停止本次同步。',409);
      if(finish)return {id,more,message:more?'本批已同步，仍有历史邮件待补齐。':'两个文件夹的邮件索引已更新。'};
    }
  }catch(err){
    if(err instanceof Problem)throw err;
    await db.prepare("UPDATE mail_accounts SET lease='',held_until=0,issue=?,next_at=? WHERE id=? AND site=? AND lease=?")
      .bind('云端处理未完成，请稍后重试。',Date.now()+1800000,...guard).run();
    throw err;
  }
}

export async function tick(env){
  const now=Date.now();
  const job=await env.MAIL_DB.prepare('SELECT id,site,purpose FROM mail_accounts WHERE enabled=1 AND started=1 AND next_at<=? AND held_until<=? ORDER BY next_at,id LIMIT 1')
    .bind(now,now).first();
  if(job)try{
    const done=await sync(env,job.site,job.id,true);
    if(done&&job.purpose==='customer')return job.site;
  }catch(error){if(!(error instanceof Problem))throw new Error('Mailbox job unavailable');}
}

async function change(env,data,ctx){
  const {site,id,op}=data;
  checkSite(site);
  const fields=op==='add'?['op','site','provider','account','purpose','secret']:
    op==='replace'?['op','site','id','secret']:['op','site','id'];
  if(Object.keys(data).some(k=>!fields.includes(k)))throw new Problem('请刷新邮箱设置页。');
  if(op==='add'||op==='replace')return save(env,data);
  requireId(id);
  if(op==='sync')return sync(env,site,id,false,ctx);
  if(!['pause','resume','remove'].includes(op))throw new Problem('操作无效。');
  const db=env.MAIL_DB;
  const query=op==='remove'?db.prepare("DELETE FROM mail_accounts WHERE site=? AND id=? AND NOT EXISTS(SELECT 1 FROM mail_outbox WHERE box=? AND (status IN ('scheduled','sending','transmitting') OR has_file=1))").bind(site,id,id):
    db.prepare("UPDATE mail_accounts SET enabled=?,lease='',held_until=0,next_at=0,updated=? WHERE site=? AND id=?")
      .bind(op==='resume'?1:0,new Date().toISOString(),site,id);
  if(!(await query.run()).meta.changes)throw new Problem(op==='remove'?'请先取消待发邮件、处理带附件的草稿，并等待预览附件清理完成后再移除。':'此品牌下没有该云端邮箱。',404);
  return {id,message:op==='remove'?'已移除云端连接及索引。':op==='pause'?'云端同步已暂停。':'已恢复云端连接。'};
}

export async function cloudMail(req,url,env,safe,bounded,ctx){
  const asset=assets.get(url.pathname);
  if(asset){
    if(!['GET','HEAD'].includes(req.method))return new Response(null,{status:405,headers:safe});
    return new Response(req.method==='HEAD'?null:asset[0],{headers:{...safe,'Content-Type':asset[1]+'; charset=utf-8'}});
  }
  if(url.pathname!=='/api/cloud-mail')return null;
  const respond=(data,status=200)=>Response.json(data,{status,headers:safe});
  try{
    if(req.method==='GET')return respond(await list(env,url));
    if(req.method!=='POST')return respond({error:'不支持的操作。'},405);
    if(req.headers.get('origin')!==url.origin||req.headers.get('x-exportcrm')!=='1')
      return respond({error:'请在本人登录的工作台操作。'},403);
    if(url.search||req.headers.get('content-type')?.split(';')[0].trim()!=='application/json')
      throw new Problem('请通过云端邮箱设置表单提交。');
    let input;
    try{input=JSON.parse(new TextDecoder().decode(await bounded(req,4096)));}
    catch{throw new Problem('设置内容无效或超过限制。');}
    if(!input||Array.isArray(input)||typeof input!=='object')throw new Problem('请求格式无效。');
    const result=await change(env,input,ctx);
    return respond(result,result.pending?202:200);
  }catch(e){
    return e instanceof Problem?respond({error:e.message},e.status):respond({error:'云端邮箱暂时不可用。请刷新核对是否已保存。'},503);
  }
}
