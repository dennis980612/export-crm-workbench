import html from './index.html';
import css from './style.css';
import js from './app.js';
import {mailFiles} from '../cloudmail/files.mjs';
import {dimensions} from '../cloudmail/mime.mjs';
import {capacity,usage,storageLimit as limit} from './capacity.mjs';

const assets=new Map([
  ['/storage',[html,'text/html']],['/storage-assets/app.js',[js,'text/javascript']],
  ['/storage-assets/style.css',[css,'text/css']]
]);
const sites=['orbit','meadow','beacon'];
const databases={DB:'工作台',MAIL_DB:'云端邮件',CRM:'客户与询盘',CMS:'网站内容'};
const maxFile=10*1024*1024;
const maxImages=12, imagePath='/api/storage/quote-images';
const uuid=value=>typeof value==='string'&&/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(value);
class Problem extends Error {}
function checkSite(site){
  if(!sites.includes(site))throw new Problem('请重新选择站点。');
  return site;
}
// Object keys are never supplied by the client. Backups and reader assets have other prefixes.
function key(site,id){
  if(!uuid(id))throw new Problem('附件编号无效。');
  return 'attachments/v1/'+checkSite(site)+'/'+id;
}
async function overview(env,site){
  const [{bytes,estimate},dbs,groups,files]=await Promise.all([
    capacity(env),
    Promise.all(Object.entries(databases).map(async ([binding,name])=>{
      const {meta}=await env[binding].prepare('SELECT 1').all();
      return {name,bytes:meta.size_after,limit:500_000_000};
    })),
    env.DB.prepare("SELECT site,COUNT(*) AS count,SUM(size) AS bytes FROM desk_files WHERE state='ready' GROUP BY site").all(),
    env.DB.prepare("SELECT id,name,size,source,created,expires,(SELECT json_group_array(json_object('kind',q.kind,'id',q.target)) "+
      "FROM desk_quote_images q WHERE q.site=f.site AND q.file_id=f.id) AS links FROM desk_files f WHERE site=? AND state='ready' ORDER BY created DESC,id").bind(site).all()
  ]);
  const brands=sites.map(s=>groups.results.find(b=>b.site===s)||{site:s,bytes:0,count:0});
  return {site,bytes,estimate,limit,dbs,brands,files:files.results.map(f=>({...f,links:JSON.parse(f.links)})),other:Math.max(0,bytes-brands.reduce((n,b)=>n+b.bytes,0))};
}
async function target(env,fields){
  const site=checkSite(fields.site),kind=fields.kind,raw=fields.id,id=Number(raw);
  if(site==='beacon'||!['quote','deal'].includes(kind)||!['string','number'].includes(typeof raw)||
     !Number.isSafeInteger(id)||id<1||String(id)!==String(raw))throw new Problem('请核对品牌、询盘和报价版本。');
  const table=kind==='quote'?'crm_visible_quotes':'crm_active_deals';
  if(!await env.CRM.prepare('SELECT id FROM '+table+' WHERE site=? AND id=?').bind(site,id).first())
    throw new Problem('未找到当前品牌的询盘或报价版本，请保存后重试。');
  return {site,kind,id};
}
function imageType(file,data){
  const ext=file.name.trim().toLowerCase().match(/\.(png|jpe?g|webp)$/)?.[1].replace('jpeg','jpg');
  const type=ext==='jpg'?'image/jpeg':'image/'+ext;
  if(!ext||(file.type&&file.type!=='application/octet-stream'&&file.type!==type))
    throw new Problem('请使用 JPG、PNG 或静态 WebP 原图。');
  let size;
  try{size=dimensions(new Uint8Array(data),ext);}catch{size=null;}
  if(!size?.[0]||!size[1]||Math.max(...size)>16384||size[0]*size[1]>48000000)
    throw new Problem('图片格式或尺寸异常，请核对原件后再试。');
  return type;
}
const imageQuery="SELECT i.file_id AS id,i.name,f.size,i.type,i.created FROM desk_quote_images i JOIN desk_files f "+
  "ON f.site=i.site AND f.id=i.file_id WHERE i.site=? AND i.kind=? AND i.target=? AND f.state='ready'";
const space="(SELECT count(*) FROM desk_quote_images WHERE site=? AND kind=? AND target=?)<?";
function linkImage(db,ref,file,state){
  return db.prepare("INSERT OR IGNORE INTO desk_quote_images(site,kind,target,file_id,name,type,created) "+
    "SELECT site,?,?,id,?,?,? FROM desk_files WHERE site=? AND id=? AND state=? AND "+space)
    .bind(ref.kind,ref.id,file.name,file.type,file.created,ref.site,file.id,state,ref.site,ref.kind,ref.id,maxImages);
}
async function attachExisting(db,ref,file){
  const {site,kind,id}=ref;
  const [insert,,found]=await db.batch([
    linkImage(db,ref,file,'ready'),
    db.prepare("UPDATE desk_files SET expires='' WHERE site=?1 AND id=?2 AND state='ready' AND expires<>'' AND EXISTS "+
      "(SELECT 1 FROM desk_quote_images WHERE site=?1 AND file_id=?2 AND kind=?3 AND target=?4)").bind(site,file.id,kind,id),
    db.prepare(imageQuery+' AND i.file_id=?').bind(site,kind,id,file.id)
  ]);
  if(!found.results.length)throw new Problem('最多关联 12 张原图，或原件已变动，请刷新核对。');
  return {message:insert.meta.changes?'已关联原图，复用已有文件。':'已有关联，未重复保存。',file:found.results[0]};
}
async function upload(env,form,ref){
  const site=checkSite(form.get('site')),retention=form.get('retention'),file=form.get('file');
  if(form.getAll('site').length!==1||form.getAll('file').length!==1||(!ref&&!['keep','temp'].includes(retention))||
    !file?.size||file.size>maxFile||!file.name?.trim()||file.name.length>200||/[/\\\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(file.name))
    throw new Problem('请选择一个非空文件，文件名最多 200 字，文件不超过 10 MiB。');
  let source=ref?(ref.kind==='quote'?'报价原图':'询盘原图'):'手动上传';
  if(form.has('box')){
    const box=await env.MAIL_DB.prepare('SELECT account FROM mail_accounts WHERE site=? AND id=? AND enabled=1').bind(site,form.get('box')).first();
    if(!box)throw new Problem('邮箱与品牌不匹配或已暂停。');
    source='邮件 · '+box.account;
  }
  const data=await file.arrayBuffer();
  const type=ref?imageType(file,data):null;
  const digest=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',data)),b=>b.toString(16).padStart(2,'0')).join('');
  const db=env.DB,now=Date.now(),id=crypto.randomUUID(),temp=!ref&&retention==='temp';
  const image=ref&&{id,name:file.name.trim(),size:file.size,type,created:new Date(now).toISOString()};
  const existing=await db.prepare('SELECT id,expires,state FROM desk_files WHERE site=? AND digest=?').bind(site,digest).first();
  if(existing){
    if(existing.state!=='ready')throw new Problem('相同文件正在处理，请稍后刷新。');
    if(ref)return attachExisting(db,ref,{...image,id:existing.id});
    if(!temp&&existing.expires){
      await change(env,site,'keep',[existing.id]);
      return {message:'相同附件已转为长期保存，未重复上传。'};
    }
    return {message:'当前站点已有相同内容的附件，未重复保存。'};
  }
  // The R2 listing is not transactional. Reserve bytes in D1 and include files
  // already uploading or admitted while the bucket was being counted.
  const start=await db.prepare("SELECT strftime('%Y-%m-%dT%H:%M:%fZ','now') AS stamp,json_group_array(id) AS pending FROM desk_files WHERE state='upload'").first();
  const {bytes,estimate}=await capacity(env);
  const projected=(estimate??bytes)+file.size;
  if(projected>=limit*.95)throw new Problem('文件存储将达到 95%，请先清理附件。');
  if(temp&&projected>=limit*.85)throw new Problem('文件存储将达到 85%，已暂停临时保存。');
  const insert=db.prepare("INSERT INTO desk_files(id,site,digest,name,size,source,created,expires,state) "+
    "SELECT ?,?,?,?,?,?,strftime('%Y-%m-%dT%H:%M:%fZ','now'),CASE WHEN ? THEN strftime('%Y-%m-%dT%H:%M:%fZ','now','+7 days') ELSE '' END,'upload' WHERE "+
    "?+(SELECT coalesce(sum(size),0) FROM desk_files WHERE state='upload' OR created>=? OR id IN (SELECT value FROM json_each(?)))<? "+
    (ref?'AND '+space:'')+" ON CONFLICT(site,digest) DO NOTHING")
    .bind(id,site,digest,file.name.trim(),file.size,source,+temp,projected,start.stamp,start.pending,temp?limit*.85:limit*.95,
      ...(ref?[site,ref.kind,ref.id,maxImages]:[]));
  const added=ref?(await db.batch([insert,linkImage(db,ref,image,'upload')]))[0]:await insert.run();
  if(!added.meta.changes)throw new Problem(ref?'已达 12 张上限、存储空间不足或文件正在上传，请刷新核对。':'存储空间不足或相同附件已提交，请刷新列表。');
  // A failed or interrupted upload is never listed. The sweeper reclaims its unique key.
  await env.BACKUPS.put(key(site,id),data,{httpMetadata:{contentType:'application/octet-stream'}});
  await db.prepare("UPDATE desk_files SET state='ready' WHERE id=? AND site=? AND state='upload'").bind(id,site).run();
  if(ref)return {message:'图片已保存并关联。',file:image};
  return {message:temp?'已临时保存 7 天。':'已长期保存到当前站点。'};
}
async function purge(env,site,ids){
  if(!ids.length)return;
  await env.BACKUPS.delete(ids.map(id=>key(site,id)));
  await env.DB.prepare("DELETE FROM desk_files WHERE site=? AND state='removing' AND id IN (SELECT value FROM json_each(?))")
    .bind(site,JSON.stringify(ids)).run();
}
async function change(env,site,op,ids,links={}){
  if(!['keep','remove'].includes(op)||!Array.isArray(ids)||!ids.length||ids.length>50||
     !ids.every(uuid)||new Set(ids).size!==ids.length)throw new Problem('请勾选 1 至 50 个不同的附件。');
  const where="site=?1 AND state='ready' AND id IN (SELECT value FROM json_each(?2))";
  const action=op==='remove'?"state='removing'":"expires=''";
  const args=[site,JSON.stringify(ids),ids.length];
  let guard='';
  if(op==='remove'){
    if(!links||typeof links!=='object'||Array.isArray(links)||!Object.entries(links).every(([id,refs])=>
      ids.includes(id)&&Array.isArray(refs)&&refs.every(r=>['deal','quote'].includes(r?.kind)&&Number.isSafeInteger(r.id)&&r.id>0)))
      throw new Problem('关联信息无效，请刷新附件列表后重试。');
    // Compare both sets in the same statement that reserves the entire batch for removal.
    args.push(JSON.stringify(links));
    guard=` AND (
      WITH current_links AS (
        SELECT file_id,kind,target FROM desk_quote_images WHERE site=?1 AND file_id IN (SELECT value FROM json_each(?2))
      ), reviewed AS (
        SELECT f.key,json_extract(r.value,'$.kind'),json_extract(r.value,'$.id') FROM json_each(?4) f,json_each(f.value) r
      )
      SELECT NOT EXISTS(SELECT * FROM current_links EXCEPT SELECT * FROM reviewed)
         AND NOT EXISTS(SELECT * FROM reviewed EXCEPT SELECT * FROM current_links)
    )`;
  }
  const result=await env.DB.prepare('UPDATE desk_files SET '+action+' WHERE '+where+
    ' AND (SELECT count(*) FROM desk_files WHERE '+where+')=?3'+guard+' RETURNING id').bind(...args).all();
  if(result.results.length!==ids.length)throw new Problem('附件或关联记录已变动，或不属于当前站点。本次未修改，请刷新列表后重新核对。');
  if(op==='remove')await purge(env,site,ids);
  return {message:(op==='remove'?'已删除工作台副本 ':'已转为长期保存 ')+ids.length+' 个。'};
}
export async function expireFiles(env){
  const {results}=await env.DB.prepare("UPDATE desk_files SET state='removing' WHERE id IN "+
    "(SELECT id FROM desk_files WHERE state='removing' OR (state='upload' AND created<?) OR "+
    "(state='ready' AND expires<>'' AND expires<=? AND NOT EXISTS (SELECT 1 FROM desk_quote_images i WHERE i.site=desk_files.site AND i.file_id=desk_files.id)) LIMIT 500) RETURNING site,id")
    .bind(new Date(Date.now()-3600000).toISOString(),new Date().toISOString()).all();
  for(const site of sites)await purge(env,site,results.filter(f=>f.site===site).map(f=>f.id));
}
async function download(env,site,id,safe){
  const path=key(site,id);
  const row=await env.DB.prepare("SELECT name FROM desk_files WHERE site=? AND id=? AND state='ready'").bind(site,id).first();
  const item=row&&await env.BACKUPS.get(path);
  if(!item)throw new Problem('附件不存在或已删除，请刷新列表。');
  const name=encodeURIComponent(row.name).replaceAll("'","%27");
  return new Response(item.body,{headers:{...safe,'Content-Type':'application/octet-stream',
    'Content-Disposition':"attachment; filename*=UTF-8''"+name}});
}
async function images(req,url,env,safe,bounded,json){
  if(req.method==='GET'){
    const q=url.searchParams;
    for(const k of q.keys())if(!['site','kind','id','file','download'].includes(k)||q.getAll(k).length!==1)
      throw new Problem('请核对图片查询条件。');
    const {site,kind,id}=await target(env,Object.fromEntries(q));
    if(q.has('download')&&(!q.has('file')||q.get('download')!=='1'))throw new Problem('请指定下载的原图。');
    if(!q.has('file')){
      const [bytes,rows]=await Promise.all([usage(env.BACKUPS),
        env.DB.prepare(imageQuery+' ORDER BY i.created DESC,i.file_id').bind(site,kind,id).all()]);
      return json({site,kind,id,files:rows.results,bytes,limit});
    }
    const file=q.get('file'),path=key(site,file);
    const row=await env.DB.prepare(imageQuery+' AND i.file_id=?').bind(site,kind,id,file).first();
    const object=row&&await env.BACKUPS.get(path);
    if(!object||object.size!==row.size)throw new Problem('找不到此记录的原图，请刷新核对。');
    const name=encodeURIComponent(row.name).replaceAll("'","%27");
    return new Response(object.body,{headers:{...safe,'Content-Type':row.type,'Cache-Control':'private, no-store',
      'X-Content-Type-Options':'nosniff','Cross-Origin-Resource-Policy':'same-origin',
      'Content-Disposition':(q.has('download')?'attachment':'inline')+"; filename*=UTF-8''"+name}});
  }
  if(req.method!=='POST')return json({error:'操作不支持。'},405);
  if(url.search||req.headers.get('origin')!==url.origin||req.headers.get('x-exportcrm')!=='1')
    return json({error:'请在本人登录的工作台操作。'},403);
  const type=req.headers.get('content-type')||'';
  if(type.startsWith('multipart/form-data;')){
    const raw=await bounded(req,maxFile+16384);
    let form;
    try{form=await new Response(raw,{headers:{'Content-Type':type}}).formData();}
    catch{throw new Problem('无法读取上传的图片。');}
    if([...form.keys()].length!==4||!['site','kind','id','file'].every(k=>form.getAll(k).length===1))
      throw new Problem('请逐张上传原图。');
    const ref=await target(env,Object.fromEntries(form));
    return json(await upload(env,form,ref));
  }
  if(type.split(';')[0]!=='application/json')throw new Problem('请求格式错误。');
  const data=JSON.parse(new TextDecoder().decode(await bounded(req,2048)));
  if(data?.op!=='unlink'||!uuid(data.file))throw new Problem('请核对需要解除关联的图片。');
  const {site,kind,id}=await target(env,data);
  const result=await env.DB.prepare('DELETE FROM desk_quote_images WHERE site=? AND kind=? AND target=? AND file_id=? '+
    "AND EXISTS (SELECT 1 FROM desk_files f WHERE f.id=desk_quote_images.file_id AND f.site=desk_quote_images.site AND f.state='ready')")
    .bind(site,kind,id,data.file).run();
  if(!result.meta.changes)throw new Problem('找不到该关联，请刷新后核对。');
  return json({message:'已解除此处关联，原图仍在存储管理中。'});
}
export async function storage(req,url,env,safe,bounded){
  const path=url.pathname,asset=assets.get(path);
  if(asset){
    if(!['HEAD','GET'].includes(req.method))return new Response(null,{status:405,headers:safe});
    return new Response(req.method==='HEAD'?null:asset[0],{headers:{...safe,'Content-Type':asset[1]+'; charset=utf-8'}});
  }
  if(!['/api/storage','/api/storage/file','/api/storage/mail','/api/storage/upload',imagePath].includes(path))return null;
  const json=(data,status=200)=>Response.json(data,{status,headers:safe});
  try{
    if(path===imagePath)return await images(req,url,env,safe,bounded,json);
    if(req.method==='GET'&&(path==='/api/storage'||path==='/api/storage/file')){
      const q=url.searchParams,site=checkSite(q.get('site'));
      if(q.getAll('site').length!==1||q.getAll('id').length>1)throw new Problem('请重新选择站点或附件。');
      if(path.endsWith('/file'))return await download(env,site,q.get('id'),safe);
      return json(await overview(env,site));
    }
    if(req.method!=='POST'||path.endsWith('/file'))return json({error:'操作不支持。'},405);
    if(url.search||req.headers.get('origin')!==url.origin||req.headers.get('x-exportcrm')!=='1')
      return json({error:'请在本人登录的工作台操作。'},403);
    const type=req.headers.get('content-type')||'';
    if(path.endsWith('/upload')){
      if(!type.startsWith('multipart/form-data;'))throw new Problem('请选择附件。');
      const raw=await bounded(req,maxFile+16384);
      const form=await new Response(raw,{headers:{'Content-Type':type}}).formData();
      return json(await upload(env,form));
    }
    if(type.split(';')[0]!=='application/json')throw new Problem('请求格式错误。');
    const data=JSON.parse(new TextDecoder().decode(await bounded(req,path==='/api/storage'?65536:8192)));
    const site=checkSite(data?.site);
    if(path.endsWith('/mail')){
      const local=req.headers.get('x-exportcrm-reader')==='mime-v1';
      const {files,warning,detail,raw,truncated}=await mailFiles(env,site,data.box,data.folder,data.uid,data.mid,local);
      if(raw)return new Response(raw,{headers:{...safe,'Content-Type':'application/octet-stream',
        'Content-Disposition':'attachment; filename="message.eml"','X-ExportCRM-Partial':truncated?'1':'0'}});
      const body=new FormData();
      body.append('warning',warning||'');
      if(detail)body.append('detail',JSON.stringify(detail));
      for(const f of files)body.append('file',new Blob([f.bytes],{type:'application/octet-stream'}),f.name);
      return new Response(body,{headers:safe});
    }
    return json(await change(env,site,data.op,data.ids,data.links));
  }catch(e){
    if(e instanceof Problem)return json({error:e.message},400);
    if(e instanceof RangeError)return json({error:'附件超过大小限制。'},413);
    if(e instanceof SyntaxError)return json({error:'请核对请求格式。'},400);
    return json({error:'存储操作未能确认，请刷新核对后再试。'},503);
  }
}
