'use strict';
// Long real-world record shapes in a local signed-in worker with synthetic data.
module.exports=async({p,mf,open,png,resize,settle,assert,errors})=>{
  const db=await mf.getD1Database('CRM'),mail=await mf.getD1Database('MAIL_DB');
  const site='orbit',email='purchasing-and-order-confirmations@example.invalid';
  const name='Alexander Christopher Montserrat',company='International Research Services and Engineering Solutions GmbH';
  const model='M12-X-coded-8Pin-Panel-Mount-With-RJ45-Straight-M12X1-Shielded-10M';
  const note='根据订单核对产品规格和数量，安排寄送样品及交付时间。'+model.repeat(2);
  const day='2026-12-01',run=(base,q,...args)=>base.prepare(q).bind(...args).run();
  await run(db,"INSERT INTO crm_customers(id,site,name,company,email,phone,country,note,created) VALUES(1,?,?,?,?,'','DE',?,?)",site,name,company,email,note,day);
  await run(db,"INSERT INTO crm_deals VALUES(11,?,?,1,?,'quoted',?,'mail',?,'2030-12-20',?,'{}')",site,day,model,day,note,note);
  await run(db,'INSERT INTO crm_logs(site,created,deal_id,text,channel,next_step,due) VALUES(?,?,11,?,\'note\',?,?)',site,day,note,note,'2030-12-20');
  const items=JSON.stringify([{name:model.repeat(2),qty:'10000',unit_price:'111.22',tax:'0',discount:'0',total:'1112200.00'}]);
  await run(db,"INSERT INTO crm_quotes(id,site,created,deal_id,number,revision,currency,valid_until,terms,note,status,items,total,net,tax_amount) VALUES(21,?,?,11,'QA-202612-0001',1,'USD','2030-12-20',?,?,'sent',?,'1112200.00','1112200.00','0')",site,day,note,note,items);
  await run(mail,"INSERT INTO mail_accounts(id,site,account,provider,purpose,sealed,started,updated) VALUES('box',?,'info@orbit.example.invalid','tencent','customer','fixture',1,'now')",site);
  const facts={email,name,company,product:model,stage:'inquiry',summary:note,refs:[],cc:[],readStatus:'ok'};
  await run(mail,"INSERT INTO mail_headers VALUES('box','inbox',1,?,?,?,'info@orbit.example.invalid','<x@example.invalid>',1)",day+'T02:00:00Z',note,email);
  await run(mail,"INSERT INTO mail_facts VALUES('box','inbox',1,?,?,?,'',1)",site,'a'.repeat(64),JSON.stringify(facts));
  const failed=[];
  async function audit(page,shots=[]){
    for(const width of [320,390,768,1121,1440]){
      await resize(width,width<=390?800:900);
      const findings=await p.evaluate(()=>{
        const problems=[];
        const root=document.querySelector('#registerPane').shadowRoot;
        const scopes=[document,root].filter(Boolean),target=scopes.flatMap(s=>[...s.querySelectorAll('dialog[open]')])[0];
        const containers=target?[target]:[document.querySelector('main'),root].filter(Boolean);
        const check=(cond,...args)=>{if(!cond)problems.push(args.join(' '))};
        check(document.documentElement.scrollWidth<=innerWidth+1,'page',document.documentElement.scrollWidth);
        for(const area of containers){
          for(const el of [area,...area.querySelectorAll('button,a.btn,dialog[open],td,.company-switch,.tools,.page-controls,#views,.heading,.row,.table-wrap,.tag,.item,.find,.dialog-actions,#summary,#recordNav,#crmGrid,#ledger,#quotePreview')]){
            if(!el.clientWidth||el.closest('[hidden]')||el.getClientRects().length===0)continue;
            const key=el.id||el.className||el.tagName;
            if(el.matches('#rows tr[data-stage=sent] td:nth-child(2)')){
              const value=el.querySelector('span').firstChild,range=document.createRange();
              range.setStart(value,value.data.indexOf(' ')+1);range.setEnd(value,value.length);
              check(range.getClientRects().length===1,'quote amount wraps');
            }
            check(el.scrollWidth<=el.clientWidth+2,key,'x',el.scrollWidth,el.clientWidth,el.innerText?.slice(0,10));
            if(el.matches('button,.btn')){
              check(el.scrollHeight<=el.clientHeight+3,key,'y',el.scrollHeight,el.clientHeight,el.innerText?.slice(0,10));
            }
          }
        }
        return problems;
      });
      if(findings.length)failed.push({page,width,findings:findings.slice(0,8)});
      if(shots.includes(width))await png('crm-layout-'+page+'-'+width);
    }
  }
  const base='/crm?site='+site+'&view=';
  await open(base+'customers&customer=1');await audit('customer',[320,1121]);
  await open(base+'deals&deal=11');await audit('deal',[320,1440]);
  await p.click('#editDeal');await settle();await audit('edit',[320]);await p.click('#cancel');
  await open(base+'quotes&quote=21');
  await p.locator('#summary .table-wrap').scrollIntoViewIfNeeded();
  await audit('quote',[320,1121]);
  await p.click('#pastQuotes');await settle();await audit('history',[320]);
  assert.ok(await p.locator('#historyFolder').evaluate(n=>n.clientWidth>=144),'history direction fits');
  await p.click('#closeHistory');
  await p.click('#revise');await settle();await audit('revise',[320,768]);await p.click('#cancel');
  await open(base+'register');await audit('register',[320,768]);
  await p.locator('#registerPane tbody td:first-child button').first().click();await settle();await audit('detail',[320,390]);
  await resize(320,760);
  assert.ok(await p.locator('#registerPane #detail .dialog-head').evaluate(n=>n.offsetHeight<innerHeight*.30),'detail header leaves room for content');
  for(let i=2;i<=10;i++){
    await run(db,"INSERT INTO crm_customers(id,site,name,company,email,phone,country,note,created) VALUES(?,?,'Tech',?,?,'','DE','',?)",i,site,'Company '+i,i+'@sample.invalid',day);
    await run(db,"INSERT INTO crm_deals VALUES(?,?,?,?,?,'quoted',?,'mail',?,'2030-12-20','','{}')",i,site,day,i,'RFQ '+i,day,note);
  }
  await open(base+'kanban');
  for(const width of [320,1121,1220,1400,1440,1920]){
    await resize(width,850);await settle();
    const lane=p.locator('.stage-lane[data-stage=quoted]');
    if(width===1440)await png('crm-layout-lanes-1440');
    const hit=await lane.evaluate(n=>{
      const box=n.querySelector('.page-controls').getBoundingClientRect();
      const text=new Range();text.selectNodeContents(n.querySelector('h3'));
      return [...text.getClientRects()].some(r=>r.left<box.right&&r.right>box.left&&r.top<box.bottom&&r.bottom>box.top);
    });
    if(hit)failed.push({page:'kanban',width,findings:['pagination overlaps count']});
  }
  console.log(JSON.stringify(failed));
  assert.deepEqual(failed,[]);assert.deepEqual(errors,[]);
  console.log('PASS CRM layout, long customers, inquiries, quote lines, register and dialogs at 320–1440');
};
