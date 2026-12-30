'use strict';
// Real bundled CRM and Operations endpoints, isolated Miniflare D1 and an offline browser.
module.exports=async({p,mf,auth,origin,assert,open,resize,settle,png,errors})=>{
  const db=await mf.getD1Database('CRM');
  const run=(q,...args)=>db.prepare(q).bind(...args).run();
  const now='2026-11-20';
  const get=async path=>{
    const res=await mf.dispatchFetch(origin+'/api/'+path,{headers:auth});
    assert.equal(res.status,200);return res.json();
  };
  const accounts=[['orbit',10,1440],['meadow',30,390]];
  for(const [site,id] of accounts){
    for(const [k,name,company] of [[0,'Alex','Northstar Ltd'],[1,'Jamie',' NORTHSTAR   Ltd '],[2,'Casey','Other Ltd'],[3,'Mia',''],[4,'Max','']])
      await run("INSERT INTO crm_customers(id,site,created,name,company,email,phone,country,note) VALUES(?,?,?,?,?,?,'','','')",id+k,site,now,name,company,name+'@sample.invalid');
    for(const [k,person,title,status] of [[0,0,'M12 adapters','won'],[1,1,'M16 connectors','won'],[2,0,'Removed','won'],[3,0,'Reopened','review'],[4,2,'Other project','won'],[5,3,'Mia project','won'],[6,4,'Max project','won'],[7,2,'Needs entry','won']]){
      await run("INSERT INTO crm_deals VALUES(?,?,?,?,?,?,?,'mail','','','','{}')",id+k,site,now,id+person,title,status,now);
      await run("INSERT INTO crm_deal_contacts VALUES(?,?,?,'procurement')",site,id+k,id+person);
      if(k===7)continue;
      await run("INSERT INTO crm_orders VALUES(?,?,?,?,?,?,?,'mail',?,'private order note')",site,id+k,'SO-2026-'+k,now,k===0?'100.00':k===1?'50.00':'999.00',k===0?'USD':k===1?'EUR':'CNY',k===0?'7.2':k===1?'8':'1',k===0?1:0);
    }
    await run("INSERT INTO crm_deal_contacts VALUES(?,?,?,'technical')",site,id,id+1);
    await run("INSERT INTO crm_deal_contacts VALUES(?,?,?,'other')",site,id+4,id);
    await run("INSERT INTO crm_deal_trash(site,deal_id,removed) VALUES(?,?,?)",site,id+2,now);
    for(const [k,kind,amount,currency,rate,removed] of [[0,'receipt','40','USD','7.2',''],[0,'purchase','500','CNY','1',''],[0,'other','900','CNY','1',now],[1,'freight','25','CNY','1',''],[2,'purchase','400','CNY','1',''],[3,'receipt','12','CNY','1','']])
      await run("INSERT INTO crm_entries(site,deal_id,kind,date,amount,currency,rate,note,removed) VALUES(?,?,?,?,?,?,?,'private receipt note',?)",site,id+k,kind,now,amount,currency,rate,removed);
  }
  const panel=p.locator('#crmOrders'),money=async key=>(await panel.locator('[data-metric="'+key+'"]').innerText()).replace(/[,¥￥\s]/g,'');
  const check=async values=>{
    for(const [key,value] of Object.entries(values))assert.equal(await money(key),value,key);
    await fit();
  };
  const fit=async()=>assert.ok(await p.evaluate(()=>[document.documentElement,...document.querySelectorAll('#crmOrders,dialog[open]')].every(e=>e.scrollWidth<=e.clientWidth+1)),'no horizontal overflow');
  const dialog=p.locator('#opForm');
  const save=async value=>{
    await dialog.locator('[name=amount]').fill(value);await fit();
    await dialog.locator('#opSave').click();await dialog.waitFor({state:'hidden'});await settle();
  };
  for(const [site,id,width] of accounts){
    const base='/crm?site='+site+'&view=',other=site==='orbit'?'meadow':'orbit';
    const original=await get('crm?site='+other),rows=(await get('crm?site='+site)).orders;
    assert.equal(rows.length,5);
    assert.ok(rows.every(o=>o.site===site&&!o.note&&o.entries.every(e=>e.deal_id===o.deal_id&&e.site===site&&!e.note)));
    assert.equal(rows.find(o=>o.deal_id===id).entries.length,2);
    await resize(width,950);await open(base+'customers&customer='+id);
    const totals={sales:'1120.00',paid:'288.00',due:'832.00',cost:'525.00',profit:'220.00',margin:'30.6%'};
    await check(totals);
    assert.equal(await panel.locator('[data-order-id]').count(),2);
    assert.doesNotMatch(await panel.innerText(),/Other project|Removed|Reopened|999|private/);
    await p.locator('.company-switch button').filter({hasText:'Jamie'}).click();await settle();
    await check(totals);
    await panel.scrollIntoViewIfNeeded();await png('crm-company-orders-'+width);
    await panel.locator('[data-order-id="'+id+'"] .co-project').click();await settle();
    assert.equal(await panel.getAttribute('data-order-id'),String(id));
    assert.doesNotMatch(await panel.innerText(),/SO-2026-1/);
    await check({sales:'720.00',paid:'288.00',due:'432.00',cost:'500.00',profit:'220.00'});
    await panel.locator('summary').click();await settle();await png('crm-inquiry-order-'+width);
    await panel.locator('[data-receipt="'+id+'"]').click();
    assert.equal(await dialog.locator('[name=currency]').inputValue(),'USD');
    await dialog.locator('[name=amount]').fill('65');await dialog.locator('#opSave').click();
    await dialog.locator('#opError:not(:empty)').waitFor();
    await save('60.00');await check({paid:'720.00',due:'0.00'});
    assert.ok(await panel.locator('[data-receipt]').isDisabled());
    await open(base+'customers&customer='+id);
    await panel.locator('[data-cost="'+(id+1)+'"]').click();
    await dialog.locator('[name=complete]').check();await save('75.00');
    await check({sales:'1120.00',paid:'720.00',due:'400.00',cost:'600.00',profit:'520.00',margin:'46.4%'});
    const finance=await get('operations?site='+site);
    assert.equal(finance.deals.find(d=>d.id===id+1).entries.filter(e=>!e.removed).length,2);
    assert.deepEqual(await get('crm?site='+other),original);
    await open(base+'deals&deal='+(id+7));assert.match(await panel.innerText(),/待补录/);
    assert.equal(await panel.locator('[data-receipt]').count(),0);
    await open(base+'deals&deal='+(id+3));assert.equal(await panel.count(),0);
    await open(base+'customers&customer='+(id+3));
    await check({sales:'999.00',profit:'—'});
    assert.equal(await panel.locator('[data-order-id]').count(),1);
    await resize(320,750);await fit();
    console.log('PASS',site,width,'company grouping, single inquiry, multiple currencies, partial costs, collection, no duplicates, unnamed buyers, recycling, scope');
  }
  assert.deepEqual(errors,[]);
};
