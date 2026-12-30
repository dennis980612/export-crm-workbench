// Only temporary D1 databases and synthetic indexes. No live mail, credentials or network.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const esbuild=require('esbuild'),{Miniflare}=require('miniflare');
const read=name=>fs.readFileSync(path.join(__dirname,name),'utf8');
const base='https://desk.invalid';
(async()=>{
  const build=await esbuild.build({stdin:{resolveDir:__dirname,contents:[
    "import {business,businessOverview} from './route.mjs';",
    "export default {async fetch(r,e,c){const u=new URL(r.url);",
    "if(u.pathname==='/counts')return Response.json(await businessOverview(e,u.searchParams.get('site')));",
    "return await business(r,u,e,{},req=>req.arrayBuffer(),c)||new Response(null,{status:404})}}"
  ].join('\n')},format:'esm',bundle:true,write:false,loader:{'.html':'text','.css':'text','.js':'text'}});
  const mf=new Miniflare({host:'127.0.0.1',port:0,script:build.outputFiles[0].text,modules:true,compatibilityDate:'2026-01-10',
    d1Databases:['DB','MAIL_DB','CRM'],outboundService:()=>{throw Error('External request');}});
  try{
    const db=await mf.getD1Database('DB'),mail=await mf.getD1Database('MAIL_DB'),crm=await mf.getD1Database('CRM');
    const schema=async (database,sql)=>database.exec(sql.trim().replace(/\s+/g,' ').replace(/; /g,';\n'));
    await schema(db,read('schema.sql')+' '+read('../development/schema.sql'));
    await schema(mail,read('../cloudmail/schema.sql')+' '+read('../register/schema.sql').replace(/CREATE TRIGGER[^]*?END;/,''));
    await schema(crm,read('../crm/schema.sql'));
    const day=n=>new Date(Date.now()+28800000+n*86400000).toISOString().slice(0,10);
    const site='orbit',account='editor@orbit.example.invalid',buyer='inquiry@orbit.example.invalid',peer='writer@example.invalid';
    const run=(d,sql,...args)=>d.prepare(sql).bind(...args).run();
    await run(db,"INSERT INTO biz_mailboxes(site,account,last_success,purpose) VALUES(?,?,?,'editor')",site,account,day(0));
    for(const [id,s,a,kind] of [['editor',site,account,'editor'],['customer',site,buyer,'customer'],['other','meadow','editor@meadow.example.invalid','editor']])
      await run(mail,"INSERT INTO mail_accounts(id,site,account,purpose,provider,sealed,updated,last_sync,cursors) VALUES(?,?,?,?,'gmail','not-readable',?,?,?)",
        id,s,a,kind,day(0),day(0),JSON.stringify({sent:{validity:100}}));
    const legacy=(id,topic,thread='t'+id)=>run(db,"INSERT INTO biz_letters VALUES(?,?,?,'sent','100',?,?,?, ?,?,?, '',?,?,0,10,'outreach',0)",
      id,site,account,id,'<old'+id+'>',thread,day(-5)+' 16:00:00',topic,peer,account,peer);
    const cloud=(box,id,topic,offset,mid,folder='sent',address=peer)=>{
      const a=box==='customer'?buyer:box==='editor'?account:'editor@meadow.example.invalid';
      return run(mail,'INSERT INTO mail_headers VALUES(?,?,?,?,?,?,?,?,?)',box,folder,id,day(offset)+'T06:00:00Z',topic,
        folder==='sent'?a:address,folder==='sent'?address:a,mid,Number(folder==='inbox'));
    };
    await legacy(1,'Guest story');await legacy(2,'Other article');
    await cloud('editor',11,'Guest story',-5,'<old1>'); // same MID
    await cloud('editor',2,'Other article',-5,''); // same UIDVALIDITY and UID
    await cloud('customer',1,'Request',-2,'<old1>'); // same MID in another account
    await cloud('other',1,'Unrelated brand',-7,'<old1>');
    await run(db,"INSERT INTO biz_outreach_records VALUES(?,?,'editor','t1','writing',?,'','','','','Existing',?)",site,account,day(-1),day(-1));
    await run(db,"INSERT INTO biz_followup_events VALUES(1,?,?,'t2',2,2,'followed',?,'auto','','Existing note')",site,account,day(-1));
    async function call(s=site,body,expected=200){
      const response=await mf.dispatchFetch(base+'/api/business'+(body?'':'?site='+s),body?
        {method:'POST',headers:{'Content-Type':'application/json',Origin:base,'X-ExportCRM':'1'},body:JSON.stringify({...body,site:s})}:{});
      if(expected===null)return response.status;
      const result=await response.json();
      assert.equal(response.status,expected,result.error);return result;
    }
    const counts=async s=>{
      const response=await mf.dispatchFetch(base+'/counts?site='+s);
      if(!response.ok)throw Error((await response.text()).slice(0,500));
      return response.json();
    };
    assert.deepEqual((await counts(site)).reminders,{editor:1,customer:1,today:2});
    const first=await call(),editor=first.threads.find(t=>t.thread==='t1'),customer=first.threads.find(t=>t.account===buyer);
    assert.equal(first.threads.length,3);assert.doesNotMatch(JSON.stringify(first),/meadow|Unrelated|not-readable/);
    assert.equal(editor.messages.length,1);assert.equal(editor.stage,'writing');assert.equal(editor.record.note,'Existing');
    assert.equal(editor.due,day(0));assert.equal(editor.label,'二次跟进编辑');
    assert.equal(customer.due,day(0));assert.equal(customer.label,'二次跟进客户');
    assert.equal(first.threads.find(t=>t.thread==='t2').status,'followed');
    assert.equal((await call('meadow')).threads.length,1);
    assert.deepEqual((await counts('meadow')).followup_split.late,{editor:1,customer:0});
    await run(db,"INSERT INTO dev_campaigns(id,site,account,subject,body,start,end_time,spacing,daily_cap,state,created,approved,follow_approved) VALUES('synthetic',?,?,'one','two','', '',90,5,'active','',1,1)",site,buyer);
    await run(db,"INSERT INTO dev_deliveries(campaign,email,name,company,due,mid,parent_mid) VALUES('synthetic',?,'','',?,'<second>','<old1>')",peer,day(1));
    assert.deepEqual((await counts(site)).reminders,{editor:1,customer:0,today:1});
    assert.equal((await call()).threads.find(t=>t.account===buyer).status,'scheduled');
    const scheduledThread=(await call()).threads.find(t=>t.account===buyer);
    await call(site,{...scheduledThread,action:'trash'},409);
    await db.prepare("UPDATE dev_campaigns SET state='paused'").run();
    const edit=(t,action)=>({action,thread:t.thread,account:t.account,version:t.version,anchor:t.anchor});
    await call(site,edit(editor,'trash'),409);
    const followed=edit(editor,'followed');
    await call('meadow',followed,404);await call(site,{...followed,account:buyer},404);
    await call(site,{...followed,next_date:'2027-02-30'},400);
    await call(site,{...edit(customer,'outreach'),kind:'editor',stage:'live'},400);
    await call(site,{...edit(editor,'outreach'),kind:'editor',stage:'live',url:'javascript:test'},400);
    assert.deepEqual((await Promise.all([1,2].map(()=>call(site,followed,null)))).sort(),[200,409]);
    assert.equal((await counts(site)).reminders.editor,0);
    const t1=async()=>(await call()).threads.find(t=>t.thread==='t1');
    await call(site,{...edit(await t1(),'schedule'),next_date:day(4)});
    assert.equal((await t1()).due,day(4));
    await call(site,{...edit(await t1(),'outreach'),kind:'editor',stage:'live',draft_date:day(-3),submitted_date:day(-2),
      approval:'passed',live_date:day(0),url:'https://publisher.invalid/page',note:'Published'});
    assert.equal((await t1()).record.approval,'passed');assert.equal((await t1()).history.length,4);
    assert.ok((await t1()).history.some(r=>r.note==='Existing'));
    await cloud('editor',23,'Re: Guest story',0,'<reply>','inbox');
    assert.equal((await t1()).status,'replied');
    assert.equal((await counts(site)).unread,1);
    assert.equal((await counts(site)).inbox,1);
    await call(site,{...edit(customer,'stage'),stage:'quoted'});
    assert.equal((await call()).threads.find(t=>t.account===buyer).stage,'quoted');
    await call(site,{...edit(await t1(),'purpose'),purpose:'prospect'});
    assert.equal((await t1()).purpose,'prospect');assert.equal((await t1()).record.note,undefined);
    await call(site,{...edit(await t1(),'purpose'),purpose:'editor'});assert.equal((await t1()).record.note,'Published');
    await run(db,'INSERT INTO dev_do_not_contact VALUES(?,?)',peer,day(0));
    for(const s of [site,'meadow'])assert.ok((await call(s)).threads.every(t=>t.status==='blocked'));
    assert.equal((await counts('meadow')).reminders.editor,0);
    const other='new-customer@example.invalid',mid='<sent@orbit.example.invalid>',subject='Samples for line 7';
    const summary=JSON.stringify({subject,to:[other],bcc:['hidden@example.invalid'],body:'private message body'});
    await run(mail,"INSERT INTO mail_outbox(id,box,site,version,mid,content,created,changed,status) VALUES('out-1','customer',?,'v1',?,?,1,?,'accepted')",
      site,mid,summary,Date.now()-2*86400000);
    const find=async()=>(await call()).threads.find(t=>t.peer===other);
    const out=await find();
    assert.equal(out.label,'二次跟进客户');
    assert.equal(out.due,day(0));
    assert.doesNotMatch(JSON.stringify(out),/hidden@example|private message body/);
    await call(site,edit(out,'followed'));
    await cloud('customer',60,subject,-2,mid,'sent',other);
    const synced=await find();
    assert.equal(synced.anchor,out.anchor);
    assert.equal(synced.status,'followed');
    assert.equal(synced.messages.length,1);
    console.log('PASS ordinary sent message reminder, stable IMAP merge, hidden Bcc and body');
    const lead='purchasing@acme.invalid',finance='finance@acme.invalid',colleague='sales@acme.invalid';
    for(const [id,email] of [[1,lead],[2,finance],[3,colleague]]){
      await run(crm,"INSERT INTO crm_customers(id,site,name,company,email,phone,country,note,created) VALUES(?,?,'Demo','Acme',?,'','','','now')",id,site,email);
    }
    for(const [id,stage,title] of [[11,'won','Machine parts · PO SMP910'],[12,'lost','Previous PO P44501'],[13,'new','Order 99001001']]){
      await run(crm,"INSERT INTO crm_deals(id,site,customer_id,stage,title,source,stage_since,created,next_step,due,note,specs) VALUES(?,?,1,?,?,'mail','now','now','','','','{}')",id,site,stage,title);
    }
    await run(crm,"INSERT INTO crm_deal_contacts VALUES(?,11,2,'finance')",site);
    await run(crm,"INSERT INTO crm_deal_mail_refs VALUES(?,11,?,'<payment>','SMP910')",site,finance);
    const sent=(uid,subject,address=lead,mid='<crm'+uid+'>')=>cloud('customer',uid,subject,-3,mid,'sent',address);
    await sent(80,'PO SMP910');
    await sent(81,'PO SMP910 · payment',finance);
    await sent(82,'Shipment Update Order P44501');
    await sent(83,'Bank receipt',finance,'<payment>');
    await sent(84,'Order 99001001');
    await sent(85,'PO SMP910',colleague);
    await sent(86,'M16 · New Inquiry');
    await cloud('other',87,'PO SMP910',-6,'<crm80>','sent',lead);
    await sent(89,'Re: Shipment update',finance);
    await run(mail,"INSERT INTO mail_facts VALUES('customer','sent',89,?,'contact',?,'',1)",site,JSON.stringify({email:finance,refs:['<payment>']}));
    await sent(90,'Re: New inquiry for order 99001001',finance);
    await run(mail,"INSERT INTO mail_facts VALUES('customer','sent',90,?,'contact',?,'',1)",site,JSON.stringify({email:finance,refs:['<payment>']}));
    await run(db,"INSERT INTO biz_letters VALUES(70,?,?,'sent','1',70,'<imported>','legacy',?,'Old deal',?,'',?,?,0,10,'',11)",
      site,buyer,day(-4)+' 16:00:00',lead,buyer,lead);
    assert.equal((await call()).threads.find(t=>t.thread==='legacy').stage,'won');
    assert.ok(!Object.hasOwn(await call(),'orders'));
    const pipeline=async s=>(await mf.dispatchFetch(base+'/api/business?site='+s+'&view=pipeline')).json();
    const board=await pipeline(site);
    assert.deepEqual(Object.keys(board.orders),['11']);
    assert.equal(board.orders[11].company,'Acme');
    assert.deepEqual(board.orders[11].contacts.map(c=>c.id).sort(),[1,2]);
    assert.equal(board.threads.filter(t=>t.closed&&t.deal_id===11).length,5);
    assert.deepEqual((await pipeline('meadow')).orders,{});
    const getThread=async(uid,s=site)=>(await call(s)).threads.find(t=>t.messages.some(m=>m.uid===uid));
    const ready=(await counts(site)).reminders.customer;
    for(const uid of [80,81,82,83,89]){
      const sold=await getThread(uid);
      assert.equal(sold.status,'closed');assert.equal(sold.due,'');
      assert.ok(sold.messages.every(m=>!Object.hasOwn(m,'refs')));
      assert.equal(sold.stage,uid===82?'lost':'won');
      await call(site,{...edit(sold,'schedule'),next_date:day(4)},409);
      await call(site,{...edit(sold,'reopen')},409);
      await call(site,edit(sold,'trash'),409);
    }
    for(const uid of [84,85,86,90])assert.equal((await getThread(uid)).status,'due');
    assert.equal((await getThread(87,'meadow')).status,'due');
    assert.equal(ready,4);
    await cloud('customer',88,'Bank receipt',-2,'<independent>','sent',finance);
    assert.equal((await getThread(88)).status,'due','A new message with the same generic subject cannot inherit an old sale');
    assert.equal((await counts(site)).reminders.customer,5);
    await run(crm,"UPDATE crm_deals SET stage='review' WHERE id=11 AND site=?",site);
    assert.equal((await getThread(80)).status,'due');
    assert.equal((await counts(site)).reminders.customer,9);
    await run(crm,"UPDATE crm_deals SET stage='won' WHERE id=11 AND site=?",site);
    await sent(91,"Season's Greetings and Happy New Year");
    assert.equal((await getThread(91)).status,'review');
    const relay='relay@test.invalid';
    await run(crm,"INSERT INTO crm_deal_mail_refs VALUES(?,11,?,'<crm92>','SMP910')",site,relay);
    await sent(92,'PO SMP910 alias',relay);
    await sent(93,'Other PO SMP910',relay);
    assert.equal((await getThread(92)).status,'closed');
    assert.equal((await getThread(93)).status,'due');
    const beforeTrash=(await counts(site)).reminders.customer;
    for(const uid of [94,95]){
      await sent(uid,'Separate message '+uid);
      await run(mail,"INSERT INTO mail_facts VALUES('customer','sent',?,?,'contact',?,'',1)",uid,site,JSON.stringify({email:lead,stage:uid===94?'spam':'review'}));
    }
    await run(mail,"INSERT INTO mail_trash VALUES(?,'customer','sent',95,'trash-id','lead','now')",site);
    assert.equal(await getThread(94),undefined);
    assert.equal(await getThread(95),undefined);
    assert.equal((await counts(site)).reminders.customer,beforeTrash);
    await run(mail,'DELETE FROM mail_trash WHERE site=?',site);
    assert.equal((await getThread(95)).status,'due');
    const original=await getThread(95);
    const remove=edit(original,'trash');
    await call('meadow',remove,404);
    await call(site,{...remove,account},404);
    await call(site,{...remove,anchor:'stale'},409);
    await call(site,edit(original,'restore'),409);
    const totals=await counts(site);
    assert.deepEqual((await Promise.all([1,2].map(()=>call(site,remove,null)))).sort(),[200,409]);
    const deleted=await getThread(95);
    assert.equal(deleted.trashed,true);
    assert.equal(deleted.due,'');
    assert.equal((await counts(site)).reminders.customer,totals.reminders.customer-1);
    assert.equal((await counts(site)).unread,totals.unread);
    assert.equal((await getThread(93)).status,'due');
    assert.deepEqual(deleted.messages,original.messages);
    await call(site,edit(deleted,'trash'),409);
    await call(site,edit(deleted,'close'),409);
    await call(site,{...edit(deleted,'stage'),stage:'won'},409);
    await call(site,edit(deleted,'restore'));
    const restored=await getThread(95);
    assert.ok(!restored.trashed);
    assert.equal(restored.stage,original.stage);
    assert.equal(restored.due,original.due);
    assert.equal((await counts(site)).reminders.customer,totals.reminders.customer);
    await call(site,edit(restored,'trash'));
    const prior=await getThread(95);
    await cloud('customer',97,'Re: '+prior.messages[0].subject,-1,'<newcustomerreply>','inbox',lead);
    const replied=await getThread(97);
    assert.equal(replied.thread,prior.thread);
    assert.ok(!replied.trashed);
    await call(site,edit(prior,'restore'),409);
    console.log('PASS reversible pipeline trash, tenant guards, stale actions, related reminders, closed deal protection and new replies');
    console.log('PASS closed CRM orders suppress reminders only for their linked messages or matching order and participant');
    for(const p of ['/mail','/followups','/pipeline','/outreach?kind=editor','/outreach?kind=prospect','/business-assets/style.css','/business-assets/app.js'])
      assert.equal((await mf.dispatchFetch(base+p)).status,200);
    await call('beacon',null,400);
    assert.equal((await mf.dispatchFetch(base+'/api/business',{method:'POST',body:'{}'})).status,403);
    console.log('PASS D1 merge, identity, tenant, reminders, overview, consent, history, reply, stages, CAS and routes');
  }finally{await mf.dispose();}
})().catch(e=>{console.error(e.stack);process.exitCode=1;});
