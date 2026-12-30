'use strict';
// Synthetic companies, quotes and transactions. Never touches the deployed Worker.
module.exports=async({p,mf,origin,auth,assert,open,png,resize,settle,errors})=>{
  const crm=await mf.getD1Database('CRM'),run=(sql,...args)=>crm.prepare(sql).bind(...args).run();
  const iso=ms=>new Date(ms).toISOString().slice(0,10),today=iso(Date.now()+28800000),month=today.slice(0,7);
  const previous=iso(Date.parse(month+'-01')-86400000),future=iso(Date.parse(today)+86400000);
  const tc='orbit',ta='meadow',path=site=>'/api/operations?site='+site;
  const request=(url,data,revision=0)=>mf.dispatchFetch(origin+url,data?{method:'POST',headers:{...auth,Origin:origin,
    'Content-Type':'application/json','X-ExportCRM':'1','X-CRM-Revision':String(revision)},body:JSON.stringify(data)}:{headers:auth});
  const read=async(site,query='')=>{
    const res=await request(path(site)+query);
    assert.equal(res.status,200,site+query);
    return res.json();
  };
  const summary=site=>read(site,'&summary=1');
  for(const [site,id] of [[tc,11],[ta,21]]){
    for(const [i,name] of ['Buyer','Engineer'].entries())
      await run("INSERT INTO crm_customers(id,site,created,name,company,email,phone,country,note) VALUES(?,?,?,?,'Shared Ltd',?,'','DE','')",
        id+i,site,previous,name,name.toLowerCase()+'@factory.invalid');
    for(const [delta,stage,source,title] of [[0,'won','web','Actual sale'],[1,'won','mail','Repeat'],[2,'quoted','whatsapp','Open'],[3,'won','mail','Removed']]){
      const day=delta===1?previous:today;
      await run("INSERT INTO crm_deals VALUES(?,?,?,?,?,?,?,?,?,'','','{}')",id+delta,site,day,id+(delta===1?1:0),site+' '+title,stage,day,source,'');
    }
    await run("INSERT INTO crm_deal_contacts VALUES(?,?,?,'technical')",site,id,id+1);
    await run("INSERT INTO crm_deal_trash(site,deal_id,removed) VALUES(?,?,?)",site,id+3,today);
    await run("INSERT INTO crm_quotes(site,created,deal_id,number,revision,currency,valid_until,terms,note,status,items,total,net,tax_amount) VALUES(?,?,?,'DRAFT-1',1,'USD','2099-01-01','','','draft','[]','999','999','0')",site,today,id);
  }
  assert.equal((await request(path('beacon'))).status,400);
  assert.equal((await request(path(tc)+'&site='+ta)).status,400);
  const initial=await read(tc),other=await read(ta);
  assert.equal(initial.site,tc);assert.equal(initial.today,today);
  assert.deepEqual(initial.deals.map(d=>d.id).sort(),[11,12,13]);
  assert.ok(initial.deals.every(d=>!d.order&&!d.entries.length&&!d.quotes.length));
  let revision=initial.revision;
  const save=async(data,invalid=false,version=revision)=>{
    const res=await request(path(tc),{site:tc,...data},version),body=await res.json();
    if(invalid)return assert.ok([400,404,409].includes(res.status),'unexpected write '+JSON.stringify(data)+' '+res.status);
    assert.equal(res.status,200,JSON.stringify(body));
    assert.equal(body.revision,++revision);
    return body.id;
  };
  const totals=async(sales,orders,profit,pending,covered)=>{
    const s=await summary(tc);
    assert.deepEqual([s.site,s.month,s.sales,s.orders,s.profit,s.pending,s.covered],[tc,month,sales,orders,profit,pending,covered]);
  };
  const order={action:'order',deal_id:11,number:'SO-1',date:today,currency:'USD',amount:'100.00',rate:'7.200000',channel:'web',complete:false,note:''};
  await totals('0.00',0,null,2,0);
  for(const patch of [{deal_id:21},{site:ta},{deal_id:13},{deal_id:14},{date:future},{date:'2026-02-30'},{amount:'-5'},{rate:'0'},{currency:'CNY'}])
    await save({...order,...patch},true);
  assert.deepEqual(await read(tc),initial);
  await save(order);
  await save(order,true,initial.revision);
  await save({...order,deal_id:12,number:'so-1'},true);
  await save({...order,deal_id:12,number:'SO-2',date:previous,amount:'50.00',currency:'EUR',rate:'8.000000',channel:'mail'});
  await totals('720.00',1,null,0,0);
  const receipt={action:'entry',deal_id:11,kind:'receipt',amount:'40.00',currency:'USD',rate:'7.200000',id:null,date:today,note:''};
  for(const patch of [{currency:'EUR'},{rate:'7.000000'},{date:previous},{amount:'101.00'},{deal_id:21}])
    await save({...receipt,...patch},true);
  const first=await save(receipt);
  await save({...order,rate:'7.000000'},true);
  await save({...order,amount:'39.99'},true);
  await save({...receipt,amount:'60.01'},true);
  const second=await save({...receipt,amount:'60.00'});
  await save({action:'trash',deal_id:11,id:first});
  await save({...receipt,id:second,amount:'100.00'});
  await save({action:'restore',deal_id:11,id:first},true);
  await save({...receipt,id:second,amount:'60.00'});
  await save({action:'restore',deal_id:11,id:first});
  const cost={...receipt,kind:'purchase',currency:'CNY',amount:'400.00',rate:'1.000000',complete:false};
  await save(cost);await totals('720.00',1,null,0,0);
  await save({...cost,kind:'freight',amount:'20.00',currency:'EUR',rate:'8.000000'});
  const expense=await save({...receipt,kind:'other',amount:'10.00',rate:'7.000000',complete:true});
  await totals('720.00',1,'90.00',0,1);
  const remove={action:'trash',deal_id:11,id:expense};
  await save({...remove,deal_id:12},true);
  await save(remove);await totals('720.00',1,null,0,0);
  await save({...remove,action:'restore'});
  assert.equal((await read(tc)).deals.find(d=>d.id===11).entries.filter(e=>!e.removed).length,5);
  await save({...order,complete:true});
  await totals('720.00',1,'90.00',0,1);
  assert.deepEqual(await read(ta),other);
  const bin=async action=>{
    const res=await request('/api/crm/deal-trash',{site:tc,id:11,action},revision);
    assert.equal(res.status,200);assert.equal((await res.json()).revision,++revision);
  };
  await bin('trash');await totals('0.00',0,null,0,0);
  await bin('restore');await totals('720.00',1,'90.00',0,1);
  console.log('PASS operations: actual sales vs draft, CNY/USD/EUR, partial receipts, expenses, coverage, restore, tenant and stale guards');

  const fit=async()=>assert.ok(await p.evaluate(()=>[document.documentElement,...document.querySelectorAll('dialog[open]')]
    .every(n=>n.scrollWidth<=n.clientWidth+1)),'horizontal overflow');
  const page=(site,view)=>'/operations?site='+site+'&view='+view;
  const view=async section=>{await p.locator('#opTabs [data-view="'+section+'"]').click();await settle();await fit();};
  const metrics=()=>p.innerText('#opMetrics');
  await resize(1440,900);await open(page(tc,'overview'));
  await p.locator('#opMetrics').getByText(/720/).first().waitFor();
  assert.match(await metrics(),/90/);await fit();await png('operations-overview-1440');
  for(const [option,start] of [['quarter',today.slice(0,5)+String(Math.floor((Number(today.slice(5,7))-1)/3)*3+1).padStart(2,'0')+'-01'],['year',today.slice(0,4)+'-01-01']]){
    await p.selectOption('#period',option);await settle();
    assert.match((await metrics()).replaceAll(',',''),previous<start?/720/:/1120/);
  }
  await p.selectOption('#period','last');await settle();assert.match(await metrics(),/400/);
  await p.selectOption('#period','custom');
  await p.fill('#from',previous);await p.fill('#to',today);await p.click('#applyRange');await settle();
  assert.match((await metrics()).replaceAll(',',''),/1120/);
  await view('customers');assert.match(await p.innerText('#opReport'),/Shared Ltd/);

  const entries=async()=>p.locator('#opMetrics strong').allTextContents();
  assert.deepEqual(await entries(),['1 家','1 家','0 家','100.0%','¥1,120.00']);
  await view('sales');
  assert.deepEqual(await entries(),['3 条','0 条','2 条','66.7%','¥1,120.00']);
  await view('finance');
  assert.deepEqual(await entries(),['¥720.00','¥630.00','¥90.00','¥400.00','¥90.00']);
  await view('orders');
  
  await p.click('[data-details="11"]');await settle();await fit();await png('operations-order-1440');
  const dialog=p.locator('#opForm'),field=name=>dialog.locator('[name="'+name+'"]');
  const submit=async()=>{await fit();await dialog.locator('#opSave').click();await dialog.waitFor({state:'hidden'});await settle();};
  await resize(390,844);await open(page(ta,'orders'));
  await p.click('[data-order="21"]');await settle();await fit();await png('operations-editor-390');
  await field('number').fill('SO-1');await field('currency').selectOption('EUR');await field('date').fill(today);
  await field('amount').fill('55.00');await field('rate').fill('8.000000');await field('channel').selectOption('mail');
  await field('confirmed').check();await submit();
  assert.equal((await summary(ta)).sales,'440.00');
  await open(page(ta,'orders')+'&deal=21');
  await p.locator('[data-add="receipt"]').first().click();
  await field('amount').fill('25.00');await submit();
  await p.locator('[data-add="purchase"]').first().click();
  await field('amount').fill('300.00');await field('complete').check();await submit();
  assert.equal((await summary(ta)).profit,'140.00');

  const touched=(await read(ta)).deals.find(e=>e.id===21).entries.find(e=>e.kind==='purchase');
  await p.click('[data-trash="'+touched.id+'"]');await submit();
  assert.equal((await summary(ta)).profit,null);
  await p.click('[data-restore="'+touched.id+'"]');await submit();
  assert.equal((await summary(ta)).profit,null);
  await p.click('[data-edit="'+touched.id+'"]');
  await field('complete').check();await submit();assert.equal((await summary(ta)).profit,'140.00');
  console.log('PASS extra computed conversion, repurchase, end receivables and UI deletion/recovery/confirmation');
  await open(page(ta,'overview'));await settle();await fit();await png('operations-overview-390');
  await resize(320,720);await fit();
  for(const section of ['sales','customers','finance','orders'])await view(section);
  await totals('720.00',1,'90.00',0,1);
  assert.deepEqual(errors,[]);
  console.log('PASS operations: date comparisons and dashboards, desktop and mobile order/receipt/cost workflow, no external requests');
};
