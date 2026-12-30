'use strict';
// All Bing responses and secrets below are synthetic. Never send requests outside the fixture.
module.exports=async({p,open,png,resize,assert,errors,settle})=>{
  const settings={dropPct:30,risePct:50,minImpressions:50,minClicks:5,positionLoss:3,crawlDrop:20,errorRise:5};
  const date='2026-12-28',page='https://orbit.example.invalid/products/m12/',title='M12 industrial connector';
  const prior={clicks:20,impressions:500,position:6},current={clicks:9,impressions:260,position:11};
  const events=[
    {kind:'drop',dimension:'site',key:'全站',before:prior,after:current,reasons:['全站点击下降']},
    {kind:'drop',dimension:'page',key:page,before:prior,after:current,reasons:['页面曝光下降']},
    {kind:'rank',dimension:'query',key:title,before:prior,after:current,reasons:['平均排名下滑 5 位']},
    {kind:'zero',dimension:'crawl',key:'抓取错误',before:{value:1},after:{value:9},reasons:['抓取错误增加 8 条']},
    {kind:'drop',dimension:'page',key:'https://meadow.example.invalid/cross',before:prior,after:current,reasons:['跨站数据']}
  ];
  const period={start:'2026-12-22',end:date,priorStart:'2026-12-15',priorEnd:'2026-12-21',weekEnd:'2026-12-26',weekPriorEnd:'2026-12-19',events};
  const google={mode:'cloud',site:'orbit',settings:Object.fromEntries(Object.entries(settings).slice(0,5)),
    windows:{7:{...period,events:[{...events[2],key:'Google Only'}]}}};
  const key='1'.repeat(32),posts=[];
  let connected=false,wrong=false,indexEnabled=false,prepared=false;
  const indexKey='a'.repeat(32);
  const fixture=site=>{
    const tc=site==='orbit',verified={orbit:'https://orbit.example.invalid/',meadow:'https://meadow.example.invalid/'};
    return {site:wrong?'meadow':site,connected,settings,verified:connected?verified:{},url:connected?verified[site]||'':'',windows:tc?{7:period}:{},
      indexNow:{enabled:indexEnabled,key:prepared?indexKey:'',url:prepared?'https://'+site+'.example.invalid/'+indexKey+'.txt':'',pending:0,failed:0},
      updated:tc&&posts.length>=2?'2026-12-29T02:12:40Z':'',issue:'',busy:false,
      queries:tc?[{key:title,date,...current},{key:'<img src="unsafe">',date,...prior}]:[],
      pages:tc?[{key:page,date,...current},{key:'https://beacon.example.invalid/other-site',date,...current}]:[],
      daily:tc?[{date,clicks:5,impressions:81}]:[],crawl:tc?[{date,inIndex:124,crawled:50,errors:9,blocked:2,code4xx:4,code5xx:0,inLinks:390}]:[]};
  };
  await p.route('**/api/gsc-alerts?*',r=>r.fulfill({json:google}));
  await p.route('**/api/gsc-alerts',r=>{
    assert.deepEqual(r.request().postDataJSON().settings,google.settings);
    return r.fulfill({json:google});
  });
  await p.route('**/api/bing**',r=>{
    const req=r.request(),q=new URL(req.url());
    if(req.method()==='POST'){
      assert.equal(req.headers()['x-exportcrm'],'1');
      const v=req.postDataJSON();posts.push(v);
      if(v.op==='connect'){
        if(v.key!==key)return r.fulfill({status:400,json:{error:'server should not echo '+v.key}});
        connected=true;
      }
      if(v.op==='settings')Object.assign(settings,v.settings);
      if(v.op==='indexPrepare')prepared=true;
      if(v.op==='indexEnable')indexEnabled=true;
      if(v.op==='indexDisable')indexEnabled=false;
      if(v.op==='disconnect')connected=false;
      return r.fulfill({json:{message:'已处理'}});
    }
    if(q.pathname.endsWith('/home'))return r.fulfill({json:{connected:true,sites:[{site:'orbit',counts:{7:{rank:3}}}],daily:[],sync:{}}});
    return r.fulfill({json:fixture(q.searchParams.get('site'))});
  });
  const click=async sel=>{await p.click(sel);await settle()};
  async function layout(label){
    for(const [w,h] of [[1440,940],[1121,870],[910,820],[768,820],[390,844],[320,568]]){
      await resize(w,h);
      const bad=await p.evaluate(()=>{
        const issue=[];
        if(document.documentElement.scrollWidth>innerWidth+1)issue.push('page');
        for(const el of document.querySelectorAll('main :is(table,td,th,button,summary,section,h1,p,strong,fieldset)')){
          if(el.clientWidth&&el.scrollWidth>el.clientWidth+2)issue.push(el.tagName+'#'+el.id);
        }
        return issue;
      });
      assert.deepEqual(bad,[],label+' '+w+' '+bad);
      if((w===390||w===1440)&&label!=='setup'){
        await p.locator('#bingTabs').evaluate(e=>e.scrollIntoView({block:'center'}));
      }
      if(w===390||w===1440)await png('bing-'+label+'-'+w);
    }
    await resize(1440,940);
  }
  await p.emulateMedia({reducedMotion:'reduce'});
  await open('/gsc-alerts?site=orbit&engine=bing#bingSetup');
  await p.waitForSelector('#bingKey');
  assert.equal(await p.getAttribute('#bingKey','type'),'password');
  await layout('setup');
  await resize(850,820);await p.locator('#bingSetup').screenshot({path:require('node:path').join(__dirname,'cloud-bing-key-guide.png')});
  await resize(1440,940);
  const invalid='3'.repeat(32);
  await p.fill('#bingKey',invalid);await click('#bingConnect');
  assert.ok(!p.url().includes(invalid)&&!(await p.content()).includes(invalid));
  assert.equal(await p.inputValue('#bingKey'),'');
  await p.fill('#bingKey',key);await click('#bingConnect');
  assert.equal(await p.inputValue('#bingKey'),'');
  assert.ok(!p.url().includes(key)&&!(await p.content()).includes(key));
  assert.ok(await p.evaluate(token=>![localStorage,sessionStorage].some(s=>JSON.stringify(s).includes(token)),key));
  assert.deepEqual(posts[1],{op:'connect',key});
  await click('#bingSetup summary');
  await p.waitForSelector('#rows tr');
  assert.equal(await p.locator('#rows tr').count(),4);
  assert.doesNotMatch(await p.innerText('#rows'),/meadow\.com|Google Only/);
  assert.match(await p.innerText('#rows'),/抓取错误/);
  await layout('results');
  await click('#settingsToggle');
  await p.fill('[name=crawlDrop]','31');await click('#saveSettings');
  assert.deepEqual(posts.at(-1),{site:'orbit',op:'settings',settings:{...settings,crawlDrop:31}});
  await click('#refresh');
  assert.deepEqual(posts.at(-1),{site:'orbit',op:'refresh'});
  for(const [tab,expected] of [['queries',title],['pages','products/m12'],['crawl','124'],['daily','81']]){
    await click('[data-bing-tab='+tab+']');
    const rows=await p.innerText('#bingRows');
    assert.ok(rows.includes(expected),tab+' '+rows);
    assert.doesNotMatch(rows,/other-site/);
    assert.equal(await p.locator('#bingRows img').count(),0);
    await layout(tab);
  }
  await click('[data-bing-tab=queries]');
  await p.fill('#bingSearch','No results');
  assert.equal(await p.locator('#bingRows tr').count(),0);
  await p.selectOption('#site','beacon');await settle();
  assert.ok(!await p.isVisible('#refresh'));assert.ok(!(await p.innerText('main')).includes(title));
  await open('/gsc-alerts?site=orbit&engine=bing#pages');
  assert.ok((await p.innerText('#bingRows')).includes('products/m12'));
  wrong=true;await click('#reload');
  assert.ok(!await p.isVisible('#bingRows'));
  wrong=false;await click('#reload');
  await click('#googleEngine');await p.waitForSelector('#rows tr');
  assert.ok((await p.innerText('#rows')).includes('Google Only'));
  assert.ok(!await p.isVisible('#bingKey'));
  await click('#settingsToggle');await click('#saveSettings');
  assert.equal(posts.length,4);
  await click('#bingEngine');await click('#bingSetup summary');
  p.once('dialog',dialog=>dialog.dismiss());await click('#bingDisconnect');
  assert.equal(posts.length,4);
  p.once('dialog',dialog=>dialog.accept());await click('#bingDisconnect');
  assert.deepEqual(posts.at(-1),{op:'disconnect'});
  assert.match(await p.innerText('#mode'),/历史/);
  await click('#indexSetup summary');
  await click('#indexPrepare');
  assert.equal(await p.getAttribute('#indexUrl','href'),'https://orbit.example.invalid/'+indexKey+'.txt');
  const download=p.waitForEvent('download');await click('#indexDownload');
  assert.equal((await download).suggestedFilename(),indexKey+'.txt');
  await click('#indexEnable');assert.match(await p.innerText('#indexState'),/已启用/);
  p.once('dialog',dialog=>dialog.accept());await click('#indexDisable');
  assert.deepEqual(posts.slice(-3),['indexPrepare','indexEnable','indexDisable'].map(op=>({site:'orbit',op})));
  await p.route('**/api/gsc-alerts/home',r=>r.fulfill({json:{sites:[{site:'orbit',counts:{7:{drop:2}}}]}}));
  await open('/?site=orbit');
  const home=p.locator('#gscHome');
  await home.locator('[data-engine=Bing]').waitFor();
  assert.equal(await home.locator('[data-engine=Bing] a').getAttribute('href'),'/gsc-alerts?site=orbit&days=7&engine=bing');
  assert.equal(await home.locator('[data-engine=Google] a').getAttribute('href'),'/gsc-alerts?site=orbit&days=7');
  await resize(320,650);assert.ok(await home.evaluate(n=>n.scrollWidth<=n.clientWidth+1));
  await p.evaluate(()=>window.dispatchEvent(new CustomEvent('bing-home',{detail:{sites:[]}})));
  assert.equal(await home.locator('[data-engine=Bing]').count(),0);
  assert.equal(await home.locator('[data-engine=Google]').count(),1);
  assert.deepEqual(errors,[]);
  console.log('PASS Google/Bing separation, shared private key setup/replacement guards, thresholds, weekly data, crawl, invalid URLs and responsive reports');
};
