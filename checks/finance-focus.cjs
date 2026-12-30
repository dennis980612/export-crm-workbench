'use strict';
// Offline fixtures. Exercise the same form, CRM view and financial ledger with fractional exchange rates.
module.exports=async({p,open,resize,mf,assert,errors,settle})=>{
  const db=await mf.getD1Database('CRM'),run=(s,...args)=>db.prepare(s).bind(...args).run();
  const site='orbit',day=new Date(Date.now()+28800000).toISOString().slice(0,10),title='M12 屏蔽线缆组件 · 100 套';
  await run("INSERT INTO crm_customers(id,site,created,name,company,email,phone,country,note) VALUES(1,?,?,'John Smith','示例工业','buyer@example.invalid','','GB','')",site,day);
  await run("INSERT INTO crm_deals VALUES(11,?,?,1,?,'won',?,'mail','','','','{}')",site,day,title,day);
  await run("INSERT INTO crm_orders VALUES(?,11,'PI-0789',?,'12675.02','USD','7.25','mail',0,'')",site,day);
  const receipt=value=>run("INSERT INTO crm_entries(site,deal_id,kind,date,amount,currency,rate,note,removed) VALUES(?,11,'receipt',?,?,'USD','7.25','','')",site,day,value);
  await receipt('5000.01');
  const items=JSON.stringify([{name:title,qty:'1200',unit_price:'17.88',tax:'0',discount:'0',total:'21456.00'}]);
  await run("INSERT INTO crm_quotes(id,site,created,deal_id,number,revision,currency,valid_until,terms,note,status,items,total,net,tax_amount) VALUES(21,?,?,11,'QA-202612-0001',1,'USD','2030-12-20','','','sent',?,'21456.00','21456.00','0.00')",site,day,items);
  const deal='/crm?site=orbit&view=deals&deal=11',quote='/crm?site=orbit&view=quotes&quote=21';
  const order='/operations?site=orbit&view=orders&deal=11';
  await p.emulateMedia({reducedMotion:'reduce'});
  for(const [width,height,url,button,goal] of [[1280,720,deal,'#editDeal','pins'],[375,667,quote,'#revise','name'],[390,844,quote,'#revise','remove'],[640,320,quote,'#revise','status']]){
    await resize(width,height);await open(url);await p.click(button);await settle();
    let focused='';
    for(let i=0;i<25&&focused!==goal;i++){
      await p.keyboard.press('Tab');
      const hit=await p.evaluate(()=>{
        const a=document.activeElement,r=a.getBoundingClientRect(),target=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
        return {name:a.name||a.id||a.className,visible:a.contains(target)||target?.contains(a)};
      });
      focused=hit.name;
      assert.ok(hit.visible,width+' obscured focus '+focused);
    }
    assert.equal(focused,goal);
    await p.click('#cancel');
  }
  await resize(375,667);await open(quote);await p.click('#revise');
  await p.click('#editor .remove');await settle();
  assert.ok(await p.locator('#problem').evaluate(n=>{
    const r=n.getBoundingClientRect();
    return n.textContent.includes('至少保留')&&n.contains(document.elementFromPoint(r.x+4,r.y+r.height/2));
  }),'a quote validation message must remain visible above the action bar');
  await p.click('#cancel');await p.click('#revise');await settle();
  assert.ok(await p.locator('#formTitle').evaluate(n=>n.getBoundingClientRect().top>=document.querySelector('#editor').getBoundingClientRect().top));
  await p.click('#cancel');
  await resize(320,568);await open(order);await p.click('[data-order]');
  await p.selectOption('#opForm select[name=quote]','21');
  const choice=p.locator('#opForm select[name=quote]'),description=p.locator('#opForm .op-quote-reference');
  assert.ok(await choice.evaluate(el=>{
    const ctx=document.createElement('canvas').getContext('2d'),s=getComputedStyle(el);
    ctx.font=s.fontWeight+' '+s.fontSize+' '+s.fontFamily;
    return ctx.measureText(el.selectedOptions[0].textContent).width<=el.clientWidth-parseFloat(s.paddingLeft)-parseFloat(s.paddingRight)-18;
  }));
  assert.match(await description.innerText(),/QA-202612-0001.*V1.*已发送.*USD 21456\.00/);
  assert.ok(await description.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
  await p.fill('#opForm [name=amount]','12600');assert.ok(await description.isHidden());
  const reconciliation=async(paid,due)=>{
    for(const path of [deal,'/crm?site=orbit&view=customers&customer=1']){
      await open(path);
      assert.equal(await p.innerText('[data-metric=paid]'),paid);
      assert.equal(await p.innerText('[data-metric=due]'),due);
      assert.match(await p.innerText('#crmOrders'),/尾差/);
    }
    await open('/operations?site=orbit&view=finance');
    const cards=await p.innerText('#opMetrics');
    assert.ok(cards.includes(paid)&&cards.includes(due));
  };
  await reconciliation('¥36,250.07','¥55,643.82');
  await receipt('5000.01');await receipt('2675.00');
  await reconciliation('¥91,893.89','¥0.00');
  await run("UPDATE crm_entries SET removed=? WHERE kind='receipt'",day);
  await open(deal);
  assert.equal(await p.innerText('[data-metric=paid]'),'未登记');
  assert.equal(await p.innerText('[data-metric=due]'),'¥91,893.90');
  await open(order);await p.click('[data-order]');
  assert.match(await p.innerText('#opForm'),/流水回收站/);
  assert.ok(await p.isDisabled('#opForm select[name=currency]'));
  assert.ok(await p.locator('#opForm [name=rate]').evaluate(n=>n.readOnly));
  assert.deepEqual(errors,[]);
  console.log('PASS CRM keyboard focus desktop and mobile, full quote selection, partial and final receipt rounding and recycled locks');
};
