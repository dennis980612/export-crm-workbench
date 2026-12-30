'use strict';
// Exercise the scheduled entry point and the deployed UI, without network or real messages.
module.exports=async({p,mf,open,resize,png,assert,errors})=>{
  const crm=await mf.getD1Database('CRM'),mail=await mf.getD1Database('MAIL_DB');
  const peer='buyer@sample.invalid',now=Date.now(),time=new Date(now).toISOString();
  const run=(db,sql,...args)=>db.prepare(sql).bind(...args).run();
  const worker=await mf.getWorker();
  for(const [site,model,id,minute,width] of [['orbit','M12',11,2,1440],['meadow','6063',21,4,390]]){
    const box=require('node:crypto').randomUUID(),account='sales@'+site+'.example.invalid';
    await run(mail,"INSERT INTO mail_accounts(id,site,account,purpose,provider,sealed,updated,last_sync,started,next_at) VALUES(?,?,?,'customer','tencent','fixture',?,?,1,?)",box,site,account,time,time,now+3600000);
    await run(crm,"INSERT INTO crm_customers(id,site,name,company,email,phone,country,note,created) VALUES(?,?,'Alex','Example',?,'','','',?)",id,site,peer,time);
    await run(crm,"INSERT INTO crm_deals VALUES(?,?,?,?,?,'quoted','2026-12-29','mail','Call','2030-12-31','','{}')",id,site,time,id,model);
    const parent='<root@sample.invalid>',mid='<in@sample.invalid>',title='Re: '+model+' drawing';
    await run(crm,"INSERT INTO crm_deal_mail_refs VALUES(?,?,?,?,'')",site,id,peer,parent);
    for(const uid of [1,2]){
      const facts={email:peer,parent,stage:'review',refs:[parent],cc:[],bodyModel:model,newRequest:uid===2,readStatus:'ok'};
      await run(mail,"INSERT INTO mail_headers VALUES(?,'inbox',?,?,?,?,?,?,1)",box,uid,time,title,peer,account,uid===1?mid:'<different@sample.invalid>');
      await run(mail,"INSERT INTO mail_facts VALUES(?,'inbox',?,?,?,?,'',?)",box,uid,site,'a'.repeat(64),JSON.stringify(facts),now);
    }
    const content={to:[peer],cc:[],bcc:[],subject:title+' confirmed',body:'Thanks, confirmed.',parent:mid};
    await run(mail,"INSERT INTO mail_outbox(id,box,site,version,mid,content,created,changed,status) VALUES(?,?,?,'v1',?,?,?,?,'accepted')",
      box,box,site,'<sent@'+site+'.example.invalid>',JSON.stringify(content),now+9000,now+9000);
    for(let i=0;i<2;i++)await worker.scheduled({scheduledTime:Date.UTC(2026,11,29,10,minute+i*5),cron:'* * * * *'});
    const {results}=await crm.prepare('SELECT * FROM crm_logs WHERE site=?').bind(site).all();
    assert.equal(results.length,2,site);
    assert.ok(results.every(r=>r.deal_id===id&&r.channel==='email'&&!r.due));
    await resize(width,860);
    const url='/crm?site='+site+'&view=deals&deal='+id;
    await open(url);
    await p.click('#crmMailLinks');
    await p.locator('#summary .event strong').filter({hasText:'confirmed'}).waitFor();
    const events=await p.locator('#summary [id^=profileLog-]').allTextContents();
    assert.equal(events.length,2);
    assert.match(events[0],/发件.*自动关联/);
    assert.match(events[1],/收件.*自动关联/);
    await png('linked-'+width);
    await p.route('**/api/storage/mail',route=>route.fulfill({status:503,body:'{}'}));
    await open('/cloud-mail?site='+site);
    const rows=p.locator('#letters details');
    await rows.nth(1).locator('summary').click();
    await rows.nth(1).locator('.mailCRMBar a').waitFor();
    assert.equal(await rows.nth(1).locator('.mailCRMBar a').getAttribute('href'),url);
    await rows.first().locator('summary').click();
    assert.equal(await rows.first().locator('.mailCRMBar a').count(),0);
    await rows.first().locator('[data-mail-crm="attach"]').click();
    await p.locator('#mailCRMDeal').waitFor();
    assert.equal(await p.locator('#mailCRMResult a').count(),0);
    await p.click('#mailCRMClose');
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    console.log('PASS scheduled '+site+' delivery, duplicate cron, activity timeline, exact links and unresolved new request at '+width);
  }
  assert.deepEqual(errors,[]);
};
