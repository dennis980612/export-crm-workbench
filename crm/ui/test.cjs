'use strict';
// All browser requests are served from local synthetic fixtures.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const root='https://offline.invalid';
const routes={'/crm':['index.html','text/html'],'/crm-assets/app.js':['app.js','text/javascript'],'/crm-assets/style.css':['style.css','text/css']};
const make=()=>({revision:0,customers:[],deals:[],logs:[],quotes:[],emails:[]});
async function test(browser,width,site){
  const p=await browser.newPage({offline:true,timezoneId:'America/New_York',serviceWorkers:'block',viewport:{width,height:850}});
  p.setDefaultTimeout(3500);
  const errors=[],writes=[],state=make(),other=make();
  let refusal=false;
  const prefix=root+'/crm?site='+site;
  const read=n=>p.locator(n).first();
  const click=n=>read(n).click();
  const wait=n=>read(n).waitFor();
  const fill=(k,v)=>p.fill('#fields [name="'+k+'"]',v);
  const form=k=>wait('#editor[open][data-kind='+k+']');
  const tab=v=>click('[data-view='+v+']');
  const check=async label=>{
    const result=await p.evaluate(()=>({width:document.documentElement.scrollWidth,screen:innerWidth}));
    assert(result.width<=result.screen+1,label+' '+JSON.stringify(result));
  };
  const save=async()=>{
    await click('#save');
    await p.waitForSelector('#editor',{state:'hidden'});
    await wait('#board:not([inert])');
  };
  p.on('pageerror',e=>errors.push(e.message));
  p.on('console',e=>{if(e.type()==='error'&&/Content Security Policy/i.test(e.text()))errors.push(e.text())});
  await p.route('**/*',async r=>{
    try{
      const req=r.request(),url=new URL(req.url()),key=url.pathname;
      assert.equal(url.origin,root);
      if(routes[key]){
        const [file,ct]=routes[key];
        return r.fulfill({body:fs.readFileSync(path.join(__dirname,file)),contentType:ct+'; charset=UTF-8',headers:{'Content-Security-Policy':"default-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"}});
      }
      if(req.method()==='GET'){
        if(key==='/register-assets/style.css')return r.fulfill({path:path.join(__dirname,'../../register/style.css')});
        if(key==='/api/register')return r.fulfill({json:{site:url.searchParams.get('site'),today:'2026-12-29',progress:{boxes:0,pending:0,total:0},rows:[],threads:[]}});
        assert.equal(key,'/api/crm');
        return r.fulfill({json:url.searchParams.get('site')===site?state:other});
      }
      assert.equal(req.method(),'POST');
      assert.equal(req.headers()['x-exportcrm'],'1');
      assert.equal(req.headers()['x-crm-revision'],String(state.revision));
      const kind=key.split('/').pop();
      if(refusal){refusal=false;return r.fulfill({status:409,json:{error:'Conflict'}});}
      let item;
      if(kind==='import'){
        assert.equal(url.searchParams.get('site'),site);
        assert(req.headers()['content-type'].startsWith('multipart/form-data;'));
        assert(req.postDataBuffer().toString().includes('name="file"'));
      }else{
        const row=req.postDataJSON();
        assert.equal(row.site,site);
        const list=state[kind+'s'];
        if(row.id){
          item=list.find(r=>r.id===row.id);
          Object.assign(item,row);
        }else{
          item={id:list.length+1,created:'2026-05-01 10:00:00',...row};
          if(kind==='deal'){
            item.stage_since='2026-05-01';item.aging='ok';
            assert(!Object.hasOwn(item,'mail_id'));
          }
          if(kind==='log'&&row.due)Object.assign(state.deals[0],{next_step:row.next_step,due:row.due});
          if(kind==='quote'){
            for(const q of list)q.is_latest=false;
            Object.assign(item,{number:'QA-01',revision:item.revise_id?2:1,total:'88.00',net:'80.00',tax_amount:'8.00',is_latest:true,expired:false});
            for(const line of item.items)line.total='88.00';
          }
          list.unshift(item);
        }
      }
      writes.push(kind);state.revision++;
      return r.fulfill({json:{id:item?.id,revision:state.revision,message:'云端已保存'}});
    }catch(err){errors.push(err.message);return r.abort();}
  });
  try{
    await p.goto(prefix+'&view=customers');
    await wait('[data-view=customers][aria-pressed=true]');
    await check('customers');
    assert.equal(await p.locator('body > :is(.cloud-bar,.masthead,#jump),#quickOpen').count(),0);
    assert.equal(await p.inputValue('#site'),site);
    await click('#newCustomer');await form('customer');
    await fill('name','Tess');await fill('company','Fixture Controls');await fill('email','tess@example.invalid');
    await p.selectOption('#fields [name=grade]','A');
    await save();await wait('#editCustomer');
    await click('#editCustomer');
    await fill('note','User notes');
    refusal=true;await click('#save');await wait('#problem a');
    assert.equal(await p.inputValue('#fields [name=note]'),'User notes');
    assert.equal(state.revision,1);
    await click('#cancel');
    await click('#reload');await wait('#board:not([inert])');
    await click('#editCustomer');await fill('country','Denmark');await save();
    await click('#addDeal');await form('deal');await fill('title','Fixture project');await fill('due','2026-01-01');
    const spec=site==='meadow'?'alloy':'pins';
    await fill(spec,'QA');
    await save();await wait('#newLog');assert.deepEqual(state.deals[0].specs[spec],'QA');
    await tab('kanban');await wait('.deal-card');await check('board');
    await p.evaluate(()=>window.scrollTo(0,0));
    await p.screenshot({path:path.join(process.cwd(),'kanban-'+width+'.png')});
    await tab('due');await click('#newLog');await form('log');
    await fill('text','Requested drawing');await click('.quick-dates button');await save();
    assert.equal(state.logs[0].expected_reminder.due,'2026-01-01');
    await tab('deals');await click('#newQuote');await form('quote');await check('quote');
    await fill('name','Fixture');await fill('unit_price','80');await fill('tax','10');
    await save();await wait('#changeStatus');assert.equal(state.quotes[0].currency,'USD');
    await click('#revise');await save();await wait('#changeStatus');assert.equal(state.quotes[0].revision,2);
    await click('#changeStatus');await p.selectOption('#fields select[name=status]','sent');await save();
    assert.equal(state.quotes[0].status,'sent');
    await p.evaluate(()=>window.scrollTo(0,0));
    await p.screenshot({path:path.join(process.cwd(),'quote-'+width+'.png')});
    await tab('customers');await wait('#customerTimeline');assert.equal(await p.locator('#customerTimeline li').count(),4);
    await click('#openImport');await p.setInputFiles('#file',{name:'demo.csv',mimeType:'text/csv',buffer:Buffer.from('品牌,联系人,邮箱')});
    await click('#importBtn');await p.waitForSelector('#importer',{state:'hidden'});
    await wait('#board:not([inert])');
    assert.equal(await p.getAttribute('#csv','href'),'/api/crm/export/customers?site='+site);
    for(const w of [1920,1440,1351,1260,1131,901,900,768,621,620,390,360,320]){
      await p.setViewportSize({width:w,height:840});
      await check('viewport '+w);
    }
    await p.goto(prefix+'&mail=10');await wait('#notice');await p.waitForFunction(()=>document.querySelector('#notice').textContent.includes('客户登记表'));
    assert(!await p.isVisible('#summary'));
    state.emails=[{id:10,deal_id:1,subject:'QA email',peer:'box@example.invalid',date:'2026-05-01 10:00:00',folder:'inbox'}];
    await p.goto(prefix+'&mail=10');await wait('#newLog');
    assert.equal(await p.getAttribute('#summary a[href*="/mail?"]','href'),'/mail?site='+site+'&id=10');
    await p.goto(prefix+'&deal=99');await p.waitForSelector('#notice.error');assert(!await p.isVisible('#summary'));
    await p.goto(prefix+'#kanban');await wait('.deal-card');
    await p.selectOption('#site',site==='meadow'?'orbit':'meadow');
    await wait('#blank');assert.equal(await p.locator('.deal-card').count(),0);
    await p.goto(root+'/crm?site=beacon');await wait('#notice.error');assert(await p.isDisabled('#newCustomer'));
    assert.deepEqual(writes,['customer','customer','deal','log','quote','quote','quote','import']);
    assert.deepEqual(errors,[]);
    console.log('PASS',site,width,'writes='+writes.length,'conflict, filters, brand isolation, mail and responsive layouts');
  }catch(err){
    console.log({errors,writes,current:p.url(),body:(await p.innerText('body')).slice(-440)});
    throw err;
  }finally{await p.close()}
}
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_PATH,args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
 try{
  await test(browser,1440,'orbit');
  await test(browser,390,'meadow');
 }finally{await browser.close()}
})().catch(err=>{console.error(err);process.exitCode=1});
