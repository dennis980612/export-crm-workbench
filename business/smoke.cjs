// Shared navigation and business UI smoke test. No deployed origin, real mail or persisted writes.
const {chromium}=require('playwright'),assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const read=name=>fs.readFileSync(path.join(__dirname,name),'utf8'),nav=n=>read('../navigation/'+n);
const base='https://offline.invalid',markup=nav('route.mjs').match(/const html='([^']*nav-assets[^']*)';/)[1];
const html=read('index.html').replace('</title>','</title>'+markup);
const assets={'/business-assets/style.css':read('style.css'),'/business-assets/app.js':read('app.js'),
  '/nav-assets/mark.svg':nav('mark.svg'),'/nav-assets/all.css':['all.css','overview.css','crm.css'].map(nav).join('\n'),
  '/nav-assets/all.js':nav('all.js').replace('/*TD_ICONS*/{}',()=>JSON.stringify(JSON.parse(nav('icons.json'))))};
function fixture(site){
  const account='pitch@'+site+'.com';
  return {legacyBoxes:[],boxes:[{account,purpose:'editor',enabled:1,id:'box-'+site,last_success:'2027-01-15 12:00:00'}],
    legacy:[],cloud:['editor','prospect','customer'].map((p,i)=>({folder:'sent',account,uid:i+1,epoch:'1',box:'box-'+site,
      subject:site+' '+p+' <img src="/unexpected">',date:'2027-01-01T12:00:00Z',
      from_addr:account,to_addr:'buyer@example.invalid',mid:'<'+i+'>',stage:'quoted',snippet:'Example'})),
    changes:[],events:[],stops:[],closed:[],sales:[],records:[],stages:[]};
}
async function run(browser,width,ledger){
  const p=await browser.newPage({offline:true,serviceWorkers:'block',viewport:{width,height:840}});
  p.setDefaultTimeout(3000);
  const sources={orbit:fixture('orbit'),meadow:fixture('meadow')},errors=[],posts=[];
  let dateLoads=0,wrongSite=false,today='2027-01-15';
  await p.clock.install({time:new Date('2027-01-15T15:59:30Z')});
  const get=site=>ledger(site,structuredClone(sources[site]),Date.parse('2027-01-15T04:00:00Z'));
  for(const site of Object.keys(sources))for(const t of get(site).threads){
    const purpose=t.subject.split(' ')[1];
    if(purpose!=='editor')sources[site].events.push({thread:t.thread,account:t.account,action:'purpose',purpose,at:'2027-01-03'});
  }
  p.on('pageerror',e=>errors.push(e.message));
  await p.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url()),k=url.pathname;
    try{
      assert.equal(url.origin,base);
      if(Object.hasOwn(assets,k))return route.fulfill({body:assets[k],contentType:k.endsWith('.css')?'text/css':k.endsWith('.svg')?'image/svg+xml':'text/javascript'});
      if(['/mail','/outreach','/followups','/pipeline'].includes(k))return route.fulfill({body:html,contentType:'text/html; charset=utf-8'});
      if(k==='/api/crm/followups'){
        const site=url.searchParams.get('site');
        assert.ok(Object.hasOwn(sources,site));
        assert.equal(req.method(),'GET');
        dateLoads++;
        const contact={customer_id:11,name:site+' <img src="/unexpected">',company:'Acme',next_step:'核对样品交期'};
        return route.fulfill({json:{site:wrongSite?'other':site,today,items:[
          {...contact,target:'deal',id:21,title:'M12 样品',due:'2027-01-13'},
          {...contact,target:'customer',id:11,title:'',due:'2027-01-15'},
          {...contact,target:'deal',id:23,title:'M16 样品',due:'2027-01-20'}
        ]}});
      }
      assert.equal(k,'/api/business');
      if(req.method()==='GET')return route.fulfill({json:get(url.searchParams.get('site'))});
      assert.equal(req.headers()['x-exportcrm'],'1');
      const body=req.postDataJSON();posts.push(body);assert.equal(body.site,'orbit');
      const {account,thread,action,anchor,...fields}=body;
      sources.orbit.changes.unshift({account,thread,action,anchor,fields:JSON.stringify(fields),id:posts.length,at:'2027-01-15'});
      return route.fulfill({json:{site:'orbit',ok:true}});
    }catch(e){errors.push(String(e));await route.abort();}
  });
  const check=async()=>{
    const overflow=await p.evaluate(()=>[document.documentElement,...document.querySelectorAll('main,dialog[open],#workspace,.lane,#crm-dates,#crmItems a')]
      .filter(n=>n.clientWidth>0&&n.scrollWidth>n.clientWidth+2).map(n=>[n.id,n.scrollWidth,n.clientWidth]));
    assert.deepEqual(overflow,[]);
  };
  try{
    for(const view of ['mail','followups','outreach?kind=editor','outreach?kind=prospect','pipeline']){
      await p.goto(base+'/'+view);await p.waitForSelector('#workspace');await check();
      await p.waitForSelector('#tdRail',{state:'attached'});
      const business=view==='mail'||view==='followups',items=p.locator(business?'#rows .subject':'#cards .card');
      assert.equal(await items.count(),business?3:1);
      if(view==='followups'){
        const href=()=>p.locator('#crmItems a').first().getAttribute('href');
        await p.waitForSelector('#crmItems a');
        assert.equal(await p.locator('#crmItems a').count(),2);
        assert.equal(await p.locator('#crmItems img').count(),0);
        for(const [period,link] of [['today','customers&customer=11'],['late','deals&deal=21'],['upcoming','deals&deal=23']]){
          await p.click('#dateOptions [data-period='+period+']');
          assert.equal(await href(),'/crm?site=orbit&view='+link+'&remind=1');await check();
        }
      }else assert.equal(await p.locator('#crm-dates').isVisible(),false);
      await items.first().click();await p.waitForSelector('#detail[open]');await check();
      if(view==='followups'||view==='outreach?kind=editor'){
        if(view==='followups'){
          await p.fill('[name=next_date]','2027-01-21');
          const loads=dateLoads;
          const fetched=p.waitForResponse(r=>r.url().includes('/api/crm/followups'));
          await p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
          await fetched;
          assert.equal(dateLoads,loads+1);
          assert.equal(await p.inputValue('[name=next_date]'),'2027-01-21');
        }
        else{
          await p.selectOption('[name=stage]','live');await p.selectOption('[name=approval]','passed');
          await p.fill('[name=url]','https://publisher.invalid/article');await p.fill('[name=live_date]','2027-01-14');
        }
        await p.click('#save');await p.waitForSelector('#detail',{state:'hidden'});await p.waitForSelector('#workspace');
      }else await p.click('#close');
      await p.selectOption('#site','meadow');await p.waitForSelector('#workspace');
      if(view==='followups'){
        await p.waitForSelector('#crmItems a');
        assert.match(await p.locator('#crmItems a').first().getAttribute('href'),/^\/crm\?site=meadow&/);
        assert.doesNotMatch(await p.locator('#crmItems').innerText(),/orbit/);
        wrongSite=true;
        await p.click('#reload');await p.waitForSelector('#dateHint.error');
        assert.equal(await p.locator('#crmItems a').count(),0);
        wrongSite=false;
        await p.goto(base+'/followups?site=meadow&crm=today#crm-dates');await p.waitForSelector('#crmItems a');await p.waitForSelector('#workspace');
        assert.equal(await p.locator('#crmItems a').count(),1);
        assert.equal(await p.locator('#crmItems a').first().getAttribute('href'),'/crm?site=meadow&view=customers&customer=11&remind=1');
        today='2027-01-16';
        await p.clock.fastForward(61000);
        await p.waitForSelector('#dateHint:not([hidden])');
        assert.equal(await p.locator('#crmItems a').count(),0);
        await p.click('#dateOptions [data-period=late]');
        assert.equal(await p.locator('#crmItems a').count(),2);
      }
      assert.equal(await items.count(),business?3:1);
      assert.doesNotMatch(await items.first().innerText(),/orbit/);
      assert.equal(await p.locator('#workspace img').count(),0);
    }
    assert.deepEqual(posts.map(b=>b.action),['followed','outreach']);
    const requests=dateLoads;
    await p.goto(base+'/followups?site=beacon');
    await p.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
    assert.equal(await p.locator('#crm-dates').isVisible(),false);
    assert.equal(dateLoads,requests);
    assert.deepEqual(errors,[]);console.log('PASS shared shell and five business pages',width);
  }catch(e){console.error(errors,posts.length,p.url());throw e;}
  finally{await p.close();}
}
(async()=>{
  const {ledger}=await import('./ledger.mjs');
  const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_PATH,args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
  try{for(const width of [1440,390,320,1121])await run(browser,width,ledger);}
  finally{await browser.close();}
})().catch(e=>{console.error(e.stack);process.exitCode=1;});
