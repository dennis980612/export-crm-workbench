'use strict';
// Built private Worker, throwaway CRM and mailbox databases. No live accounts.
module.exports=async({p,mf,png,open,resize,errors,assert})=>{
  const crm=await mf.getD1Database('CRM'),mail=await mf.getD1Database('MAIL_DB');
  const run=(db,sql,...values)=>db.prepare(sql).bind(...values).run();
  const site='meadow',other='orbit',first='inquiry@meadow.example.invalid',second='sales@meadow.example.invalid';
  const boxes={a:first,b:second,c:'inquiry@orbit.example.invalid'};
  const day='2026-12-28',person=['','buy@acme.invalid','finance@example.invalid','engineering@acme.invalid','buy@acme.invalid'];
  for(const [id,account] of Object.entries(boxes)){
    await run(mail,"INSERT INTO mail_accounts(id,site,account,purpose,provider,sealed,updated,last_sync,started) VALUES(?,?,?,'customer','tencent','mock',?,?,1)",
      id,id==='c'?other:site,account,day,day);
  }
  for(const [id,name,company] of [[1,'Avery','Acme'],[2,'Morgan','Acme'],[3,'Blair',' ACME '],[4,'Sidney','Different Brand']]){
    await run(crm,"INSERT INTO crm_customers(id,site,name,company,email,phone,country,note,created) VALUES(?,?,?,?,?,'','','',?)",
      id,id===4?other:site,name,company,person[id],day);
  }
  for(const [deal,owner,title] of [[11,1,'M12 · PO SMP910'],[12,3,'M16 · PO SMP911'],[13,4,'Other brand · PO SMP910']]){
    await run(crm,"INSERT INTO crm_deals(id,site,customer_id,stage,title,source,stage_since,created,next_step,due,note,specs) VALUES(?,?,?,'won',?,'mail',?,?,'','','','{}')",
      deal,owner===4?other:site,owner,title,day,day);
  }
  await run(crm,"INSERT INTO crm_deal_contacts VALUES(?,11,2,'finance')",site);
  const letters=[
    ['a',1,'PO SMP910 · Purchase',1],['a',2,'Payment for PO SMP910',2],['a',3,'Shipment PO SMP910',1],
    ['b',4,'Inspection PO SMP910',1],['b',5,'PO SMP911 · New size',3],
    ['a',6,'Separate enquiry M23',1,'pending_quote'],['b',7,'Possible remittance only',1,'won'],
    ['c',8,'Other brand PO SMP910',4]
  ];
  for(const [box,id,subject,contact,stage] of letters){
    await run(mail,"INSERT INTO mail_headers VALUES(?,'inbox',?,?,?,?,?,?,1)",box,id,day+'T10:0'+id+':00Z',subject,
      person[contact],boxes[box],'<pipeline'+id+'@example.invalid>');
    if(stage)await run(mail,"INSERT INTO mail_facts VALUES(?,'inbox',?,?,?,?,'',1)",box,id,site,person[contact],
      JSON.stringify({stage,email:person[contact],summary:subject}));
  }
  const tab=group=>p.locator('#pipelineTabs [data-group="'+group+'"]');
  const cards=p.locator('#cards'),companies=cards.locator('.company-row'),orders=cards.locator('.order-row');
  const won=async(companies,orders)=>{
    await tab('won').waitFor();
    assert.equal((await tab('won').innerText()).replace(/\s+/g,''),'已成交'+companies+'家·'+orders+'单');
    await tab('won').click();
  };
  const expand=async()=>{
    const company=companies.first();
    if(!await company.evaluate(e=>e.open))await company.locator(':scope > summary').click();
    await company.locator('.order-row').first().waitFor();
    // Expand any per-order disclosure buttons before checking the individual conversations.
    const more=company.locator('details:not([open]) > summary:visible');
    for(let i=0;i<8&&await more.count();i++)await more.first().click();
  };
  const fit=async()=>assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'page overflow');
  const switchSite=async id=>{
    await p.selectOption('#site',id);await p.waitForSelector('#workspace:visible');
    assert.equal(new URL(p.url()).searchParams.get('site'),id);
    assert.equal(await p.inputValue('#account'),'');
  };
  for(const [width,height] of [[1440,900],[390,844],[320,650]]){
    await resize(width,height);await open('/pipeline?site='+site);
    await tab('active').waitFor();await fit();
    assert.match(await cards.innerText(),/Separate enquiry M23/);
    assert.doesNotMatch(await cards.innerText(),/SMP910|Possible remittance/);
    await won(1,2);await expand();await fit();
    assert.equal(await companies.count(),1);
    assert.equal(await orders.count(),2);
    const text=await cards.innerText();
    assert.match(text,/acme/i);assert.match(text,/SMP910/);assert.match(text,/SMP911/);
    assert.doesNotMatch(text,/Other brand|Different Brand|M23|Possible remittance/);
    const links=cards.locator('.thread-link');
    assert.equal(await links.count(),5);
    await png('pipeline-'+width);
    const opened=new Set();
    for(let i=0;i<5;i++){
      await links.nth(i).click();await p.waitForSelector('#detail[open]');
      opened.add(await p.innerText('#title'));
      assert.match(await p.innerText('#identity'),/Meadow/);
      assert.match(await p.getAttribute('#current a','href'),/site=meadow&view=deals&deal=1[12]$/);
      await p.click('#close');
    }
    assert.deepEqual(opened,new Set(letters.slice(0,5).map(r=>r[2])));
    await p.fill('#search','aCmE');await won(1,2);await expand();assert.equal(await orders.count(),2);
    await p.fill('#search','');await p.selectOption('#account',first);
    await won(1,1);await expand();assert.equal(await orders.count(),1);
    assert.equal(await links.count(),3);assert.doesNotMatch(await cards.innerText(),/SMP911|Inspection/);
    await p.selectOption('#account','');await tab('review').click();
    assert.match(await cards.textContent(),/Possible remittance/);
    assert.match(await cards.textContent(),/待核实成交/);
    await p.selectOption('#state','unconfirmed');
    assert.match(await cards.innerText(),/Possible remittance/);
    await p.selectOption('#state','pending_quote');
    assert.match(await cards.textContent(),/Separate enquiry M23/);
    assert.doesNotMatch(await cards.textContent(),/Possible remittance|SMP910|SMP911/);
    await switchSite(other);await won(1,1);await expand();
    assert.equal(await links.count(),1);assert.match(await cards.innerText(),/Other brand/);
    assert.doesNotMatch(await cards.innerText(),/SMP911|Possible remittance|Inspection|Shipment/);
    await switchSite(site);await won(1,2);
    console.log('PASS pipeline',width,'one company, two orders, five conversations, separate unconfirmed and pending threads, mailbox and brand scope');
  }
  await open('/pipeline?site='+site+'&state=won');await tab('won').waitFor();
  assert.equal(await tab('won').getAttribute('aria-pressed'),'true');
  await p.fill('#search','Morgan');assert.equal(await companies.count(),1);
  await expand();assert.equal(await orders.count(),1);
  assert.equal(await cards.locator('.thread-link').count(),4);
  await run(crm,"UPDATE crm_customers SET company='' WHERE id=3 AND site=?",site);
  await p.fill('#search','');await p.click('#reload');await won(1,2);
  assert.equal(await companies.count(),2);
  assert.match(await cards.innerText(),/公司待补充/);
  assert.deepEqual(errors,[]);
};
