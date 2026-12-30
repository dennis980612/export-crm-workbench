// Synthetic, already-processed messages only. No queue, mailbox or persistent database.
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs'),crypto=require('node:crypto');
const {build}=require('esbuild'),{Miniflare}=require('miniflare');
const file=p=>fs.readFileSync(path.join(__dirname,p),'utf8');
(async()=>{
 const edge=file('../core/private.mjs');
 const code=edge.slice(edge.indexOf('async function bounded('),edge.indexOf('const redirect='))+`
 import {register} from './route.mjs';
 export default {fetch(req,env){return register(req,new URL(req.url),env,{},bounded)}};`;
 const {outputFiles}=await build({stdin:{contents:code,resolveDir:__dirname},format:'esm',bundle:true,write:false,
  loader:{'.js':'text','.css':'text','.html':'text'},plugins:[{name:'offline',setup(api){
   api.onResolve({filter:/\/imap\.mjs$/},()=>({path:'imap',namespace:'mock'}));
   api.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:"export function readSources(){throw Error('offline')} export const readMailbox=readSources;"}));
  }}]});
 const mf=new Miniflare({host:'127.0.0.1',port:0,modules:true,script:outputFiles[0].text,compatibilityDate:'2026-01-10',
  d1Databases:['MAIL_DB','CRM'],d1Persist:false,outboundService:()=>{throw Error('offline')}});
 try{
  const db=await mf.getD1Database('MAIL_DB'),crm=await mf.getD1Database('CRM');
  for(const [d,k] of [[crm,'../crm/schema.sql'],[db,'../cloudmail/schema.sql'],[db,'schema.sql']]){
   await d.exec(file(k).trim().replace(/\s+/g,' ').replaceAll(/; (?=CREATE|INSERT|UPDATE)/g,';\n'));
  }
  const base='https://fixture.invalid',site='orbit',other='meadow',ad='promo@news.example',buyer='buyer@client.example';
  async function call(query,body,reject=false){
   const res=await mf.dispatchFetch(base+'/api/register'+query,body?{method:'POST',headers:{
    Origin:base,'Content-Type':'application/json','X-ExportCRM':'1'},body:JSON.stringify({site,...body})}:{});
   const data=await res.json();
   if(reject)assert.ok(res.status>=400&&res.status<500&&data.error,JSON.stringify(data).slice(0,200));
   else assert.equal(res.status,200,JSON.stringify(data).slice(0,200));
   return data;
  }
  const read=(brand=site)=>call('?site='+brand),post=(body,reject)=>call('',body,reject);
  const remove=r=>({op:'trash',scope:r.key?'lead':'thread',key:r.key||r.id,version:r.version});
  const save=(r,fields)=>post({op:'save',key:r.key,version:r.version,fields});
  const lead=(s,email)=>s.rows.find(r=>r.email===email),thread=(s,p)=>s.threads.find(t=>t.product===p);
  async function mail(brand,uid,email,product){
   const account='sales@'+brand+'.com',date=new Date(1800000000000+uid*1000).toISOString();
   const key=crypto.createHash('sha256').update(brand+'|'+email).digest('hex');
   const facts={email,product,summary:product,stage:product?'pending_quote':'spam',reason:'',cc:[],refs:[]};
   await db.prepare("INSERT INTO mail_headers VALUES(?,'inbox',?,?,?,?,?,?,1)")
    .bind(brand,uid,date,'RFQ '+product,email,account,'<m'+uid+'>').run();
   await db.prepare("INSERT INTO mail_facts(box,folder,uid,site,contact,facts,warning,processed) VALUES(?,'inbox',?,?,?,?,'',?)")
    .bind(brand,uid,brand,key,JSON.stringify(facts),uid).run();
  }
  for(const brand of [site,other]){
   await db.prepare("INSERT INTO mail_accounts(id,site,account,provider,purpose,sealed,started,updated) VALUES(?,?,?,'tencent','customer','dummy',1,'now')")
    .bind(brand,brand,'sales@'+brand+'.com').run();
   await mail(brand,1,ad,'');
  }
  const first=lead(await read(),ad);
  assert.equal(typeof first.version,'string');
  await save(first,{grade:'B'});
  await post(remove(first),true);
  const marked=lead(await read(),ad);
  await post({...remove(marked),site:other},true);
  await post(remove(marked));
  let state=await read();
  assert.equal(state.rows.length,0);assert.equal(state.trash.length,1);
  const [hidden]=state.trash;
  assert.deepEqual([hidden.scope,hidden.email,hidden.count],['lead',ad,1]);
  assert.ok(hidden.id&&Number.isFinite(Date.parse(hidden.removed)));
  assert.equal(state.progress.pending,0);
  const restore={op:'restore',id:hidden.id};
  await post({...restore,site:other},true);
  await mail(site,2,ad,'M8');
  assert.equal(lead(await read(),ad).count,1);
  await post(restore);
  state=await read();
  assert.equal(state.trash.length,0);
  assert.equal(lead(state,ad).count,2);assert.equal(lead(state,ad).grade,'B');
  await mail(site,3,buyer,'M12');
  await mail(site,4,buyer,'M16');
  const {saveCRM}=await import('../crm/model.mjs');
  const {id:customer_id}=await saveCRM(crm,'customer',{site,name:'Buyer',email:buyer},0);
  state=await read();
  const linked=thread(state,'M12'),spare=thread(state,'M16');
  assert.equal(typeof spare.version,'string');
  await saveCRM(crm,'deal',{site,customer_id,title:'M12',stage:'new',next_step:'Reply',due:'2030-01-03',thread_id:linked.id},1);
  await post(remove(linked),true);
  await post(remove(lead(state,buyer)),true);
  await post({...remove(spare),site:other},true);
  await post({...remove(spare),version:spare.version+'-old'},true);
  await post(remove(spare));
  state=await read();
  assert.equal(lead(state,buyer).count,1);assert.equal(thread(state,'M12').id,linked.id);assert.ok(!thread(state,'M16'));
  assert.equal(state.trash[0].scope,'thread');assert.match(state.trash[0].title,/M16/);
  const evidence=await call('?site='+site+'&key='+lead(state,buyer).key);
  assert.deepEqual(evidence.events.map(e=>e.uid),[3]);
  await save(lead(state,buyer),{next:'Send drawing'});
  await post({op:'restore',id:state.trash[0].id});
  state=await read();
  assert.equal(thread(state,'M16').id,spare.id);assert.equal(lead(state,buyer).next,'Send drawing');
  assert.equal(lead(state,buyer).count,2);assert.equal(state.progress.pending,0);
  await post(remove(thread(state,'M16')));
  for(const table of ['mail_headers','mail_facts']){
   assert.equal((await db.prepare('SELECT count(*) n FROM '+table+' WHERE box=?').bind(site).first()).n,4);
  }
  // Removing an old CC must not orphan a different deal from the copied engineer.
  const engineer='tech@client.example';
  await mail(site,5,buyer,'M23');
  await db.prepare("UPDATE mail_facts SET facts=json_set(facts,'$.cc',json_array(?)) WHERE box=? AND uid=5").bind(engineer,site).run();
  await mail(site,6,engineer,'M9');
  state=await read();
  const later=thread(state,'M9');
  assert.equal(later.customer_id,customer_id);
  await saveCRM(crm,'deal',{site,customer_id,title:'M9',stage:'new',next_step:'Review',due:'2030-01-03',thread_id:later.id},2);
  await post(remove(thread(state,'M23')),true);
  assert.equal(thread(await read(),'M9').customer_id,customer_id);
  await db.prepare('DELETE FROM mail_accounts WHERE id=?').bind(site).run();
  state=await read();
  assert.equal(state.trash.length+state.rows.length+state.threads.length,0);
  assert.equal((await db.prepare('SELECT count(*) n FROM mail_edits WHERE site=?').bind(site).first()).n,0);
  assert.equal((await crm.prepare('SELECT count(*) AS n FROM crm_deal_threads').first()).n,2);
  assert.equal((await db.prepare('SELECT count(*) AS n FROM mail_trash').first()).n,0);
  const untouched=await read(other);
  assert.equal(untouched.rows.length,1);assert.equal(untouched.trash.length,0);
  console.log('PASS offline lead and thread trash, new arrivals, manual edits, CRM locks, site isolation, stale versions and mailbox cascade');
    // An accepted CRM stage is authoritative for a specific project, not for an entire mailbox.
    await db.prepare("INSERT INTO mail_accounts(id,site,account,provider,purpose,sealed,started,updated) VALUES(?,?,?,'tencent','customer','dummy',1,'now')")
      .bind(site,site,'sales@'+site+'.example.invalid').run();
    const leadAddress='buyer@factory.example',finance='ar@factory.example';
    const invoice='PO AB1234';
    const link=async(uid,email,topic,patch={})=>{
      await mail(site,uid,email,'M12');
      await db.prepare("UPDATE mail_headers SET subject=? WHERE box=? AND uid=?").bind(topic,site,uid).run();
      await db.prepare("UPDATE mail_facts SET facts=json_patch(facts,?) WHERE box=? AND uid=?").bind(JSON.stringify(patch),site,uid).run();
    };
    const client=await saveCRM(crm,'customer',{site,email:leadAddress,name:'Customer',company:'Factory'},3);
    const accounts=await saveCRM(crm,'customer',{site,email:finance,name:'Finance',company:'Factory'},4);
    await link(41,leadAddress,invoice,{stage:'quoted'});
    const oldOrder=(await read()).threads[0];
    const deal=await saveCRM(crm,'deal',{site,customer_id:client.id,title:invoice,stage:'won',thread_id:oldOrder.id,
      contacts:[{customer_id:client.id},{customer_id:accounts.id,role:'finance'}]},5);
    await link(42,finance,'Payment confirmation for PO AB1234',{stage:'order'});
    await link(43,leadAddress,'Payment received',{stage:'review'});
    await crm.prepare("INSERT INTO crm_deal_mail_refs(site,deal_id,email,mid) VALUES(?,?,?,'<m43>')").bind(site,deal.id,leadAddress).run();
    state=await read();
    for(const address of [leadAddress,finance]){
      const record=lead(state,address),full=await call('?site='+site+'&key='+record.key);
      assert.equal(record.company,'Factory');
      assert.deepEqual([record.stage,record.deal_id,record.next,record.due],['won',deal.id,'','']);
      assert.deepEqual(full.row,record);
      await post(remove(record),true);
      await post({op:'save',key:record.key,version:record.version,fields:{stage:'pending_quote'}},true);
    }
    assert.equal(state.threads.length,3);
    assert.ok(state.threads.every(t=>t.stage==='won'&&t.deal_id===deal.id&&!t.due&&!t.next));
    const prices={currency:'USD',label:'PI AB1234',tiers:false,items:[{name:'M12',qty:'10',unit_price:'8.25'}]};
    for(const uid of [42,43])await db.prepare("INSERT INTO mail_ocr(site,box,folder,uid,result) SELECT site,box,folder,uid,? FROM mail_facts WHERE box=? AND uid=?")
      .bind(JSON.stringify({status:'read',files:[],verifiedPrices:{...prices,site,deal_id:deal.id}}),site,uid).run();
    assert.deepEqual((await read()).threads.filter(t=>t.verifiedPrices).map(t=>t.verifiedPrices),[prices]);
    await db.prepare("UPDATE mail_ocr SET result=json_set(result,'$.verifiedPrices.site','meadow') WHERE box=? AND uid=43").bind(site).run();
    assert.ok(!(await read()).threads.some(t=>t.verifiedPrices));
    await post(remove(state.threads.find(t=>t.indirect)),true);
    await link(44,leadAddress,'Re: PO AB1234',{bodyModel:'M16',product:'M16',refs:['<m41>']});
    state=await read();
    assert.equal(thread(state,'M16').stage,'pending_quote');
    assert.equal(lead(state,leadAddress).product,'M16');
    assert.equal(lead(state,leadAddress).stage,'pending_quote');
    assert.ok(lead(state,leadAddress).due);
    assert.equal(lead(state,finance).stage,'won');
    await link(45,leadAddress,'Re: PO AB1234',{orderRef:'AB6789',refs:['<m41>'],stage:'order'});
    state=await read();
    assert.equal(lead(state,leadAddress).stage,'order');
    assert.equal(state.threads.find(t=>t.id===oldOrder.id).stage,'won');
    assert.equal(state.threads.filter(t=>t.stage==='won').length,3);
    await link(46,'other@factory.example','Payment for PO AB1234',{stage:'won'});
    state=await read();
    assert.equal(lead(state,'other@factory.example').stage,'order');
    assert.equal(lead(state,'other@factory.example').deal_id,undefined);
    await link(47,leadAddress,'Re: PO AB1234',{orderConflict:true,refs:['<m41>'],stage:'order'});
    state=await read();
    assert.equal(lead(state,leadAddress).deal_id,undefined);
    assert.equal(state.threads.find(t=>t.id===oldOrder.id).stage,'won');
    assert.equal(state.threads.filter(t=>t.stage==='won').length,3);
    await crm.prepare("UPDATE crm_deals SET stage='lost' WHERE site=? AND id=?").bind(site,deal.id).run();
    assert.equal(lead(await read(),finance).stage,'lost');
    await crm.prepare("UPDATE crm_deals SET stage='review',due='2031-06-12',next_step='Call finance' WHERE site=? AND id=?").bind(site,deal.id).run();
    const reopened=lead(await read(),finance);
    assert.deepEqual([reopened.stage,reopened.due,reopened.next],['assessing','2031-06-12','Call finance']);
    console.log('PASS single-order status, separate contact and payment links, stale draft prevention, other models, repeat orders and reopening');
 }finally{await mf.dispose()}
})().catch(e=>{console.error(e.stack.slice(0,650));process.exitCode=1});
