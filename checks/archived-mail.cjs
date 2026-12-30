'use strict';
// Simulate a new sync and a reread of mail from an archived customer's address.
module.exports=async({mf,origin,auth,assert})=>{
  const crm=await mf.getD1Database('CRM'),mail=await mf.getD1Database('MAIL_DB'),w=await mf.getWorker();
  const run=(db,sql,...args)=>db.prepare(sql).bind(...args).run();
  const api=async(path,body,rev=0,status=200)=>{
    const r=await mf.dispatchFetch(origin+'/api/'+path,body?{method:'POST',headers:{...auth,Origin:origin,'Content-Type':'application/json',
      'X-ExportCRM':'1','X-CRM-Revision':String(rev)},body:JSON.stringify(body)}:{headers:auth});
    const data=await r.json();assert.equal(r.status,status,path+': '+(data.error||''));return data;
  };
  const now=Date.now(),date=new Date(now).toISOString(),site='orbit',a='buyer@example.invalid',b='engineer@example.invalid';
  const boxes={},root='<parent@example.invalid>',crmState=()=>api('crm?site='+site);
  for(const [brand,id] of [[site,1],['meadow',2]]){
    const box=boxes[brand]=require('node:crypto').randomUUID();
    await run(mail,"INSERT INTO mail_accounts(id,site,account,purpose,provider,sealed,enabled,started,updated,next_at) VALUES(?,?,?,'customer','tencent','fixture',1,1,?,?)",box,brand,'sales@'+brand+'.com',date,now+3600000);
    await run(crm,"INSERT INTO crm_customers(id,site,name,company,email,phone,country,note,created) VALUES(?,?,'Buyer','Sample',?,'','','',?)",id,brand,a,date);
    await run(crm,"INSERT INTO crm_deals VALUES(?,?,?,?,'Shared project','quoted','2026-12-29','mail','Call','2030-01-01','','{}')",id,brand,date,id);
    await run(crm,"INSERT INTO crm_deal_mail_refs VALUES(?,?,?,?,'AB1234')",brand,id,a,root);
  }
  await run(crm,"INSERT INTO crm_customers(id,site,name,company,email,phone,country,note,created) VALUES(3,?,'Engineer','Sample',?,'','','',?)",site,b,date);
  await run(crm,"INSERT INTO crm_deal_contacts VALUES(?,1,3,'technical')",site);
  async function sync(brand,uid,peer,folder='inbox'){
    const own='sales@'+brand+'.com',mid='<m'+uid+'@sample.invalid>',box=boxes[brand],sent=folder==='sent';
    await run(mail,'INSERT INTO mail_headers VALUES(?,?,?,?,?,?,?,?,1)',box,folder,uid,date,'Re: Project '+uid,sent?own:peer,sent?peer:own,mid);
    const facts={email:peer.toLowerCase(),stage:'review',parent:root,refs:[root],readStatus:'ok',cc:peer===b?[a]:[]};
    await run(mail,"INSERT INTO mail_facts VALUES(?,?,?,?,?,?,'',?)",box,folder,uid,brand,(peer===b?'b':'a').repeat(64),JSON.stringify(facts),now);
    return {site:brand,mode:'new',op:'mailCRM',uid,box,folder,mid,date};
  }
  const old=await sync(site,1,a);
  await api('crm/record-trash',{kind:'customer',id:1,site,action:'trash',deal_ids:[]});
  await run(mail,"UPDATE mail_facts SET processed=processed+1,facts=json_set(facts,'$.reread',1) WHERE site=?",site);
  await sync(site,2,a.toUpperCase(),'sent');await sync(site,3,b);await sync('meadow',1,a);
  await api('register',old,0,409);
  const tick=minute=>w.scheduled({scheduledTime:Date.UTC(2026,11,29,10,minute),cron:'* * * * *'});
  await tick(2);await tick(4);await tick(7);
  let state=await crmState();
  assert.equal(state.customers.length,1);assert.equal(state.deals.length,1);
  assert.equal(state.logs.length,1);assert.ok(state.logs[0].text.includes(b));
  const directory=await api('register?site='+site);
  assert.deepEqual(directory.rows.map(r=>r.email),[b]);
  assert.ok(directory.threads.every(t=>t.people.every(p=>p.email!==a)));
  const reminders=await api('business?site='+site);
  assert.deepEqual(reminders.threads.map(t=>t.peer),[b]);
  assert.equal((await api('crm?site=meadow')).logs.length,1);
  assert.equal((await api('business?site=meadow')).threads[0].peer,a);
  await api('crm/record-trash',{site,kind:'customer',id:1,action:'restore'},state.revision);
  await tick(12);await tick(17);
  state=await crmState();
  assert.equal(state.customers.length,2);assert.equal(state.logs.length,3);
  assert.equal((await api('register?site='+site)).rows.length,2);
  assert.equal((await api('business?site='+site)).threads.length,3);
  console.log('PASS reread, new sent mail, archived CC, confirmed shared contact, no repeat registration or reminder, second brand, explicit restoration');
};
