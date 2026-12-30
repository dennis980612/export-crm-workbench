'use strict';
// Isolated Worker and temporary D1. Deliberately reuse a subject and address across accounts.
module.exports=async({p,mf,png,open,resize,assert,errors})=>{
  const crm=await mf.getD1Database('CRM'),mail=await mf.getD1Database('MAIL_DB');
  const first='inquiry@orbit.example.invalid',second='other@orbit.example.invalid',peer='team@example.invalid';
  const day='2024-01-03',subject='Supplier registration M12',other='M16 sample details';
  const main='/pipeline?site=orbit&state=review';
  for(const [box,account,site] of [['a',first,'orbit'],['b',second,'orbit'],['c','inquiry@meadow.example.invalid','meadow']]){
    await mail.prepare("INSERT INTO mail_accounts(id,site,account,purpose,provider,sealed,updated,last_sync,started) VALUES(?,?,?,'customer','tencent','mock',?,?,1)")
      .bind(box,site,account,day,day).run();
    for(const [uid,title] of (box==='a'?[[1,subject],[2,other]]:[[1,subject]])){
      await mail.prepare("INSERT INTO mail_headers VALUES(?,'sent',?,?,?,?,?,?,1)")
        .bind(box,uid,day+'T01:00:00Z',title,account,peer,'<'+box+uid+'@example.invalid>').run();
    }
  }
  await crm.prepare("INSERT INTO crm_customers(id,site,name,company,email,phone,country,note,created) VALUES(1,'orbit','Alex','Example',?,'','','',?)").bind(peer,day).run();
  await crm.prepare("INSERT INTO crm_deals(id,site,customer_id,title,stage,source,stage_since,created,next_step,due,note,specs) VALUES(11,'orbit',1,'Separate inquiry','review','manual',?,?,'Call','','','{}')").bind(day,day).run();
  const snapshot=async()=>Promise.all([[crm,'crm_customers'],[crm,'crm_deals'],[mail,'mail_headers'],[mail,'mail_accounts']].map(async([db,table])=>
    (await db.prepare('SELECT * FROM '+table+' ORDER BY rowid').all()).results));
  const original=await snapshot();
  const cards=p.locator('#cards .card');
  const source=cards.filter({hasText:subject}).filter({hasText:first});
  const tab=group=>p.locator('#pipelineTabs [data-group="'+group+'"]');
  const done=async()=>{await p.waitForSelector('#workspace:visible:not([inert])');await p.waitForSelector('#reload:enabled');};
  const fit=async()=>assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'page overflow');
  const change=async button=>{
    const reload=p.waitForResponse(r=>r.request().method()==='GET'&&new URL(r.url()).pathname==='/api/business');
    await button.click();assert.equal((await reload).status(),200);await done();
  };
  const confirm=accept=>p.once('dialog',async d=>{
    const message=d.message();
    if(accept)await d.accept();else await d.dismiss();
    assert.ok(message.includes(subject)&&message.includes(first)&&message.includes('回收站'));
  });
  for(const [w,h] of [[1440,900],[390,844],[320,650]]){
    await resize(w,h);await open(main);await done();
    assert.equal(await cards.count(),3);
    await png('review-'+w);
    await source.click();await p.click('#tabs [data-edit=history]');await fit();
    await png('detail-'+w);
    confirm(false);await p.click('#trashThread');
    assert.ok(await p.isVisible('#detail[open]'));assert.equal(await cards.count(),3);
    confirm(true);await change(p.locator('#trashThread'));
    assert.ok(await p.isHidden('#detail'));assert.equal(await source.count(),0);
    assert.equal(await cards.count(),2);
    assert.match(await cards.filter({hasText:subject}).innerText(),/other@orbit/);
    assert.match(await cards.filter({hasText:first}).innerText(),/M16 sample/);
    await p.reload();await done();await tab('review').click();assert.equal(await source.count(),0);
    await tab('trash').click();assert.equal(await cards.count(),1);await fit();
    await p.fill('#search','M16');assert.ok(await p.isVisible('#empty'));
    await p.fill('#search','M12');assert.equal(await source.count(),1);
    await p.fill('#search','');await p.selectOption('#account',second);assert.equal(await cards.count(),0);
    await p.selectOption('#account','');await source.waitFor();await png('pipeline-trash-'+w);
    await p.selectOption('#site','meadow');await done();await tab('review').click();
    assert.equal(await cards.count(),1);assert.match(await cards.first().innerText(),/inquiry@meadow/);
    await tab('trash').click();assert.ok(await p.isVisible('#empty'));
    await open('/followups?site=orbit');await done();
    assert.equal(await p.locator('#rows tr').count(),2);
    await open(main);await done();await tab('trash').click();
    await change(p.locator('#cards .trash-action'));
    await tab('trash').click();assert.ok(await p.isVisible('#empty'));await tab('review').click();await source.waitFor();
    await p.selectOption('#account',first);await p.fill('#search','M12');
    confirm(true);await change(p.locator('#cards .trash-action'));
    await tab('trash').click();await change(p.locator('#cards .trash-action'));
    await open('/followups?site=orbit');await done();
    assert.equal(await p.locator('#rows tr').count(),3);
    assert.deepEqual(await snapshot(),original);
    console.log('PASS pipeline trash',w,'detail, cancel, card, restore, persistence, search, reminders, isolated account and brand, original mail and CRM unchanged');
  }
  const more=Array.from({length:96},(_,n)=>mail.prepare("INSERT INTO mail_headers VALUES('a','sent',?,?,?,?,?,?,1)")
    .bind(100+n,day+'T02:00:00Z','Review '+n,first,peer,'<extra'+n+'@example.invalid>'));
  await mail.batch(more);
  await resize(1440,860);await open(main);await done();
  assert.match(await tab('review').innerText(),/99/);
  await p.click('#cards .more');await p.click('#cards .more');
  assert.equal(await cards.count(),60);
  const target=p.locator('#cards .trash-action').nth(52);
  await target.scrollIntoViewIfNeeded();
  const top=await p.evaluate(()=>window.scrollY);
  p.once('dialog',d=>d.accept());await change(target);
  assert.match(await tab('review').innerText(),/98/);
  assert.equal(await cards.count(),60);
  assert.ok(Math.abs(await p.evaluate(()=>window.scrollY)-top)<150);
  await open('/pipeline?site=orbit&state=trash');await done();
  assert.equal(await cards.count(),1);
  await cards.first().click();
  await p.waitForSelector('#detail[open]');
  assert.ok(await p.isDisabled('#tabs [data-edit=record]'));
  await change(p.locator('#trashThread'));
  assert.match(await tab('review').innerText(),/99/);
  assert.deepEqual(errors,[]);
  console.log('PASS 99-card review list, retained position, recycle deep link and detail restore');
};
