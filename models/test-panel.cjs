// Offline Chromium. No calls to a model, real email, or a live Worker.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright');
const file=name=>fs.readFileSync(path.join(__dirname,name),'utf8');
const nav=name=>file('../navigation/'+name);
const html=file('index.html').replace('</title>','</title>'+nav('route.mjs').match(/const html='([^']*nav-assets[^']*)';/)[1]);
const assets={
  '/model-assets/style.css':file('style.css'),'/model-assets/app.js':file('app.js'),
  '/nav-assets/all.css':['all.css','overview.css','crm.css'].map(nav).join('\n'),
  '/nav-assets/all.js':nav('all.js').replace('/*TD_ICONS*/{}',()=>JSON.stringify(JSON.parse(nav('icons.json'))))
};
function fixture(account){
  const now=Date.UTC(2026,11,29,2);
  const history=Array.from({length:30},(_,i)=>{
    const used=[835,212,513,7000,1290,0,1933][i%7],held=i?0:35;
    return {day:new Date(now-i*86400000).toISOString().slice(0,10),tracked:i!==6,legacy:i===7,
      used,held,items:[{model:'clairic-flash',used:used*.5,held,tokens:500,calls:4,tests:2},
      {model:'clairic',used:used*.25,held:0,tokens:100,calls:2,tests:0},
      {model:'text-a',used:used*.25,held:0,tokens:100,output:3521,calls:2,tests:1}],accountUsed:account&&i!==3?used+340:null};
  });
  const models=['clairic-flash','clairic'].map((id,i)=>({id,name:i?'Clairic':'Clairic Flash',
    enabled:true,issue:'',testedAt:0,validUntil:0,lastUsed:0,rate:i?21818:9091}));
  models.push({...models[0],name:'Gemma 4 · 26B',id:'text-a',outRate:27273},
     {...models[0],name:'SEA-LION · 27B',id:'text-b',rate:31876,outRate:50488});
  return {now,resetAt:now+22*3600000,revision:1,active:'clairic-flash',paused:false,blocked:'',resumeAt:0,
    chat:'text-a',chatBlocked:'',chatPaused:false,hit:false,stale:false,
    limit:10000,cap:9500,history,models,message:'',accountAt:account?now:null};
}
async function run(browser,width,account){
  const page=await browser.newPage({offline:true,serviceWorkers:'block',viewport:{width,height:880}});
  const origin='https://fixture.invalid',data=fixture(account),errors=[],actions=[];
  page.setDefaultTimeout(3500);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url()),p=url.pathname;
    if(url.origin!==origin){errors.push('network');return route.abort();}
    if(p==='/models')return route.fulfill({contentType:'text/html;charset=utf-8',body:html});
    if(assets[p])return route.fulfill({contentType:p.endsWith('.js')?'text/javascript':'text/css',body:assets[p]});
    if(p==='/api/models'){
      assert.equal(url.search,'');
      if(req.method()==='POST'){
        const x=req.postDataJSON();
        const chat=x.group==='chat';
        actions.push((chat?'chat.':'')+x.op);
        assert.equal(req.headers()['x-exportcrm'],'1');
        assert.equal(x.revision,data.revision++);
        const model=data.models.find(m=>m.id===x.model);
        if(model)assert.equal(!!model.outRate,chat);
        if(x.op==='test'){model.testedAt=data.now;model.validUntil=data.now+86400000;}
        if(x.op==='switch'){assert(model.validUntil>data.now);data[chat?'chat':'active']=x.model;}
        if(['pause','resume'].includes(x.op))data[chat?'chatPaused':'paused']=x.op==='pause';
      }
      return route.fulfill({json:data});
    }
    return route.fulfill({body:''});
  });
  await page.goto(origin+'/models?site=meadow');
  const wait=s=>page.waitForSelector(s),click=s=>page.click(s);
  await wait('#content');
  const overflow=async()=>{
    const bad=await page.evaluate(()=>[document.documentElement,...document.querySelectorAll('main section,.engine')].filter(e=>e.scrollWidth>e.clientWidth+1).map(e=>[e.className,e.clientWidth,e.scrollWidth]));
    assert.deepEqual(bad,[],width+' '+JSON.stringify(bad));
  };
  await overflow();
  assert.equal(await page.textContent('#used'),account?'1,175':'835');
  assert.equal(await page.textContent('#remaining'),account?'8,825':'9,165');
  assert.equal(await page.textContent('#headroom'),account?'8,290':'8,665');
  assert.match(await page.textContent('#safety'),/95%.*9,500/);
  assert.match(await page.textContent('#chatList'),/输出 50,488/);
  assert.match(await page.textContent('#breakdown'),/输出 3,521/);
  assert.equal(await page.locator('.engine').count(),4);
  assert.equal(await page.locator('#columns button').count(),7);
  assert(await page.locator('#columns i[data-tone="0"]').evaluateAll(els=>els.some(x=>x.getBoundingClientRect().height>20)));
  assert(await page.isDisabled('#list .ops .primary'));
  await click('[data-period="30"]');assert.equal(await page.locator('#columns button').count(),30);
  await click('[data-index="6"]');
  assert.equal(await page.textContent('#daily'),'无记录');
  await click('#next');assert.equal(await page.textContent('#daily'),'0 Neurons');
  await click('#prev');await overflow();
  if(account){
    await page.selectOption('#chartScope','account');await click('[data-index="3"]');
    assert.equal(await page.textContent('#daily'),'无记录');
    await page.selectOption('#chartScope','desk');
    assert.equal(await page.textContent('#daily'),'7,000 Neurons');
  }
  const test='#list .engine:nth-child(2) .ops button:first-child';
  const confirm=async button=>{
    await click(button);
    await Promise.all([page.waitForResponse(r=>r.url()===origin+'/api/models'&&r.request().method()==='POST'),click('#accept')]);
    await wait('#refresh:enabled');
  };
  await click(test);await click('[value=cancel]');assert(!actions.length);
  await confirm(test);await confirm('#pause');assert(await page.isDisabled('#pause'));
  await confirm('#list .ops .primary');
  assert.equal(await page.textContent('#state'),'已暂停');
  await confirm('#pause');
  assert.deepEqual(actions,['test','pause','switch','resume']);
  assert.equal(await page.textContent('#state'),'自动运行中');
  const chatTest='#chatList .engine:nth-child(2) .ops button:first-child';
  await click(chatTest);assert.match(await page.textContent('#effect'),/一次翻译/);await click('[value=cancel]');
  await confirm(chatTest);await confirm('#chatPause');assert(await page.isDisabled('#chatPause'));
  await confirm('#chatList .ops .primary');assert.equal(await page.textContent('#chatState'),'已暂停');
  await confirm('#chatPause');
  assert.deepEqual(actions.slice(4),['chat.test','chat.pause','chat.switch','chat.resume']);
  assert.equal(data.active,'clairic');assert.equal(data.chat,'text-b');
  data.hit=true;
  await click('#refresh');await wait('#safety.warn');
  assert.match(await page.textContent('#safety'),/已达到 95%/);
  assert.equal(await page.locator('.ops button:enabled').count(),0);
  assert.equal(await page.textContent('#headroom'),'0');
  data.hit=false;data.stale=true;
  await click('#refresh');await wait('#refresh:enabled');
  assert.match(await page.textContent('#safety'),/暂时无法核实/);
  assert.equal(await page.locator('.ops button:enabled').count(),0);
  await overflow();data.stale=false;
  data.blocked='模型不可用';data.models[1].issue='<svg onload="throw Error(1)">';
  await click('#refresh');await wait('.issue');
  assert.equal(await page.locator('.issue').innerText(),data.models[1].issue);
  await overflow();
  assert.deepEqual(errors,[]);
  await page.close();
  console.log('PASS',width,account?'account':'workbench','daily history, 30d, distinct missing vs zero, test, cancellation, manual switch, pause and resume');
}
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.BROWSER_PATH,headless:true});
  try{for(const w of [1440,1121,390,320])await run(browser,w,w===1440||w===320);}
  finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
