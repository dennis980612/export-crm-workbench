'use strict';
module.exports=async({p,mf,open,resize,png,assert,errors,settle})=>{
  const site='orbit',stamp='2026-12-29T10:12:15.000Z',issues=[];
  await p.emulateMedia({reducedMotion:'reduce'});
  const stress='产品图纸-'+('A9000B'.repeat(21))+'-发货前核对.pdf';
  const status=await (await mf.getD1Database('DB')).prepare('SELECT count(*) AS n FROM desk_files').first();
  assert.equal(status.n,0);
  const routes={
    '/api/backups':{items:['MAIL_DB','CRM','DB','CMS'].map(db=>({key:'cloud/manual/'+db+'-'+stamp.replaceAll(':','-')+'.tdc',size:7582781,uploaded:stamp,sha256:'f'.repeat(64)})),
      pending:false,bytes:198677899,databases:['工作台','云端邮箱','订单与询盘','内容管理'].map(name=>({name,finished:stamp}))},
    '/api/storage?*':{site,bytes:8872567933,limit:1e10,other:345442284,estimate:9095036857,dbs:['CRM','MAIL_DB','DB','CMS'].map(name=>({name,bytes:38203920,limit:5e8})),
      brands:['orbit','meadow','beacon'].map(site=>({site,count:1223,bytes:2108678393})),
      files:[0,1].map(i=>({id:'f'+i,name:stress,source:'邮件 · '+('firstname-lastname'.repeat(3))+'@example.invalid',links:i?[{kind:'deal',id:2779},{kind:'deal',id:2799}]:[],size:9876543,created:stamp,expires:i?'':stamp}))}
  };
  for(const [key,json] of Object.entries(routes))await p.route('**'+key,r=>r.fulfill({json}));
  await p.route('**/api/assistant',r=>r.fulfill({json:{site,mode:'lookup',title:'历史订单查询结果',answer:'本次有多条记录，请按单号核对。',rows:[1,2].map(i=>({title:stress+' #'+i,meta:'公司 '+i,link:'查看成本与利润',href:'/crm?site=orbit',body:stress}))}}));
  async function check(label,width,h=width<=400?710:870){
    await resize(width,h);
    const over=await p.evaluate(()=>{
      const bad=[],box=n=>n.getBoundingClientRect();
      if(document.documentElement.scrollWidth>innerWidth+1)bad.push(['page',document.documentElement.scrollWidth-innerWidth]);
      for(const el of document.querySelectorAll('main button, main a, main td, main p, main h3, main strong, main summary, main code, dialog[open], dialog[open] button, #tdCrumbs strong, #tdTop,#tdTools')){
        if(!el.getClientRects().length)continue;
        const desc=(el.id||el.className||el.tagName)+' '+el.innerText.slice(0,12);
        if(el.scrollWidth>el.clientWidth+2&&el.clientWidth>0&&!el.closest('#columns'))bad.push([desc,'overflow',el.clientWidth,el.scrollWidth]);
        if(el.matches('button,summary,td,h3')&&el.scrollHeight>el.clientHeight+3&&el.clientHeight>0&&!el.closest('#columns'))bad.push([desc,'height']);
      }
      for(const sel of ['#columns small','#brands>a','#dbStatus strong','#tdTop button,#tdTop strong','.actions button','#modes button']){
        const group=Array.from(document.querySelectorAll(sel)).filter(el=>el.getClientRects().length&&getComputedStyle(el).visibility==='visible');
        for(const [i,a] of group.entries())for(const b of group.slice(i+1)){
          const x=box(a),y=box(b);
          if(Math.min(x.right,y.right)-Math.max(x.left,y.left)>1&&Math.min(x.bottom,y.bottom)-Math.max(x.top,y.top)>1)bad.push(['collision',sel,a.innerText,b.innerText]);
        }
      }
      return bad;
    });
    if(over.length)issues.push([label,width,over.slice(0,4)]);
    if([320,650,768,1121].includes(width))await png('stress-'+label+'-'+width);
  }
  const sizes=[1920,1440,1121,1024,931,820,768,640,390,360,320];
  await open('/?site='+site+'#data');
  for(const width of [731,750,768,800,820,851,900,1121,320])await check('toolbar',width);
  await open('/backups?site='+site);await p.locator('#rows summary').first().click();
  for(const width of sizes)await check('backup',width);
  await open('/storage?site='+site);
  await p.selectOption('#filter','detached');await p.selectOption('#filter','');
  await p.locator('#rows input:not(:disabled)').first().check();
  for(const width of sizes){
    await p.setViewportSize({width,height:710});
    await p.locator('#filesTitle').evaluate(el=>el.scrollIntoView({block:'start'}));
    await check('storage',width);
    assert.ok(await p.locator('#brands small').evaluateAll(items=>items.length===3&&items.every(s=>s.getBoundingClientRect().height<=parseFloat(getComputedStyle(s).lineHeight)+1)),'brand totals at '+width);
  }
  await p.click('#remove');await check('delete',320);await p.click('#cancelRemove');
  await p.click('#upload');await check('upload',320);await p.click('#cancelUpload');
  await open('/assistant?site='+site);
  await p.fill('#prompt','测试记录');await p.click('#run');await p.waitForSelector('#records article');
  for(const width of sizes)await check('assistant',width);
  await open('/models?site='+site);await p.waitForSelector('#columns button');
  for(const days of [7,30]){
    await p.locator('[data-period="'+days+'"]').click();
    for(const width of sizes){
      await p.setViewportSize({width,height:710});
      await p.locator('#columns').evaluate(el=>el.scrollIntoView({block:'start'}));await check('models'+days,width);
    }
  }
  await open('/guide?site='+site);
  for(const width of [1121,768,320])await check('guide',width);
  await p.click('#tdAllOpen');await check('landscape',650,320);
  await p.locator('#tdAllLinks a').last().scrollIntoViewIfNeeded();
  await p.locator('#tdAllLinks a').last().click({trial:true});
  await p.keyboard.press('Escape');
  await p.click('#tdMenu');
  if(!await p.locator('#tdFoot').evaluate(el=>el.open))await p.locator('#tdFoot summary').click();
  await p.locator('#tdLinks a[href*="/guide"]').last().click({trial:true});
  await p.click('#tdDismiss');
  console.log('settings layout',JSON.stringify(issues).slice(0,2700));
  assert.deepEqual(errors,[]);
  assert.equal(issues.length,0);
};
