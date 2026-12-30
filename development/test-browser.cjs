const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {chromium}=require('playwright'),fixture=require('./test-flow.cjs');
const base='https://fixture.invalid';
const asset=name=>fs.readFileSync(path.join(__dirname,'../navigation',name),'utf8');
const nav={
  '/nav-assets/all.css':['text/css',asset('all.css')],
  '/nav-assets/all.js':['text/javascript',asset('all.js').replace('/*TD_ICONS*/{}',()=>asset('icons.json'))],
  '/nav-assets/mark.svg':['image/svg+xml',asset('mark.svg')]
};
(async()=>{
 const {mf,call}=await fixture();
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN||undefined,headless:true,
   args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND','--no-proxy-server']});
 const p=await browser.newPage({serviceWorkers:'block',timezoneId:'Asia/Shanghai',reducedMotion:'reduce'});
 const errors=[];
 p.on('pageerror',e=>errors.push(e.message));p.on('dialog',d=>d.accept());
 p.setDefaultTimeout(3500);
 await p.route('**/*',async r=>{
   const req=r.request(),url=new URL(req.url());
   if(url.origin!==base){errors.push('unexpected origin');return r.abort()}
   if(nav[url.pathname]){
     const [contentType,body]=nav[url.pathname];
     return r.fulfill({contentType:contentType+'; charset=utf-8',body});
   }
   const response=await mf.dispatchFetch(url.href,{method:req.method(),headers:req.headers(),body:req.postData()||undefined});
   const contentType=response.headers.get('content-type');
   let body=await response.text();
   if(contentType?.includes('html'))body=body.replace('</title>','</title><link rel="stylesheet" href="/nav-assets/all.css"><script defer src="/nav-assets/all.js"></script>');
   return r.fulfill({status:response.status,contentType,body});
 });
 const fit=async name=>{
   assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),name+' horizontal overflow');
   if(process.env.SCREENSHOTS==='1')await p.screenshot({path:path.join(__dirname,'test-'+name+'.png')});
 };
 try{
  for(const [site,width] of [['orbit',1440],['meadow',390]]){
    await p.setViewportSize({width,height:width===390?844:970});
    await p.goto(base+'/prospects?site='+site+'#import');
    await p.waitForSelector('#importDialog[open]');
    const csv=['编号,公司名称,国家,联系方式',...Array.from({length:599},(_,i)=>[i,'Company '+i,'CA','Contact: person'+i+'@test.invalid'].join(','))].join('\r\n');
    await p.setInputFiles('#file',{name:'example.csv',mimeType:'text/csv',buffer:Buffer.from(csv)});
    await p.fill('#batchGroup','Demo');await p.click('#preview');
    await p.waitForSelector('#previewRows tr');
    assert.match(await p.innerText('#confirmImport'),/599/);
    await fit('import-'+width);await p.click('#confirmImport');
    await p.waitForSelector('#rows .person-link');await fit('book-'+width);
    assert.equal(await p.locator('#rows tr').count(),50);
    await p.locator('#rows .person-link').first().click();
    await p.fill('#contactName','Sample Buyer');await p.fill('#contactNote','Internal only');await p.click('#saveProfile');
    await p.waitForSelector('.person-link:text("Sample Buyer")');
    await p.fill('#pickCount','2');await p.click('#pickMore');await p.click('#compose');
    await p.waitForSelector('#fields:enabled');
    const recipients=await p.inputValue('#recipients');
    assert.match(recipients,/Sample Buyer/);assert.doesNotMatch(recipients,/Internal only/);
    await p.fill('#subject','Hi {{company}}');await p.fill('#body','Hello {{email}}.');
    await p.fill('#start','2030-01-02T09:00');
    await p.click('#draft');await p.waitForSelector('#notice:text("草稿已保存")');
    await p.click('#newTemplate');await p.fill('#templateName','Template');await p.click('#saveTemplate');
    await p.waitForSelector('#templateNote:text("新模板已保存")');await p.click('#closeTemplates');
    await p.click('#preview');await p.waitForSelector('#proof');
    assert.ok(await p.isDisabled('#schedule'));assert.equal(await p.locator('#people option').count(),2);
    await fit('campaign-'+width);
    await call('/box',{id:site,site,account:'dev@'+site+'.example.invalid',provider:'tencent',purpose:'prospect'});
    await p.reload();await p.waitForSelector('#account:enabled');
    await p.selectOption('#account','dev@'+site+'.example.invalid');await p.click('#preview');await p.waitForSelector('#proof');
    await p.check('#confirm');await p.click('#schedule');
    await p.click('button:text("核对并启用")');await p.waitForSelector('#activation[open]');
    assert.ok(await p.isDisabled('#activate'));await p.check('#readyFirst');await p.click('#activate');
    await p.waitForSelector('[data-action="pause"]');await p.click('[data-action="pause"]');
    await p.waitForSelector('[data-action="resume"]');
    console.log('PASS offline browser CSV, handoff, templates, draft and separate simulated activation',width);
  }
  assert.deepEqual(errors,[]);
 }catch(e){
   console.error(errors,(await p.locator('body').innerText()).slice(-480));throw e;
 }finally{await browser.close();await mf.dispose();}
})().catch(e=>{console.error(e.stack.slice(0,800));process.exitCode=1});
