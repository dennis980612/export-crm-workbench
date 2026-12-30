const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs'),crypto=require('node:crypto'),es=require('esbuild'),{Miniflare}=require('miniflare');
const file=p=>fs.readFileSync(path.join(__dirname,p),'utf8');
(async()=>{
 const edge=file('../core/private.mjs');
 const mock=`export const calls=[],reads={};
 export async function readMailbox(){return {}}
 export async function readSources({folder,items,account,secret,headersOnly,analyzeAttachments,bodyOnly}){
   if(!secret||account!=='sales@orbit.example.invalid')throw Error('unexpected mailbox');
   calls.push(items.length);
   if(bodyOnly){
      if(items.length!==1||items[0].uid!==21)throw Error('unsafe fallback');
      reads[21]++;
      return [{uid:21,text:'Please quote 250 pcs M12.',warning:'仅补读正文，附件待人工核对。'}];
   }
   if(headersOnly)return items.map(({uid})=>uid===13?{uid,warning:'未找到索引对应的原邮件。'}:{uid,cc:['tech@example.org','sales@orbit.example.invalid','external@vendor.invalid']});
   if(items[0].uid>=16){
     if(!analyzeAttachments)throw Error('must include attachments');
     return items.map(({uid})=>{
       reads[uid]=(reads[uid]||0)+1;
       if(uid===16)return {uid,text:'Attached you find our PO 77000002.',refs:['<new>']};
       if(uid===17)return {uid,warning:'未找到索引对应的原邮件。'};
       if(uid===18)return {uid,text:'Newsletter: Limited time offer'};
       if(uid===19)return {uid,text:'Please quote 120 pcs M12.',warning:'部分附件类型、文件名或数量超出识别范围。'};
       if(uid===21||uid===20&&reads[uid]===1)return {uid,warning:'邮件内容无法完整解码。'};
       if(uid>=24)return {uid,text:'Email: buyer@example.org\\nMessage: Please quote 100 pcs M12.'};
       return {uid,text:'Please quote 250 pcs M12.'};
     });
   }
   if(items.length===1&&items[0].uid===15)return [{uid:15,text:'We received your payment for PO ABC1234.',attachments:[],warning:''}];
   return items.map(({uid})=>({uid,text:folder==='sent'?'Our unit price is USD 2.80/pc.':uid===11?'Please quote 250 pcs M12.\\nCompany: Acme Ltd\\nCountry: Denmark':'Automatic reply: out of office',attachments:[],warning:''}));
 }`;
 const code=edge.slice(edge.indexOf('async function bounded('),edge.indexOf('const redirect='))+`
 import {register,threadOwner} from './route.mjs';
 import {crmRoute} from '../crm/route.mjs';
 import {processQueue,enqueueDue} from './scan.mjs';
 import {cloudMail} from '../cloudmail/route.mjs';
 import {calls,reads} from '../cloudmail/imap.mjs';
 const q=[];export default {async fetch(req,env){
   const url=new URL(req.url);env.MAIL_ANALYSIS={send(m){q.push(m)}};
   if(url.pathname==='/test'){
     await enqueueDue(env);
     let n=0;
     while(q.length&&++n<10){
       const body=q.shift();if(Object.keys(body).sort().join()!=='site,token')throw Error('unsafe job');
       await processQueue({queue:'community-mail-analysis',messages:[{body,ack(){},retry(){throw Error('failure')}}]},env);
     }
     return Response.json({calls,reads});
   }
   if(url.pathname.startsWith('/api/cloud-mail'))return cloudMail(req,url,env,{},bounded);
   if(url.pathname.startsWith('/api/crm'))return crmRoute(req,url,env,{},bounded,()=>{throw Error('offline')},threadOwner);
   if(req.method==='GET'&&url.pathname==='/api/register'){
     const db=env.MAIL_DB,batches=[];
     const mail={prepare:sql=>db.prepare(sql),batch(list){batches.push(list.length);return db.batch(list)}};
     const result=await register(req,url,{CRM:env.CRM,MAIL_DB:mail},{},bounded);
     if(result.ok&&(batches.length!==1||batches[0]!==(url.searchParams.has('key')?2:4)))throw Error('Unexpected register round trips');
     return result;
   }
   return register(req,url,env,{},bounded);
 }}`;
 const {outputFiles}=await es.build({stdin:{contents:code,resolveDir:__dirname},format:'esm',bundle:true,write:false,loader:{'.js':'text','.css':'text','.html':'text'},plugins:[{name:'fake',setup(api){
 api.onResolve({filter:/\/imap\.mjs$/},()=>({path:'imap',namespace:'mock'}));
 api.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:mock}));}}]});
 const mf=new Miniflare({host:'127.0.0.1',port:0,modules:true,script:outputFiles[0].text,compatibilityDate:'2026-01-10',d1Databases:['MAIL_DB','CRM'],d1Persist:false,bindings:{MAIL_MASTER_V1:crypto.randomBytes(32).toString('base64')},outboundService:()=>{throw Error('no external requests')}});
 try{
 const db=await mf.getD1Database('MAIL_DB'),crm=await mf.getD1Database('CRM');
 for(const [d,k] of [[crm,'../crm/schema.sql'],[db,'../cloudmail/schema.sql'],[db,'schema.sql']]){
  await d.exec(file(k).trim().replace(/\s+/g,' ').replaceAll(/; (?=CREATE|INSERT|UPDATE)/g,';\n'));
 }
 const base='https://fixture.invalid',site='orbit';
 async function call(path,body,status=200,revision=1){
  const r=await mf.dispatchFetch(base+path,body?{method:'POST',headers:{Origin:base,'Content-Type':'application/json','X-ExportCRM':'1','X-CRM-Revision':String(revision)},body:JSON.stringify(body)}:{});
  const x=await r.json();
  assert.equal(r.status,status,JSON.stringify(x).slice(0,200));return x;
 }
 const add=purpose=>call('/api/cloud-mail',{op:'add',site,account:(purpose==='editor'?'edit':'sales')+'@orbit.example.invalid',provider:'tencent',purpose,secret:'sample-only'});
 const {id}=await add('customer'),edit=(await add('editor')).id;
 await db.prepare("UPDATE mail_accounts SET started=1,cursors=?").bind(JSON.stringify({inbox:{validity:'17'},sent:{validity:'18'}})).run();
 for(const [box,folder,uid] of [[id,'inbox',11],[id,'inbox',12],[id,'sent',13],[edit,'inbox',14]]){
  const sender=folder==='sent'?'sales@orbit.example.invalid':uid===12?'noreply@mock.example':'Ana Fox <buyer@example.org>';
  const recipient=folder==='sent'?'buyer@example.org':'sales@orbit.example.invalid';
  await db.prepare("INSERT INTO mail_headers VALUES(?,?,?,?,?,?,?,?,1)").bind(box,folder,uid,'2026-02-'+uid+'T06:00:00Z',uid===12?'Automatic reply':'Request for quote M12',sender,recipient,'<fake'+uid+'>').run();
 }
 const list='/api/register?site=orbit',post=(x,status)=>call('/api/register',{site,...x},status);
 await db.prepare('INSERT INTO mail_facts(box,folder,uid,site,contact,facts,warning,processed) VALUES(?,?,?,?,?,?,?,?)')
   .bind(id,'inbox',11,site,'old-key','{}','邮件长度与原件不符，未识别。',1).run();
 assert.equal((await call(list)).progress.pending,3);
 assert.deepEqual((await call('/test')).calls,[2,1]);
 assert.deepEqual((await call('/test')).calls,[2,1]);
 const {rows,progress}=await call(list);
 assert.equal(progress.done,3);assert.equal(progress.pending,0);assert.equal(rows.length,2);
 const r=rows.find(c=>c.email==='buyer@example.org');
 assert.equal(r.count,2);assert.ok(r.price.includes('2.80'));assert.equal(r.stage,'quoted');
 assert.equal(r.due,'2026-02-15');assert.equal(r.crm_id,null);
 const link=list+'&key='+r.key;
 assert.equal((await call(link)).events.length,2);
 await call(link.replace('orbit','meadow'),null,404);
 await call('/api/register?site=beacon',null,400);
 const empty=await call('/api/register?site=meadow');
 assert.equal(empty.rows.length,0);
 assert.deepEqual([empty.progress.pending,empty.progress.busy,empty.progress.issue],[0,false,'']);
 assert.equal((await crm.prepare('SELECT COUNT(*) AS n FROM crm_customers').first()).n,0);
 const update={op:'save',key:r.key,version:r.version,fields:{grade:'B',name:'Ana Fox',next:'Call',due:'2026-03-01'}};
 await post({...update,site:'meadow'},404);
 await post(update);await post(update,409);
 const revised=(await call(link)).row;
 assert.equal(revised.grade,'B');assert.equal(revised.due,'2026-03-01');
 const created=await post({...update,version:revised.version,op:'confirm'});
 assert.equal((await call(link)).row.crm_id,created.crm_id);
 await db.prepare("UPDATE mail_facts SET facts=json_remove(facts,'$.cc','$.refs') WHERE box=? AND uid=11").bind(id).run();
 assert.equal((await call(list)).progress.indexing,1);
 assert.deepEqual((await call('/test')).calls,[2,1,1]);
 assert.deepEqual((await call('/test')).calls,[2,1,1]);
 const enriched=await call(list);
 assert.equal(enriched.progress.pending,0);
 assert.equal(enriched.rows.find(v=>v.key===r.key).next,'Call');
 const t=enriched.threads.find(t=>t.people.some(p=>p.email==='tech@example.org'));
 assert.equal(t.customer_id,created.crm_id);
 assert.ok(t.people.some(p=>p.email==='tech@example.org'&&p.kind==='cc'));
 assert.ok(t.people.some(p=>p.email==='external@vendor.invalid'&&p.kind==='review'));
 assert.ok(!t.people.some(p=>p.email==='sales@orbit.example.invalid'));
 const draft={site,customer_id:created.crm_id,title:'M12',stage:'new',next_step:'Review',due:'2027-01-04',thread_id:t.id};
 await call('/api/crm/deal',{...draft,site:'meadow'},409,0);
 await call('/api/crm/deal',{...draft,customer_id:450},409);
 await call('/api/crm/deal',draft);
 assert.equal((await call('/api/crm?site=orbit')).deals[0].thread_id,t.id);
 await db.prepare("UPDATE mail_facts SET facts=json_remove(facts,'$.cc','$.refs') WHERE box=? AND uid=13").bind(id).run();
 assert.deepEqual((await call('/test')).calls,[2,1,1,1,1]);
 assert.deepEqual((await call('/test')).calls,[2,1,1,1,1]);
 assert.equal((await call(list)).progress.pending,0);
 const preserved=await call(link);
 assert.match(preserved.events.find(e=>e.uid===13).warning,/抄送未补全。未找到索引对应的原邮件/);
 assert.equal(preserved.row.next,'Call');
 assert.ok(preserved.row.price.includes('2.80'));
 await post({...update,version:(await call(link)).row.version,op:'confirm'},409);
 assert.equal((await crm.prepare('SELECT COUNT(*) AS n FROM crm_customers').first()).n,1);
 const before=await call('/api/crm?site=orbit');
 const manual=await db.prepare('SELECT * FROM mail_edits WHERE site=?').bind(site).all();
 await db.prepare("INSERT INTO mail_headers VALUES(?,'sent',15,'2026-02-15T06:00:00Z','Payment confirmation PO ABC1234','sales@orbit.example.invalid','buyer@example.org','<fake15>',0)").bind(id).run();
 await call('/test');
 const event=(await call(link)).events.find(e=>e.uid===15);
 assert.equal(event.orderSignal,'receipt');
 assert.equal(event.orderRef,'ABC1234');
 assert.equal(event.stage,'order');
 assert.deepEqual((await db.prepare('SELECT * FROM mail_edits WHERE site=?').bind(site).all()).results,manual.results);
 assert.deepEqual(await call('/api/crm?site=orbit'),before);
 console.log('PASS outgoing payment receipt never auto-closes CRM and does not change manual fields');
 const peer='buyer@example.org';
 for(let uid=16;uid<=23;uid++){
   await db.prepare("INSERT INTO mail_headers VALUES(?,'inbox',?,?,?,?,?,?,1)").bind(id,uid,
     '2026-02-'+uid+'T06:00:00Z',uid===16?'Re: Order 77000001':'Purchase',uid===23?'different@example.org':peer,'sales@orbit.example.invalid','<fake'+uid+'>').run();
   if(uid===20||uid===21)continue;
   const facts={email:peer,cc:['tech@example.org'],refs:['<fake11>'],bodyModel:'M12',stage:'review'};
   if(uid===17)Object.assign(facts,{stage:'quoted',price:'USD 1.00',evidence:'confirmed price'});
   if(uid===18)facts.evidence='keep the original evidence';
   await db.prepare("INSERT INTO mail_facts VALUES(?,'inbox',?,?,?,?,'旧附件读取失败。',1)").bind(id,uid,site,r.key,JSON.stringify(facts)).run();
 }
 await db.prepare("INSERT INTO mail_trash VALUES(?,?,'inbox',22,'off','thread','now')").bind(site,id).run();
 const reads={16:1,17:1,18:1,19:1,20:2,21:2,23:1};
 assert.deepEqual((await call('/test')).reads,reads);
 assert.deepEqual((await call('/test')).reads,reads);
 const records=await db.prepare("SELECT uid,contact,facts,warning FROM mail_facts WHERE box=? AND folder='inbox' AND uid>=16").bind(id).all();
 assert.equal(records.results.length,8);
 const f={};
 for(const row of records.results){
   assert.equal(row.contact,r.key);
   f[row.uid]=JSON.parse(row.facts);
   if(row.uid===22){assert.equal(f[22].readVersion,undefined);continue;}
   assert.equal(f[row.uid].readVersion,2);
   assert.equal(f[row.uid].reread,true);
   assert.equal(!!row.warning,f[row.uid].readStatus!=='ok');
 }
 assert.equal(f[16].orderConflict,true);
 assert.deepEqual(f[16].cc,['tech@example.org']);
 assert.deepEqual(f[16].refs,['<fake11>']);
 assert.equal(f[16].bodyModel,'M12');
 assert.equal(f[17].price,'USD 1.00');
 assert.equal(f[17].evidence,'confirmed price');
 assert.equal(f[17].readStatus,'failed');
 assert.equal(f[18].email,peer);
 assert.equal(f[18].readCandidate,'spam');
 assert.ok(f[18].readCandidateReason);
 assert.equal(f[18].evidence,'keep the original evidence');
 assert.equal(f[19].readStatus,'partial');
 assert.equal(f[19].stage,'pending_quote');
 assert.equal(f[20].readStatus,'ok');
 assert.equal(f[20].stage,'pending_quote');
 assert.equal(f[21].readStatus,'failed');
 assert.equal(f[23].email,peer);
 assert.notEqual(f[23].readStatus,'ok');
 assert.equal((await call(list)).progress.pending,0);
 assert.deepEqual((await db.prepare('SELECT * FROM mail_edits WHERE site=?').bind(site).all()).results,manual.results);
 assert.deepEqual(await call('/api/crm?site=orbit'),before);
 console.log('PASS reread failed messages once, preserve stronger facts, detect order conflicts, exclude trash and protect CRM');
 for(const uid of [24,25,26]){
   const relay='notify+'+uid+'@web3forms.com';
   const topic='Inquiry from '+(uid===26?'Meadow':'Orbit')+' Website';
   await db.prepare("INSERT INTO mail_headers VALUES(?,'inbox',?,?,?,?,?,?,1)").bind(id,uid,'2026-02-'+uid+'T06:00:00Z',topic,relay,'sales@orbit.example.invalid','<fake'+uid+'>').run();
   await db.prepare("INSERT INTO mail_facts VALUES(?,'inbox',?,?,?,?,'',1)").bind(id,uid,site,'relay'+uid,JSON.stringify({requestRead:2,stage:'review',email:relay,cc:[]})).run();
 }
 await db.prepare("INSERT INTO mail_edits VALUES(?,'relay25','{}',1)").bind(site).run();
 const forms={...reads,24:1,25:1,26:1};
 assert.deepEqual((await call('/test')).reads,forms);
 assert.deepEqual((await call('/test')).reads,forms);
 const changed=await db.prepare("SELECT contact FROM mail_facts WHERE box=? AND uid>=24 ORDER BY uid").bind(id).all();
 assert.deepEqual(changed.results.map(x=>x.contact),[r.key,'relay25','relay26']);
 console.log('PASS one-time explicit form reread only changes verified unedited relay addresses for this brand');
 await db.prepare("UPDATE mail_facts SET facts=json_set(facts,'$.reviewTrash',2,'$.requestRead',2) WHERE box=? AND uid=22").bind(id).run();
 assert.deepEqual((await call('/test')).reads,{...forms,22:1});
 assert.deepEqual((await call('/test')).reads,{...forms,22:1});
 const removed=await db.prepare('SELECT f.facts FROM mail_facts f JOIN mail_trash t USING(box,folder,uid) WHERE f.box=? AND f.uid=22').bind(id).first();
 const audit=JSON.parse(removed.facts);
 assert.ok(audit.reread);
 assert.equal(audit.stage,f[22].stage);
 assert.equal(audit.email,f[22].email);
 assert.equal(audit.reviewTrash,undefined);
 console.log('PASS only an explicitly requested removed item receives a read diagnostic and stays removed');
 await db.prepare("UPDATE mail_facts SET warning='邮件格式或大小超出范围，请复核原件。' WHERE box=? AND uid=21").bind(id).run();
 assert.deepEqual((await call('/test')).reads,{...forms,22:1,21:3});
 assert.deepEqual((await call('/test')).reads,{...forms,22:1,21:3});
 const rescued=JSON.parse((await db.prepare('SELECT facts FROM mail_facts WHERE box=? AND uid=21').bind(id).first()).facts);
 assert.ok(rescued.bodyTried);
 assert.equal(rescued.readStatus,'partial');
 assert.equal(rescued.stage,'pending_quote');
 await call('/api/cloud-mail',{op:'remove',site,id});
 for(const name of ['mail_facts','mail_edits'])assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM '+name).first()).n,0);
 assert.equal((await crm.prepare('SELECT COUNT(*) AS n FROM crm_customers').first()).n,1);
 console.log('PASS offline mailbox -> queued analysis -> grouping, grades, evidence, deadlines, brand, owner review, CRM match, conflict, deletion and repeat processing');
 }finally{await mf.dispose()}
})().catch(e=>{console.error(e.stack.slice(0,550));process.exitCode=1});
