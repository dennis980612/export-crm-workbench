'use strict';
module.exports=async({mf,p,open,resize,png,settle,assert,errors,origin})=>{
  const crm=await mf.getD1Database('CRM'),date=new Date(Date.now()+28800000).toISOString().slice(0,10);
  const run=(sql,...args)=>crm.prepare(sql).bind(...args).run();
  for(const [site,id] of [['orbit',1],['meadow',2]]){
    await run("INSERT INTO crm_customers(id,site,name,company,email,phone,country,note,created) VALUES(?,?,'Alex','Factory','buyer@sample.invalid','','','',?)",id,site,date);
    await run("INSERT INTO crm_deals VALUES(?,?,?,?,'Order','won',?,'mail','','','','{}')",id,site,date,id,date);
  }
  await run("INSERT INTO crm_orders VALUES('meadow',2,'A1',?,'1000.00','USD','7.25','mail',1,'')",date);
  await run("INSERT INTO crm_entries(site,deal_id,kind,date,amount,currency,rate,note) VALUES('meadow',2,'purchase',?,'3512','CNY','1','')",date);
  const fit=async()=>assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  const sales=p.locator('.monthly-sales');
  await open('/');
  await sales.nth(1).waitFor();
  assert.deepEqual(await p.locator('.sales-group.orbit .monthly-sales b').allTextContents(),['¥0.00','0','—','1']);
  assert.deepEqual(await p.locator('.sales-group.meadow .monthly-sales b').allTextContents(),['¥7,250.00','1','¥3,738.00','0']);
  assert.equal(await p.getAttribute('.sales-group.orbit .monthly-sales a:last-child','href'),'/operations?site=orbit&view=orders&filter=pending');
  await fit();await png('ops-home');
  for(const w of [390,320,1440]){await resize(w,850);await fit();if(w===390)await png('ops-mobile');}
  await p.click('.sales-group.meadow .monthly-sales a:first-child');
  await p.waitForSelector('#opTabs [data-view="overview"][aria-pressed=true]');
  assert.equal(await p.inputValue('#tdScope'),'meadow');
  await p.click('#opTabs [data-view="finance"]');
  await p.waitForSelector('#tdLinks [data-td="收支与利润"][aria-current="page"]');
  await p.selectOption('#tdScope','orbit');
  await p.waitForURL('**/operations?site=orbit&view=finance');
  await open('/crm?site=meadow&view=deals&deal=2');
  await p.click('#summary a[href="/operations?site=meadow&view=orders&deal=2"]');
  await p.waitForSelector('#opTabs [data-view="orders"][aria-pressed=true]');
  await p.selectOption('#tdScope','orbit');
  await p.waitForURL('**/operations?site=orbit&view=orders');
  await p.selectOption('#tdScope','beacon');
  await p.waitForURL('**/?site=beacon');await settle();
  assert.equal(await sales.count(),0);
  assert.equal(await p.locator('#tdLinks a[href^="/operations"]').count(),0);
  // Delay search and one brand's monthly figures. Neither should block the other brand.
  await p.addInitScript(()=>{
    if(location.hash!=='#race')return;
    const original=window.fetch;
    window.searchGate=Promise.withResolvers();
    window.summaryGate=Promise.withResolvers();
    window.fetch=async(...args)=>{
      const response=await original(...args);
      if(args[0]==='/api/state')await searchGate.promise;
      if(args[0]==='/api/operations?site=orbit&summary=1')await summaryGate.promise;
      return response;
    };
  });
  await p.goto(origin+'/?site=orbit#race');
  await p.waitForSelector('.sales-group.orbit .work-primary',{state:'attached'});
  await p.evaluate(()=>searchGate.resolve());
  await p.selectOption('#panelSite','meadow');
  await p.waitForSelector('.sales-group.meadow .monthly-sales');
  await p.evaluate(()=>summaryGate.resolve());
  await settle();
  assert.equal(await p.locator('.sales-group.orbit').count(),0);
  assert.equal(await sales.count(),1);
  assert.equal(await sales.locator('b').first().innerText(),'¥7,250.00');
  await p.route('**/api/operations?*',r=>r.fulfill({status:503,body:'{}'}));
  await open('/?site=orbit');
  await p.waitForSelector('.sales-group.orbit .work-primary');
  assert.equal(await sales.count(),0);
  assert.deepEqual(errors,[]);
  console.log('PASS operations summary, isolated brand totals, order deep link, tab and scope switching, mobile layout, summary failure isolation');
};
