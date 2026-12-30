'use strict';
// Run with checks/harness.cjs against the packaged Worker and its temporary databases.
module.exports=async({p,mf,open,png,resize,assert,errors,origin})=>{
  const crm=await mf.getD1Database('CRM'),mail=await mf.getD1Database('MAIL_DB');
  const peer='buyer@sample.invalid',date='2026-12-01',original='M12 original',boxes=new Map();
  const run=(db,sql,...args)=>db.prepare(sql).bind(...args).run();
  const rows=async(db,sql,...args)=>(await db.prepare(sql).bind(...args).all()).results;
  const contacts=site=>rows(crm,'SELECT id,name,email,company FROM crm_customers WHERE site=? ORDER BY id',site);
  const deals=site=>rows(crm,'SELECT id,title,customer_id,stage,next_step,due FROM crm_deals WHERE site=? ORDER BY id',site);
  for(const site of ['orbit','meadow']){
    const box=require('node:crypto').randomUUID(),account='inquiries@'+site+'.example.invalid';
    boxes.set(site,box);
    await run(mail,"INSERT INTO mail_accounts(id,site,account,purpose,provider,sealed,updated,last_sync,started) VALUES(?,?,?,'customer','tencent','fixture',?,?,1)",box,site,account,date,date);
    for(const [uid,folder,subject,from,to] of [
      [11,'inbox','M16 new request','Alex Doe <Buyer@Sample.Invalid>',account],
      [12,'sent',(site==='orbit'?'M12':'M16')+' drawing confirmation',account,'Alex Doe <'+peer+'>']
    ])await run(mail,'INSERT INTO mail_headers VALUES(?,?,?,?,?,?,?,?,?)',box,folder,uid,date+'T09:01:00Z',subject,from,to,'<'+site+'-'+uid+'@sample.invalid>',Number(folder==='inbox'));
  }
  await run(crm,"INSERT INTO crm_customers(id,site,name,company,email,phone,country,note,created) VALUES(1,'orbit','Original buyer','Original firm',?,'','','',?)",peer,date);
  await run(crm,"INSERT INTO crm_deals(id,site,customer_id,title,stage,source,stage_since,created,next_step,due,note,specs) VALUES(11,'orbit',1,?,'review','manual',?,?,'Review','2030-12-31','','{}')",original,date,date);
  const before=await rows(mail,'SELECT * FROM mail_headers ORDER BY box,uid');
  const existing=await contacts('orbit'),initial=await deals('orbit');
  // A normal empty MIME body must not hide the CRM toolbar. No IMAP, SMTP or external HTTP.
  await p.route('**/api/storage/mail',async route=>{
    const req=route.request();
    assert.equal(req.method(),'POST');
    const {site,box,folder,uid,mid}=req.postDataJSON();
    assert.equal(box,boxes.get(site));assert.equal(mid,'<'+site+'-'+uid+'@sample.invalid>');
    assert.equal(folder,uid===11?'inbox':'sent');
    const body=new FormData();
    body.set('detail',JSON.stringify({text:'',cc:[],replyTo:[]}));
    const response=new Response(body);
    await route.fulfill({contentType:response.headers.get('content-type'),body:Buffer.from(await response.arrayBuffer())});
  });
  const modal=p.locator('#mailCRM');
  const fit=async()=>assert.ok(await p.evaluate(()=>{
    const d=document.getElementById('mailCRM');
    return document.documentElement.scrollWidth<=innerWidth+1&&(!d||d.scrollWidth<=d.clientWidth+1);
  }),'mail detail or CRM dialog overflows the viewport');
  const expand=async folder=>{
    if(folder==='sent')await p.click('#sent');
    const row=p.locator('#letters details').filter({hasText:folder==='inbox'?'M16 new request':'drawing confirmation'});
    await row.locator('summary').click();
    for(const [action,label] of [['customer','登记客户'],['new','新建询盘'],['attach','关联已有询盘']]){
      const button=row.locator('[data-mail-crm="'+action+'"]');
      await button.waitFor();
      assert.ok((await button.innerText()).includes(label));
    }
    await fit();
    await p.waitForTimeout(250);
    return async action=>{
      await row.locator('[data-mail-crm="'+action+'"]').click();
      await modal.waitFor();
    };
  };
  const close=async()=>{await p.click('#mailCRMClose');await modal.waitFor({state:'hidden'});};
  const result=async(site,key)=>{
    const link=p.locator('#mailCRMResult a[href*="'+key+'="]').first();await link.waitFor();
    const dest=new URL(await link.getAttribute('href'),p.url());
    assert.equal(dest.origin,origin);assert.equal(dest.pathname,'/crm');
    assert.equal(dest.searchParams.get('site'),site);
    assert.ok(!dest.href.includes('@')&&!dest.href.includes('%40'));
    assert.equal(new URL(p.url()).pathname,'/cloud-mail');
    await fit();return Number(dest.searchParams.get(key));
  };
  const save=async()=>{await p.locator('#mailCRMSave:enabled').click();};
  p.setDefaultTimeout(8500);
  for(const [site,width] of [['orbit',1440],['meadow',390]]){
    await resize(width,860);await open('/cloud-mail?site='+site);
    const inbox=await expand('inbox');
    await png('mail-actions-'+width);
    await inbox('customer');
    if(site==='meadow'){
      await p.fill('#mailCRMName','Aluminium buyer');await p.fill('#mailCRMCompany','Sample Aluminium');
      assert.equal((await contacts(site)).length,0);await fit();await p.waitForTimeout(260);await png('mail-customer-'+width);await save();
    }
    const who=await result(site,'customer');
    const customers=await contacts(site);
    assert.equal(customers.length,1);assert.equal(customers[0].id,who);assert.equal(customers[0].email,peer);
    if(site==='orbit')assert.deepEqual(customers,existing);
    else{assert.notEqual(who,1);assert.equal(customers[0].name,'Aluminium buyer');}
    await close();await inbox('customer');assert.equal(await result(site,'customer'),who);await close();
    const title='M16 project '+site;
    await inbox('new');await p.fill('#mailCRMTitle',title);
    assert.equal((await deals(site)).length,site==='orbit'?1:0);
    await fit();await p.waitForTimeout(260);await png('mail-new-'+width);await save();
    const id=await result(site,'deal');await close();
    const projects=await deals(site);
    assert.equal(projects.length,site==='orbit'?2:1);
    assert.equal(projects.at(-1).id,id);assert.equal(projects.at(-1).title,title);
    assert.equal(projects.at(-1).customer_id,who);assert.ok(projects.at(-1).next_step&&projects.at(-1).due);
    await p.reload();const same=await expand('inbox');
    await same('new');assert.equal(await result(site,'deal'),id);await close();
    const sent=await expand('sent');await sent('attach');
    const target=site==='orbit'?11:id;
    await p.locator('#mailCRMDeal option[value="'+target+'"]').waitFor({state:'attached'});
    if(site==='meadow')assert.equal(await p.locator('#mailCRMDeal option[value="11"]').count(),0);
    await p.selectOption('#mailCRMDeal',String(target));await fit();await p.waitForTimeout(260);await png('mail-attach-'+width);
    await save();assert.equal(await result(site,'deal'),target);await close();
    await sent('attach');assert.equal(await result(site,'deal'),target);await close();
    assert.deepEqual(await deals(site),projects);
    assert.deepEqual(await contacts(site),customers);
    await open('/crm?site='+site+'&view=deals&deal='+target);
    await p.click('#crmMailLinks');
    await p.locator('#summary .event strong').filter({hasText:'drawing confirmation'}).waitFor();
    assert.equal(await p.locator('#summary .event strong').filter({hasText:'M16 new request'}).count(),site==='meadow'?1:0);
    await fit();
    console.log('PASS',site,width,'same address in two brands, customer reuse, new M16, existing inquiry, reopen and scoped links');
  }
  await resize(320,650);await open('/cloud-mail?site=orbit');
  const sent=await expand('sent');await sent('attach');assert.equal(await result('orbit','deal'),11);
  await p.waitForTimeout(260);await png('mail-existing-320');await close();
  assert.deepEqual((await deals('orbit'))[0],initial[0]);
  assert.deepEqual(await contacts('orbit'),existing);
  assert.deepEqual(await rows(mail,'SELECT * FROM mail_headers ORDER BY box,uid'),before);
  assert.equal(await mail.prepare('SELECT count(*) AS n FROM mail_outbox').first('n'),0);
  assert.deepEqual(errors,[]);
  console.log('PASS narrow mobile, source messages untouched, no mail outbox writes');
};
