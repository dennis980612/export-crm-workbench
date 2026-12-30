'use strict';
module.exports=async({p,mf,png,open,settle,resize,errors,assert,origin})=>{
  const crm=await mf.getD1Database('CRM'),sql=(s,...v)=>crm.prepare(s).bind(...v).run();
  for(const [site,id,email] of [['orbit',1,'tc'],['meadow',2,'al'],['meadow',3,'second']]){
    await sql("INSERT INTO crm_customers(id,site,created,name,company,email,phone,country,note) VALUES(?,?,'2026-12-29','Chris Li',?,?,?,'Test','CONFIDENTIAL')",id,site,'Example '+email,email+'@example.invalid','1234000'+id);
    await sql("INSERT INTO crm_deals (id,site,created,customer_id,title,stage,stage_since,source,next_step,due,note,specs) VALUES(?,?,'2026-12-29',?,?,'review','2026-12-29','manual','','','CONFIDENTIAL','{}')",id,site,id,'Frame '+email);
    await sql("INSERT INTO crm_quotes(id,site,created,deal_id,number,revision,currency,valid_until,terms,note,status,items,total,net,tax_amount) VALUES(?,?,'2026-12-29',?, ?,1,'USD','2030-12-29','','CONFIDENTIAL','draft',?,'10.00','10.00','0.00')",id,site,id,'AL-Q-'+id,JSON.stringify([{name:'Frame',qty:'1',unit_price:'10',tax:'0',discount:'0',total:'10.00'}]));
  }
  await sql("INSERT INTO crm_deal_contacts VALUES ('meadow',2,3,'technical')");
  await sql("INSERT INTO crm_deal_mail_refs VALUES ('meadow',2,'al@example.invalid','mock','PO-070')");
  const wait=()=>p.waitForLoadState('networkidle',{timeout:5000});
  const drawer=async()=>{if(p.viewportSize().width<=1120&&(await p.getAttribute('#tdMenu','aria-expanded'))!=='true')await p.click('#tdMenu')};
  const entry=async term=>{
    await p.fill('#tdAllSearch',term);
    await p.waitForFunction(()=>/匹配|最多/.test(document.getElementById('tdAllHelp').innerText));
    return p.locator('#tdAllLinks a:visible')
  };
  await open('/?site=meadow');await wait();
  const list='#tdLinks > a,#tdLinks summary';
  assert.deepEqual(await p.locator(list).allTextContents(),['工作台','经营汇总','客户管理','邮箱','客户开发','网站管理','系统设置']);
  assert.equal(await p.locator('#tdLinks a:visible').count(),1);
  assert.equal(await p.getAttribute('#tdAssistant','href'),'/assistant?site=meadow');
  assert.equal(await p.getAttribute('#tdLinks [data-td="订单管理"]','href'),'/operations?site=meadow&view=orders');
  await png('home');
  await p.click('#tdLinks summary:has-text("客户管理")');
  await p.click('#tdLinks summary:has-text("邮箱")');
  assert.equal(await p.locator('#tdLinks details[open]').count(),1);
  await p.click('#tdCollapse');await p.click('#tdLinks summary[aria-label="客户管理"]');
  await p.waitForSelector('#tdLinks [data-td="客户档案"]');
  await p.click('#tdLinks [data-td="客户档案"]');await wait();
  assert.equal(new URL(p.url()).searchParams.get('view'),'customers');
  await png('customer');
  const reqs=[];
  p.on('request',r=>{if(r.url().includes('/api/crm/search'))reqs.push([r.method(),r.url()])});
  await p.keyboard.press('Control+k');await p.fill('#tdAllSearch','PI');await settle();assert.equal(reqs.length,0);
  await p.click('#tdRecords');
  let found=await entry('chris');
  assert.equal(await found.count(),6);
  assert.ok(!(await p.textContent('#tdAllLinks')).includes('tc@example.invalid'));
  await png('results');
  await p.press('#tdAllSearch','Enter');assert.ok(await p.isVisible('#tdAll'));
  await p.press('#tdAllLinks a:focus','ArrowDown');
  assert.equal(await p.getAttribute('#tdAllLinks a:focus','href'),'/crm?site=meadow&view=customers&customer=2');
  await p.click('#tdAllSearch');found=await entry('PO-070');
  assert.equal(await found.count(),1);assert.match(await found.first().getAttribute('href'),/deal=2$/);
  found=await entry('second@example.invalid');
  assert.ok((await found.evaluateAll(as=>as.map(a=>a.href))).some(h=>h.endsWith('&deal=2')));
  found=await entry('AL-Q-2');assert.equal(await found.count(),1);
  assert.ok(reqs.every(([m,url])=>m==='POST'&&url.endsWith('?site=meadow')));
  await p.press('#tdAllSearch','Enter');await wait();
  assert.equal(new URL(p.url()).searchParams.get('quote'),'2');
  for(const [w,h] of [[390,844],[320,568],[740,360],[1160,720]]){
    await resize(w,h);await drawer();await png('rail'+w);
    const websites=p.locator('#tdLinks summary[aria-label="网站管理"]');
    if(!await websites.evaluate(node=>node.parentElement.open))await websites.click();
    await p.waitForSelector('#tdLinks [data-td="文章管理"]');
    if(w<1121)await p.press('#tdDismiss','Escape');
    await p.click('#tdAllOpen');await p.click('#tdRecords');
    await entry('Chris');await png('find'+w);
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1&&document.getElementById('tdAll').scrollWidth<=document.getElementById('tdAll').clientWidth+1));
    await p.selectOption('#tdAllSite','orbit');
    assert.equal(await p.inputValue('#tdAllSearch'),'');
    assert.equal(await p.locator('#tdAllLinks a:visible').count(),0);
    await entry('chris');
    assert.ok((await p.textContent('#tdAllLinks')).includes('tc@example.invalid'));
    assert.ok(!(await p.textContent('#tdAllLinks')).includes('al@example.invalid'));
    await p.selectOption('#tdAllSite','beacon');assert.ok(await p.isHidden('#tdRecords'));
    assert.equal(await p.locator('#tdAllLinks a:visible').count(),17);
    assert.equal(await p.locator('#tdAllLinks a:visible').filter({hasText:'Bing 设置'}).count(),1);
    await p.press('#tdAllSearch','Escape');
  }
  await open('/?site=beacon');await wait();
  assert.ok(await p.isHidden('#tdAssistant'));
  assert.equal(await p.locator(list).count(),3);
  const statuses=await p.evaluate(async()=>{
    const request=async(where,method='POST',headers={})=>fetch('/api/crm/search?site='+where,{method,headers:{'X-ExportCRM':'1','Content-Type':'application/json',...headers},body:method==='POST'?JSON.stringify({query:'Chris'}):undefined});
    const payload=await (await request('meadow')).text();
    return [payload.includes('CONFIDENTIAL'),(await request('beacon')).status,(await request('meadow&site=orbit')).status,(await request('meadow','GET')).status,(await request('meadow','POST',{'X-ExportCRM':'0'})).status];
  });
  assert.deepEqual(statuses,[false,400,400,404,403]);assert.equal(errors.length,4);errors.length=0;
  console.log('PASS seven primary destinations, slim layout, compact rail, record search, tenant guards, exact CRM links, keyboard, mobile, Solo scope');
};
