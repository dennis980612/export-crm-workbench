'use strict';
// Synthetic browser data. The page should never read a different site's answer or send an extra request.
module.exports=async({p,png,open,resize,assert,settle,errors})=>{
  await p.emulateMedia({reducedMotion:'reduce'});
  const calls=[],bad=[];
  let mismatch=false;
  await p.route('**/api/assistant',r=>{
    const {mode,text,site,language}=r.request().postDataJSON();
    calls.push([site,mode,text,language]);
    if(mismatch)return r.fulfill({json:{mode,site:'meadow',answer:'错站资料'}});
    const result=mode==='lookup'?{
      title:'历史订单 · 1 条',answer:'按已成交询盘查看。',link:'查看订单',source:'/operations?site='+site+'&view=orders',
      rows:[{title:'M12 屏蔽线缆组件 · 100 套',meta:'示例工业 · PO-778899 · 成交',body:'成交 USD 1,200.00 · 已收 USD 400.00\n已录成本 ¥6,240.00 · 毛利 ¥2,400.00',
        link:'查看订单',href:'/operations?site='+site+'&view=orders&deal=121'}]
    }:{title:'译文',answer:'<img src=x> '+text+' '+language};
    return r.fulfill({json:{mode,site,...result}});
  });
  const inspect=async label=>{
    for(const width of [1440,1121,901,801,768,600,390,320]){
      await resize(width,width<=390?844:890);
      const issues=await p.evaluate(()=>{
        const issues=[];
        if(document.documentElement.scrollWidth>innerWidth+1)issues.push('page scroll');
        for(const n of document.querySelectorAll('main button,main select,main h2,main #prompt,main article,.field,.bar,.guidance,#suggestions span,main #target')){
          if(!n.offsetWidth||!n.offsetHeight)continue;
          if(n.scrollWidth>n.clientWidth+1||n.tagName==='BUTTON'&&n.scrollHeight>n.clientHeight+2)
            issues.push(n.id||n.textContent.slice(0,20));
        }
        return issues;
      });
      if(issues.length)bad.push([label,width,issues]);
      if([1440,390,320].includes(width)){await p.evaluate(()=>scrollTo(0,0));await png('assistant-'+label+'-'+width)}
    }
  };
  await open('/assistant?site=orbit');
  await inspect('start');
  await p.click('#suggestions button[data-query="全部订单利润"]');await p.waitForSelector('#result');
  assert.equal(calls.at(-1)[2],'全部订单利润');
  assert.equal(await p.getAttribute('#records a','target'),'_blank');
  assert.equal(await p.getAttribute('#records a','href'),'/operations?site=orbit&view=orders&deal=121');
  await inspect('results');
  await p.click('[data-mode=translate]');await p.fill('#prompt','请确认 M12 的交货时间。');
  await p.selectOption('#language','德语');await p.press('#prompt','Control+Enter');await p.waitForSelector('#result');
  assert.equal(calls.at(-1)[3],'德语');
  assert.equal(await p.locator('#result img').count(),0);
  await p.click('[data-mode=draft]');await p.fill('#prompt','请确认图纸和预计交期。');
  assert.equal(await p.inputValue('#language'),'英语');await inspect('draft');
  await p.click('[data-mode=translate]');
  assert.match(await p.textContent('#answer'),/交货时间。 德语/);
  assert.equal(calls.length,2);
  await p.click('#clear');assert.ok(await p.isHidden('#result'));
  await p.click('[data-mode=lookup]');assert.ok(await p.isVisible('#result'));
  assert.equal(await p.locator('#records article').count(),1);
  await p.click('[data-mode=translate]');
  assert.ok(await p.isHidden('#result'));assert.equal(await p.inputValue('#prompt'),'');
  mismatch=true;
  await p.fill('#prompt','跨站测试');await p.click('#run');
  await p.waitForFunction(()=>!document.getElementById('prompt').readOnly);
  assert.ok(await p.isHidden('#result'));assert.doesNotMatch(await p.innerText('main'),/错站资料/);
  assert.deepEqual(bad,[]);assert.deepEqual(errors,[]);
  console.log('PASS assistant layout, record shortcuts, draft and result isolation, no replay, language, keyboard and invalid brand');
};
