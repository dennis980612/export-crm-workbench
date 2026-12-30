// Synthetic CRM only. The enclosing harness supplies a signed-in offline Worker.
module.exports=async({p,mf,open,png,resize,assert,errors})=>{
  const db=await mf.getD1Database('CRM');
  const run=(sql,...args)=>db.prepare(sql).bind(...args).run();
  const home='orbit',away='meadow',day='2026-12-28';
  for(const [id,brand,name,company,email] of [
    [1,home,'Avery','Acme','buyer@acme.invalid'],
    [2,home,'Morgan','Acme','finance@outside.invalid'],
    [3,home,'Blair',' ACME ','eng@acme.invalid'],
    [4,home,'Daria','','first@unknown.invalid'],
    [5,home,'Emil','','second@unknown.invalid'],
    [6,away,'Faye','Acme','buyer@acme.invalid'],
    [7,away,'Glenn','Other Industries','other@acme.invalid']
  ])await run("INSERT INTO crm_customers(id,site,name,company,email,phone,country,note,created) VALUES(?,?,?,?,?,'','','',?)",id,brand,name,company,email,day);
  for(const [id,brand,owner,title,stage] of [
    [11,home,1,'M12 panel order','won'],[12,home,3,'M16 cable order','won'],
    [13,home,1,'M23 new project','quoted'],[14,away,6,'Alloy housing','won'],
    [15,away,7,'Extrusion profile','sample']
  ])await run("INSERT INTO crm_deals (id,site,customer_id,title,stage,source,stage_since,created,next_step,due,note,specs) VALUES(?,?,?,?,?,'manual',?,?,'','','','{}')",id,brand,owner,title,stage,day,day);
  for(const [id,person,role] of [[11,1,'procurement'],[11,2,'finance'],[11,3,'technical'],[12,3,'technical'],[12,2,'finance'],[13,1,'procurement']])
    await run('INSERT INTO crm_deal_contacts VALUES(?,?,?,?)',home,id,person,role);
  const tab=view=>p.locator('#views [data-view="'+view+'"]');
  const mail=await mf.getD1Database('MAIL_DB');
  await mail.prepare("INSERT INTO mail_accounts(id,site,account,purpose,provider,sealed,updated,last_sync,started) VALUES('box',?,'info@orbit.example.invalid','customer','tencent','dummy',?,?,1)").bind(home,day,day).run();
  for(const [id,customer,email,deal,product] of [[1,1,'buyer@acme.invalid',11,'M12'],[2,2,'finance@outside.invalid',11,'M12'],[3,3,'eng@acme.invalid',12,'M16']]){
    const mid='<mock'+id+'@mail.invalid>';
    const fields={email,company:'Unverified Text',stage:'quoted',summary:'test',reason:'verified',product,cc:[],refs:[],readVersion:2};
    await mail.prepare("INSERT INTO mail_headers VALUES('box','inbox',?,?,?,?,?,?,1)").bind(id,day+'T09:0'+id+':00Z',product+' discussion '+id,email,'info@orbit.example.invalid',mid).run();
    await mail.prepare("INSERT INTO mail_facts VALUES('box','inbox',?,?,?,?,'',1)").bind(id,home,String(customer).repeat(64),JSON.stringify(fields)).run();
    await run("INSERT INTO crm_deal_mail_refs VALUES(?,?,?,?,'')",home,deal,email,mid);
  }
  const row=id=>p.locator('#crmGrid #rows tr[data-id="'+id+'"]');
  const lane=p.locator('.stage-lane[data-stage="won"]');
  const won=lane.locator('.deal-card');
  const fit=async()=>assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'page overflow');
  const selectSite=async site=>{
    await p.selectOption('#site',site);
    await p.waitForURL(url=>url.searchParams.get('site')===site);
    await p.locator('#board:visible:not([inert])').waitFor();
    assert.equal(await p.inputValue('#site'),site);
  };
  const checkMember=async(id,name)=>{
    if(!await row(id).isVisible())await p.locator('#crmGrid #rows tr.company-group button').first().click();
    await row(id).locator('button').first().click();
    await p.locator('#summary h3').filter({hasText:name}).first().waitFor();
  };
  for(const [width,height] of [[1440,900],[390,844],[320,680]]){
    await resize(width,height);
    await open('/crm?site='+home+'&view=customers');
    await p.locator('#crmGrid #rows tr.company-group').first().waitFor();
    assert.equal(await p.locator('#crmGrid #rows tr.company-group').count(),1);
    assert.equal((await p.innerText('#total')).replace(/\s/g,''),'1家公司·5位联系人·2位待补公司');
    assert.ok(await row(4).isVisible()&&await row(5).isVisible());
    await checkMember(1,'Avery');await checkMember(2,'Morgan');await checkMember(3,'Blair');
    await p.click('#summary .company-projects summary');
    assert.equal(await p.locator('#summary .company-projects button').count(),3);
    assert.match(await p.locator('#summary .company-projects summary').innerText(),/3 条 · 成交 2 单/);
    assert.doesNotMatch(await p.locator('#customerTimeline').innerText(),/M23/);
    await fit();await png('company-directory-'+width);
    await p.fill('#search','finance@outside.invalid');
    await checkMember(2,'Morgan');
    await p.fill('#search','');
    await tab('register').click();
    const register=p.locator('#registerPane');
    await register.locator('#rows .company-toggle').waitFor();
    assert.match(await register.locator('#count').innerText(),/1 家公司 · 3 位联系人 · 成交 2 单/);
    assert.equal(await tab('register').locator('b').innerText(),'1 家');
    await register.locator('#rows .company-toggle').click();
    assert.equal(await register.locator('#rows .member:visible').count(),3);
    await fit();await png('company-register-'+width);
    await register.locator('#threads').click();
    assert.equal(await register.locator('.thread-card').count(),2);
    assert.match(await register.locator('#threadStats').innerText(),/已关联 2 笔询盘 · 成交 2 单/);
    await register.locator('.thread-card .primary').filter({hasText:'M16'}).click();
    await p.locator('#summary h3').filter({hasText:'M16 cable order'}).first().waitFor();
    await tab('kanban').click();await lane.waitFor();
    assert.equal(await won.count(),2);
    assert.match((await lane.locator('h3').first().innerText()).replace(/\s/g,''),/1家·2单/);
    assert.equal(await p.locator('.stage-lane[data-stage=quoted] .deal-card[data-id="13"]').count(),1);
    assert.equal(await p.locator('.stage-lane .deal-card').count(),3);
    await lane.scrollIntoViewIfNeeded();await fit();await png('company-won-'+width);
    await p.fill('#search','Morgan');
    assert.equal(await won.count(),2);
    assert.equal(await p.locator('.stage-lane .deal-card').count(),2);
    await p.fill('#search','');
    for(const [id,text] of [[11,'M12 panel order'],[12,'M16 cable order']]){
      await lane.locator('.deal-card[data-id="'+id+'"]').click();
      await p.locator('#summary h3').filter({hasText:text}).first().waitFor();
      assert.equal(await p.getAttribute('#crmGrid #rows tr.active','data-id'),String(id));
      await tab('kanban').click();await lane.waitFor();
    }
    await selectSite(away);await lane.locator('[data-id="14"]').waitFor();
    assert.equal(await won.count(),1);
    assert.doesNotMatch(await p.innerText('#lanes'),/Avery|Morgan|Blair|M12|M16/);
    await tab('customers').click();await checkMember(6,'Faye');await checkMember(7,'Glenn');
    assert.equal(await p.locator('#crmGrid #rows tr.company-group').count(),0);
    await selectSite(home);await p.locator('#crmGrid #rows tr.company-group').first().waitFor();
    assert.doesNotMatch(await p.innerText('#crmGrid #rows'),/Faye|Glenn/);
    await open('/crm?site='+home+'&view=customers&customer=2');
    await p.locator('#summary h3').filter({hasText:'Morgan'}).first().waitFor();
    assert.ok(await row(2).isVisible(),'contact deep link must reveal its group');
    console.log('PASS company grouping',width,'five contacts, two unknowns, two same-stage orders, distinct other stages, participant search, deep links and brand isolation');
  }
  // Previously independent, unnamed contacts can share a group only after an explicit link.
  await run("INSERT INTO crm_deals(id,site,customer_id,title,stage,source,stage_since,created,next_step,due,note,specs) VALUES(18,?,4,'Another sample','quoted','manual',?,?,'','','','{}')",home,day,day);
  await run("INSERT INTO crm_deal_contacts VALUES(?,18,5,'technical')",home);
  await open('/crm?site='+home+'&view=customers');
  await p.locator('#crmGrid .company-toggle').filter({hasText:'同单待补公司'}).waitFor();
  assert.equal((await p.innerText('#total')).replace(/\s/g,''),'1家公司·5位联系人·2位待补公司');
  await run("UPDATE crm_customers SET email=replace(email,'unknown.invalid','gmail.com') WHERE site=? AND id IN (4,5)",home);
  await p.reload();await row(4).waitFor();
  assert.equal(await p.locator('#crmGrid tr.company-group').count(),1);
  assert.ok(await row(5).isVisible());
  assert.deepEqual(errors,[]);
};
