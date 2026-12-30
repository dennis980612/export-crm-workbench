'use strict';
// Real private Worker with isolated mail and CRM bindings. No external requests.
module.exports=async({mf,auth,origin,p,open,png,resize,assert,errors,settle})=>{
  const db=await mf.getD1Database('MAIL_DB'),crm=await mf.getD1Database('CRM'),now=new Date().toISOString();
  const run=(db,sql,...args)=>db.prepare(sql).bind(...args).run();
  const fetch=async(url,body,status=200)=>{
    const r=await mf.dispatchFetch(origin+url,{headers:{...auth,Origin:origin,'X-ExportCRM':'1','Content-Type':'application/json'},
      ...(body?{method:'POST',body:JSON.stringify(body)}:{})});
    const data=await r.json();assert.equal(r.status,status,JSON.stringify(data.error));return data;
  };
  for(const [site,width] of [['orbit',320],['meadow',1440]]){
    const box=crypto.randomUUID(),own='info@'+site+'.example.invalid',peer='buyer@example.invalid',id=width;
    const mail=(sql,...args)=>run(db,sql,...args),key='a'.repeat(64);
    await mail("INSERT INTO mail_accounts(id,site,account,purpose,provider,sealed,updated,last_sync,started,next_at) VALUES(?,?,?,'customer','tencent','test',?,?,1,?)",box,site,own,now,now,Date.now()+3600000);
    await run(crm,"INSERT INTO crm_customers(id,site,created,name,company,email,phone,country,note) VALUES(?,?,?,'Alex','Example',?,'','','')",id,site,now,peer);
    await run(crm,"INSERT INTO crm_deals VALUES(?,?,?,?,'M12','quoted','2026-12-29','mail','','','','{}')",id,site,now,id);
    await run(crm,"INSERT INTO crm_deal_mail_refs VALUES(?,?,?,?,?)",site,id,peer,'<prior@example.invalid>','');
    const newMail=async(uid,decision,subject,contact=key,email=peer)=>{
      await mail("INSERT INTO mail_headers VALUES(?,'inbox',?,?,?,?,?,?,1)",box,uid,now,subject,email,own,'<'+uid+'@example.invalid>');
      if(!decision)return;
      const data={email,stage:'inquiry',readVersion:2,readStatus:'ok',cc:[],parent:'<prior@example.invalid>',refs:['<prior@example.invalid>'],bodyModel:'M12',summary:subject,
        ...(decision==='old'?{evidence:'We sell M12 connectors in bulk. Our MOQ is 20 pieces.'}:{triage:{decision,reason:'测试依据'}})};
      await mail("INSERT INTO mail_facts VALUES(?,'inbox',?,?,?,?,'',?)",box,uid,site,contact,JSON.stringify(data),Date.now());
    };
    await newMail(1,'','Pending');
    await newMail(2,'review','Check M12');
    await newMail(3,'nonlead','Seller M16');
    await newMail(4,'old','Vendor promotion','b'.repeat(64),'sell@example.invalid');
    await newMail(5,'lead','Operator spam','c'.repeat(64),'other@example.invalid');
    await mail("INSERT INTO mail_edits VALUES(?,?,?,1)",site,'c'.repeat(64),JSON.stringify({stage:'spam'}));
    const board=async()=> (await fetch('/api/business?site='+site)).threads;
    const list=()=>fetch('/api/register?site='+site);
    const active=async()=>(await board()).filter(t=>['due','inbound','waiting'].includes(t.status)).map(t=>t.subject);
    assert.deepEqual(await active(),[],'pending, unclear and spam cannot generate reminders');
    const lead=async()=>(await list()).rows.find(r=>r.key===key);
    assert.equal((await lead()).stage,'review');assert.equal((await lead()).due,'');
    assert.equal((await list()).threads.length,0);
    const worker=await mf.getWorker();
    const tick=()=>worker.scheduled({scheduledTime:Date.UTC(2026,11,30,10,site==='orbit'?2:4),cron:'* * * * *'});
    await tick();
    const logs=async()=> (await crm.prepare('SELECT count(*) AS n FROM crm_logs WHERE site=?').bind(site).first()).n;
    assert.equal(await logs(),0);
    await resize(width,width===320?660:910);
    await open('/crm?site='+site+'&view=register');
    const panel=p.locator('#registerPane');
    await panel.locator('[data-tab=review]').click();
    await panel.locator('#rows tr button.link').first().click();
    const current=panel.locator('#history details').filter({hasText:'Check M12'});
    await current.waitFor();
    if(!await current.evaluate(n=>n.open))await current.locator('summary').click();
    const accept=current.locator('[data-decision=lead]');
    await settle();await accept.scrollIntoViewIfNeeded();
    assert.equal(await current.locator('a[href*="open="]').count(),1);
    assert.ok(await current.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    await png('review-mail-'+width);
    const sent=p.waitForRequest(r=>r.url().endsWith('/api/register')&&r.method()==='POST');
    await accept.click();
    const request=(await sent).postDataJSON();
    await panel.locator('#detail').waitFor({state:'hidden'});
    await fetch('/api/register',{...request,site:site==='orbit'?'meadow':'orbit'},409);
    await fetch('/api/register',{...request,decision:'nonlead'},409);
    assert.deepEqual(await active(),['Check M12']);
    assert.equal((await list()).threads.length,1);
    await tick();await tick();assert.equal(await logs(),1);
    assert.equal((await db.prepare("SELECT json_extract(facts,'$.triage.decision') d FROM mail_facts WHERE box=? AND uid=3").bind(box).first()).d,'nonlead');
    assert.equal((await crm.prepare("SELECT count(*) n FROM crm_deals WHERE site=?").bind(site).first()).n,1);
    await newMail(6,'review','New project M16');
    assert.ok((await lead()).reviewCount>0);
    assert.deepEqual(await active(),['Check M12']);
  }
  assert.deepEqual(errors,[]);
  console.log('PASS per-message review, inactive leads, contact isolation, stale actions, no duplicate logs, 320 and 1440');
};
