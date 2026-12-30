'use strict';
// Deleting an inquiry must neither delete a message nor move its future replies to another order.
module.exports=async({mf,auth,assert,origin})=>{
  const crm=await mf.getD1Database('CRM'),mail=await mf.getD1Database('MAIL_DB');
  const worker=await mf.getWorker(),now=Date.now(),date=new Date(now).toISOString(),site='orbit';
  const box=require('node:crypto').randomUUID(),account='sales@orbit.example.invalid',email='buyer@sample.invalid';
  const sql=(db,q,...args)=>db.prepare(q).bind(...args).run();
  const api=async(path,body,revision=0,status=200)=>{
    const res=await mf.dispatchFetch(origin+'/api/'+path,body?{method:'POST',headers:{...auth,Origin:origin,
      'Content-Type':'application/json','X-ExportCRM':'1','X-CRM-Revision':String(revision)},body:JSON.stringify(body)}:{headers:auth});
    const data=await res.json();assert.equal(res.status,status,path+' '+(data.error||''));return data;
  };
  await sql(mail,"INSERT INTO mail_accounts(id,site,account,purpose,provider,sealed,updated,last_sync,started,next_at) VALUES(?,?,?,'customer','tencent','fixture',?,?,1,?)",box,site,account,date,date,now+3600000);
  await sql(crm,"INSERT INTO crm_customers(id,site,created,name,company,email,phone,country,note) VALUES(1,?,?,'Buyer','Sample',?,'','','')",site,date,email);
  const request={op:'mailCRM',site,mode:'attach',box,folder:'inbox',uid:1,date,mid:'<1@sample.invalid>'};
  for(const id of [1,2]){
    await sql(crm,"INSERT INTO crm_deals VALUES(?,?,?,1,?,'quoted','2026-12-29','mail','Review','2030-01-01','','{}')",id,site,date,'Order '+id);
    await sql(crm,"INSERT INTO crm_deal_mail_refs VALUES(?,?,?,?,'AX1234')",site,id,email,'<'+id+'@sample.invalid>');
  }
  for(const uid of [1,2,3,4,5]){
    const parent=uid===3||uid===4?'<'+(uid-2)+'@sample.invalid>':'';
    const facts={email,stage:'review',parent,refs:parent?[parent]:[],readStatus:'ok',cc:[]};
    const subject=uid===5?'PO AX1234':'Order '+uid;
    await sql(mail,"INSERT INTO mail_headers VALUES(?,'inbox',?,?,?,?,?,?,1)",box,uid,date,subject,email,account,'<'+uid+'@sample.invalid>');
    await sql(mail,"INSERT INTO mail_facts VALUES(?,'inbox',?,?,?,?,'',?)",box,uid,site,'a'.repeat(64),JSON.stringify(facts),now);
  }
  const messages=async()=> (await api('cloud-mail?site=orbit&id='+box+'&folder=inbox')).messages;
  const directory=async()=> (await api('register?site=orbit')).threads;
  const reminders=async()=> (await api('business?site=orbit')).threads.map(t=>t.subject);
  // This one is connected only through the register, with no per-message CRM reference.
  const old='2026-11-20T00:00:00.000Z',subject='Spam submission';
  await sql(mail,"INSERT INTO mail_headers VALUES(?,'sent',6,?,?,?,?,'<6@sample.invalid>',0)",box,old,subject,account,'source@sample.invalid');
  const lead={email:'source@sample.invalid',stage:'review',cc:[],refs:[],readStatus:'ok'};
  await sql(mail,"INSERT INTO mail_facts VALUES(?,'sent',6,?,?,?,'',?)",box,site,'b'.repeat(64),JSON.stringify(lead),now);
  const thread=(await directory()).find(t=>t.title===subject);
  await sql(crm,'INSERT INTO crm_deal_threads VALUES(?,?,?)',site,1,thread.id);
  assert.equal((await api('business?site=orbit')).threads.find(t=>t.subject===subject).status,'due');
  assert.equal((await api('register',request)).deal_id,1);
  await api('crm/deal-trash',{site,id:1,action:'trash'});
  const remaining=await reminders();
  assert.ok(!remaining.includes(subject)&&!remaining.includes('Order 1')&&remaining.includes('Order 2'));
  assert.equal((await messages()).find(m=>m.uid===1).deal_id,undefined);
  assert.ok(!(await directory()).some(t=>t.deal_id===1));
  await api('register',request,0,409);
  const tick=async()=>worker.scheduled({scheduledTime:Date.UTC(2026,11,29,10,2),cron:'* * * * *'});
  await tick();
  const logIds=async()=> (await crm.prepare('SELECT deal_id FROM crm_logs ORDER BY deal_id').all()).results.map(r=>r.deal_id);
  assert.deepEqual(await logIds(),[2]);
  assert.equal((await api('crm/linked-mail?site=orbit&deal=1')).items.length,0);
  const state=await api('crm?site=orbit');
  await api('crm/deal-trash',{site,id:1,action:'restore'},state.revision);
  assert.equal((await messages()).find(m=>m.uid===1).deal_id,1);
  assert.equal((await api('register',request)).deal_id,1);
  assert.ok((await directory()).some(t=>t.deal_id===1));
  await tick();await tick();
  assert.deepEqual(await logIds(),[1,2]);
  assert.ok((await reminders()).includes(subject));
  assert.equal(await mail.prepare('SELECT count(*) n FROM mail_headers').first('n'),6);
  console.log('PASS recycle: linked messages recover, no archived activity or PO reassignment, unrelated order active and no duplicate follow-up');
};
