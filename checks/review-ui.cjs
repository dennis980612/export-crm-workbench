'use strict';
// Only the evidence service is mocked. The order and receipt go through the built Worker and temporary D1.
module.exports=async({p,mf,origin,auth,assert,open,png,resize,settle,errors})=>{
  const db=await mf.getD1Database('CRM'),site='orbit',other='meadow';
  const now=Date.now()+28800000,iso=n=>new Date(now-n*86400000).toISOString().slice(0,10);
  const today=iso(0),issue=iso(4),day=iso(3),paid=iso(1);
  const run=(sql,...args)=>db.prepare(sql).bind(...args).run();
  const endpoint='/api/operations?site=';
  const read=async brand=>(await mf.dispatchFetch(origin+endpoint+brand,{headers:auth})).json();
  const reject=async(body,revision)=>{
    const r=await mf.dispatchFetch(origin+endpoint+site,{method:'POST',headers:{...auth,Origin:origin,
      'X-ExportCRM':'1','X-CRM-Revision':String(revision),'Content-Type':'application/json'},body:JSON.stringify(body)});
    assert.ok([400,409].includes(r.status),'invalid or repeated import returned '+r.status);
  };
  for(const [brand,id] of [[site,11],[other,21]]){
    await run("INSERT INTO crm_customers(id,site,created,name,company,email,phone,country,note) VALUES(?,?,?,'Buyer','Sample Ltd','buyer@sample.invalid','','','')",id,brand,issue);
    for(const nr of [id,id+1])await run("INSERT INTO crm_deals VALUES(?,?,?,?,?,'won',?,'mail','','','','{}')",nr,brand,issue,id,nr===id?'M12 assembly':'M16 plugs',today);
  }
  const before=await read(site),untouched=await read(other),writes=[];
  p.on('request',r=>{
    if(r.method()==='POST'&&new URL(r.url()).pathname==='/api/operations')writes.push(r.postDataJSON());
  });
  let mode='normal';
  await p.route('**/api/operations/evidence*',async route=>{
    const u=new URL(route.request().url()),id=Number(u.searchParams.get('deal'));
    const source={name:'Invoice <mark>order</mark>.pdf',kind:'pi',currency:'USD',amount:'123.45',date:issue,
      mailDate:today,folder:'sent',source:'file',id:'pi',signal:'',reason:'Invoice total',conflict:false};
    const payment={...source,name:'Transfer.pdf',folder:'inbox',source:'ocr',id:'payment',kind:'payment',signal:'payment',amount:'50.00',date:day};
    const suggestions=[source,payment,{...payment,id:'duplicate',source:'body',name:'Transfer notice'}];
    if(id===11)suggestions.push({...source,kind:'po',id:'wrong',name:'Other order',amount:'999.00',conflict:true},
      {...payment,id:'mismatch',currency:'EUR'},{...payment,id:'wrong-slip',conflict:true});
    await route.fulfill({json:{site:mode==='wrong'?other:u.searchParams.get('site'),deal_id:id,number:'AB-'+id,
      total:3,done:mode==='partial'?1:3,queued:0,warnings:[],revision:(await read(site)).revision,suggestions}});
  });
  const url='/operations?site='+site+'&view=orders';
  const dialog=p.locator('#opForm'),review=p.locator('#opReview'),next=p.locator('#opReviewNext');
  const field=name=>dialog.locator('[name="'+name+'"]');
  const show=async id=>{
    await p.click('[data-review="'+id+'"]');await review.waitFor();
    await p.waitForSelector(mode==='partial'?'#opReviewItems input[name=evidence]':'#opRescan:enabled');await settle();
  };
  const submit=async()=>{await p.click('#opSave');await dialog.waitFor({state:'hidden'});await settle();};
  const fit=async()=>assert.ok(await p.evaluate(()=>[document.documentElement,...document.querySelectorAll('dialog[open]')]
    .every(n=>n.scrollWidth<=n.clientWidth+1)),'review dialog overflow');
  await open(url);mode='wrong';await show(11);
  assert.ok(await next.isDisabled());assert.equal(await review.locator('input[name=evidence]').count(),0);
  await p.click('#opReviewClose');mode='partial';await show(11);
  assert.ok(await next.isDisabled());await p.click('#opReviewClose');mode='normal';
  await show(11);await fit();await png('review-orders-1440');
  assert.ok(await next.isDisabled());
  assert.equal(await review.locator('mark,input[value=wrong],input[value=payment]').count(),0);
  await p.click('#opReviewManual');await dialog.waitFor();
  assert.equal(await field('amount').inputValue(),'');await p.click('#opCancel');
  await show(11);await review.locator('input[value=pi]').check();await next.click();
  assert.equal(await field('amount').inputValue(),'123.45');assert.equal(await field('currency').inputValue(),'USD');
  assert.equal(await field('number').inputValue(),'AB-11');assert.equal(await field('date').inputValue(),issue);
  assert.ok(!await field('includeReceipt').isChecked());assert.ok(!await field('confirmed').isChecked());
  await field('rate').fill('7.2');await field('date').fill(day);await p.click('#opSave');
  assert.ok(await dialog.isVisible());await field('confirmed').check();await field('includeReceipt').check();
  assert.equal(await field('receiptSource').locator('option[value=mismatch],option[value=wrong-slip]').count(),0);
  await field('receiptSource').selectOption('payment');
  assert.equal(await field('receiptAmount').inputValue(),'50.00');assert.equal(await field('receiptDate').inputValue(),'');
  await field('receiptDate').fill(paid);await p.click('#opSave');assert.ok(await dialog.isVisible());
  assert.equal(writes.length,0);assert.deepEqual(await read(site),before);
  const invalid={action:'order',deal_id:11,site,evidenceRevision:before.revision,number:'AB-11',currency:'USD',rate:'7.2',
    date:day,channel:'mail',complete:false,note:'',amount:'123.45',receipt:{amount:'50.00',date:paid,confirmed:false}};
  await reject(invalid,before.revision);
  await reject({...invalid,receipt:{...invalid.receipt,amount:'200.00',confirmed:true}},before.revision);
  assert.deepEqual(await read(site),before,'invalid deposit must leave the entire order unsaved');
  await field('receiptConfirmed').check();await fit();await submit();
  const saved=await read(site),first=saved.deals.find(d=>d.id===11);
  assert.equal(writes.length,1);assert.equal(saved.revision,before.revision+1);
  assert.equal(first.order.amount,'123.45');assert.equal(first.order.date,day);assert.equal(first.order.complete,false);
  assert.deepEqual(first.entries.map(r=>[r.kind,r.amount,r.date]),[['receipt','50.00',paid]]);
  await reject(writes[0],before.revision);
  await reject({...writes[0],evidenceRevision:saved.revision},saved.revision);
  assert.deepEqual(await read(site),saved);
  await resize(390,844);await open(url);await show(12);await fit();await png('review-orders-390');
  await next.click();await field('rate').fill('7.1');await field('confirmed').check();
  await fit();await png('review-confirm-390');await submit();
  const second=(await read(site)).deals.find(d=>d.id===12);
  assert.equal(second.order.amount,'123.45');assert.deepEqual(second.entries,[]);
  assert.deepEqual(await read(other),untouched);assert.deepEqual(errors,[]);
  console.log('PASS isolated email review: partial and cross-brand rejection, conflict, cancel, separate receipt confirmation, atomic save, replay, no-cost and no-receipt import');
};
