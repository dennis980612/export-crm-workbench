import {vault,decode64} from './vault.mjs';
const names=['DB','MAIL_DB','CRM','CMS'];
const day=86400000;
const magic=new TextEncoder().encode('TDCLOUD1\n');
const hex=buf=>Array.from(new Uint8Array(buf),b=>b.toString(16).padStart(2,'0')).join('');
const sha=data=>crypto.subtle.digest('SHA-256',data).then(hex);
const labels={DB:'工作台',CMS:'内容管理',MAIL_DB:'云端邮件',CRM:'客户与询盘'};
export const archiveKey=/^cloud\/(daily|monthly|manual)\/(DB|MAIL_DB|CMS|CRM)-[0-9TZ.-]+\.tdc$/;
export async function recovery(env){
 const bytes=decode64(await vault(env,'desktop-recovery'));
 if(bytes.length!==32)throw Error('No recovery key');
 return bytes;
}
async function snapshot(db,name){
 // Read all tables of one D1 database in the same transaction. Do not include internal D1 tables.
 const {results:schema}=await db.prepare("SELECT type,name,tbl_name,sql FROM sqlite_schema WHERE sql IS NOT NULL AND substr(name,1,1)<>'_' AND name NOT LIKE 'sqlite_%' ORDER BY type,name").all();
 const names=schema.filter(r=>r.type==='table').map(r=>r.name);
 if(!names.length||!names.every(t=>/^[a-zA-Z][a-zA-Z0-9_]*$/.test(t)))throw Error('schema');
 const contents=await db.batch(names.map(t=>db.prepare('SELECT * FROM "'+t+'"')));
 const tables={};
 for(const [i,t] of names.entries())tables[t]=contents[i].results;
 return {format:1,name,created:new Date().toISOString(),schema,tables};
}
export async function encodeArchive(env,name){
 if(!names.includes(name))throw Error('database');
 const data=await snapshot(env[name],name);
 const stream=new Response(JSON.stringify(data)).body.pipeThrough(new CompressionStream('gzip'));
 const zipped=await new Response(stream).arrayBuffer();
 const key=await crypto.subtle.importKey('raw',await recovery(env),'AES-GCM',false,['encrypt','decrypt']);
 const iv=crypto.getRandomValues(new Uint8Array(12));
 const cipher=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:magic},key,zipped);
 const bytes=new Uint8Array(magic.length+12+cipher.byteLength);
 bytes.set(magic);bytes.set(iv,magic.length);bytes.set(new Uint8Array(cipher),magic.length+12);
 return {bytes,digest:await sha(bytes),key,iv};
}
async function write(bucket,path,archive){
 const {bytes,digest,iv,key}=archive;
 await bucket.put(path,bytes,{sha256:digest,customMetadata:{sha256:digest}});
 const saved=await bucket.get(path);
 if(!saved||saved.size!==bytes.length)throw Error('write');
 const stored=await saved.arrayBuffer();
 if(await sha(stored)!==digest)throw Error('verify');
 await crypto.subtle.decrypt({name:'AES-GCM',iv,additionalData:magic},key,stored.slice(magic.length+12));
}
async function save(env,name,manual,now){
 const archive=await encodeArchive(env,name);
 const date=new Date(now+8*3600000).toISOString().slice(0,10);
 const type=manual?'manual':'daily';
 const stamp=manual?new Date(now).toISOString().replaceAll(':','-'):date;
 const bucket=env.BACKUPS;
 await write(bucket,'cloud/'+type+'/'+name+'-'+stamp+'.tdc',archive);
 const month='cloud/monthly/'+name+'-'+date.slice(0,7)+'.tdc';
 const freshMonth=!await bucket.head(month);
 if(freshMonth)await write(bucket,month,archive);
 for(const kind of (freshMonth?[type,'monthly']:[type])){
   const list=await bucket.list({prefix:'cloud/'+kind+'/'+name+'-'});
   const keep={manual:20,daily:30,monthly:12}[kind];
   const expired=list.objects.map(o=>o.key).filter(k=>archiveKey.test(k)).sort().reverse().slice(keep);
   if(expired.length&&!list.truncated)await bucket.delete(expired);
 }
}
export async function requestArchive(env){
 await env.DB.prepare("UPDATE desk_archives SET due=0,issue='' WHERE held_until<=? AND due>?").bind(Date.now(),Date.now()).run();
}
export async function archiveTick(env){
 if(!env.ARCHIVE_MASTER_V1||!env.BACKUPS)return;
 const now=Date.now(),lease=crypto.randomUUID();
 const row=await env.DB.prepare("UPDATE desk_archives SET held_until=?,lease=? WHERE name=(SELECT name FROM desk_archives WHERE due<=? AND held_until<=? ORDER BY due,name LIMIT 1) RETURNING name,finished,due")
   .bind(now+300000,lease,now,now).first();
 if(!row)return;
 try{
   await save(env,row.name,!!row.finished&&row.due===0,now);
   const next=Math.floor((now+6*3600000)/day)*day+day-6*3600000;
   await env.DB.prepare("UPDATE desk_archives SET finished=?,due=?,lease='',held_until=0,issue='' WHERE name=? AND lease=?")
     .bind(new Date().toISOString(),next,row.name,lease).run();
 }catch(e){
   await env.DB.prepare("UPDATE desk_archives SET due=?,lease='',held_until=0,issue=? WHERE name=? AND lease=?")
    .bind(now+900000,labels[row.name]+'备份未通过校验，稍后重试。',row.name,lease).run();
 }
}
export async function archiveStatus(env){
 const {results}=await env.DB.prepare('SELECT name,finished,due,held_until,issue FROM desk_archives ORDER BY name').all();
 return results.map(r=>({name:labels[r.name],finished:r.finished,pending:r.due<=Date.now()||r.held_until>Date.now(),issue:r.issue}));
}
