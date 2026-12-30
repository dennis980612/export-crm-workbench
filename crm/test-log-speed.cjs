'use strict';
// Deliberately slow, synthetic CRM responses. No live requests.
const {chromium}=require('playwright');
const assert=require('node:assert/strict'),path=require('node:path');
const base='https://crm.invalid',baseline=process.env.LOG_BASELINE==='1';
async function exercise(browser,site,width){
  const p=await browser.newPage({offline:true,viewport:{width,height:820},serviceWorkers:'block'});
  const errors=[],requests=[];
  const deal={site,id:2,customer_id:1,contacts:[{customer_id:1,role:'technical'}],title:'Trial',next_step:'Check',due:'2020-01-01',
    stage:'review',stage_since:'2020-01-01',created:'2020-01-01',specs:{},source:'manual'};
  const state={site,revision:4,customers:[{id:1,name:'Sample',site,email:'info@example.invalid',company:'Demo'}],
    deals:[deal],quotes:[],logs:[],emails:[],suppliers:[],costs:[]};
  let fail='';
  p.setDefaultTimeout(6000);
  p.on('pageerror',e=>errors.push(e.message));
  await p.route('**/*',async r=>{
    const req=r.request(),u=new URL(req.url());
    assert.equal(u.origin,base);
    const file={'/crm':'ui/index.html','/crm-assets/app.js':'ui/app.js','/crm-assets/style.css':'ui/style.css',
      '/register-assets/style.css':'../register/style.css'}[u.pathname];
    if(file)return r.fulfill({path:path.join(__dirname,file)});
    if(u.pathname==='/api/register')return r.fulfill({json:{site,rows:[],threads:[],progress:{boxes:0,total:0,pending:0},today:'2026-12-29'}});
    requests.push(req.method()+' '+u.pathname);
    if(u.pathname==='/api/crm'&&req.method()==='GET'){
      if(requests.length>1)await new Promise(done=>setTimeout(done,1300));
      return r.fulfill({json:state});
    }
    if(u.pathname!=='/api/crm/log'||req.method()!=='POST'){
      errors.push(req.url());return r.abort();
    }
    const body=req.postDataJSON();
    assert.equal(body.site,site);assert.equal(body.deal_id,deal.id);
    assert.equal(req.headers()['x-crm-revision'],String(state.revision));
    await new Promise(done=>setTimeout(done,300));
    if(fail==='abort')return r.abort();
    if(fail==='stale')return r.fulfill({status:409,json:{error:'版本冲突'}});
    const log={site,id:state.logs.length+1,created:'2026-12-29',deal_id:deal.id,channel:'email',text:body.text.trim(),
      next_step:body.next_step.trim(),due:body.due};
    if(log.due)Object.assign(deal,{due:log.due,next_step:log.next_step});
    state.logs.unshift(log);state.revision++;
    return r.fulfill({json:{id:log.id,revision:state.revision,log}});
  });
  try{
    await p.goto(base+'/crm?site='+site+'&view=deals&deal=2');
    const time=()=>p.evaluate(()=>performance.now());
    const open=async()=>{
      await p.waitForSelector('#newLog');
      const start=await time();
      await p.click('#newLog');await p.waitForSelector('#editor[open] [name=text]');
      return Math.round((await time())-start);
    };
    const ms=await open();
    assert.deepEqual(requests,['GET /api/crm']);
    if(!baseline)assert.equal(await p.evaluate(()=>document.activeElement.name),'text');
    const follow=p.locator('#editor [name=text]');
    await follow.fill('  Note one  ');
    await p.fill('#fields [name=next_step]','  Quote again  ');
    await p.fill('#fields [name=due]','2090-10-15');
    const start=await time();
    await p.evaluate(()=>{const save=document.getElementById('save');save.click();save.click()});
    if(!baseline){
      assert.equal(await p.innerText('#save'),'保存中…');
      assert.equal(await p.isDisabled('#save'),true);
      assert.equal(await p.evaluate(()=>document.querySelector('#fields').inert),true);
    }
    await p.waitForSelector('#profileLog-1');
    await p.waitForSelector('#board:not([inert])');
    console.log('followup',site,width,'open ms',ms,'confirmed + rendered ms',Math.round(await time()-start),requests);
    assert.match(await p.innerText('#profileLog-1'),/Note one/);
    assert.match(await p.innerText('#summary .follow-panel'),/Quote again/);
    assert.equal(await p.innerText('[data-view=due] b'),'0');
    if(baseline)return;
    await open();await follow.fill('Leave reminder unchanged');
    await p.click('#save');await p.waitForSelector('#profileLog-2');
    assert.match(await p.innerText('#summary .follow-panel'),/Quote again/);
    assert.equal(await p.locator('#profileLog-1').count(),1);
    assert.equal(await p.getAttribute('#reload','title'),'当前版本 6');
    assert.deepEqual(requests,['GET /api/crm','POST /api/crm/log','POST /api/crm/log']);
    await open();await follow.fill('Keep my input');
    for(fail of ['abort','stale']){
      await p.click('#save');await p.waitForSelector('#save:enabled');
      assert.equal(await follow.inputValue(),'Keep my input');
      assert.equal(await p.evaluate(()=>document.querySelector('#fields').inert),false);
      assert.match(await p.innerText('#problem'),fail==='abort'?/结果未知/:/版本冲突/);
    }
    assert.equal(requests.length,5);
    assert.equal(state.logs.length,2);
    assert.deepEqual(errors,[]);
  }finally{await p.close();}
}
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.BROWSER_PATH});
  try{for(const [site,width] of [['orbit',1440],['meadow',390]])await exercise(browser,site,width);}
  finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
