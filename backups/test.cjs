// Run with Playwright and a local Chromium. All requests are intercepted.
'use strict';
const {chromium}=require('playwright');
const assert=require('node:assert/strict');
const path=require('node:path');
const host='https://offline.invalid';
const assets={'/backups':'index.html','/backups/app.js':'app.js','/backups/style.css':'style.css'};
const items=['daily/2026-12-28.tdb','monthly/2026-12.tdb','manual/2026-12-28T00-11-22Z.tdb'].map((key,i)=>({
  key,uploaded:'2026-12-28T00:11:2'+i+'Z',size:240123+i,sha256:'c'.repeat(64)
}));
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_PATH,args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
 try{
   const page=await browser.newPage({offline:true,locale:'zh-CN',timezoneId:'Asia/Shanghai',serviceWorkers:'block'});
   page.setDefaultTimeout(3000);
   const errors=[];
   let data={items,bytes:720372,pending:null},status=200,posts=0;
   page.on('pageerror',e=>errors.push(e.message));
   await page.route('**/*',async r=>{
     const req=r.request(),url=new URL(req.url());
     if(url.origin!==host){errors.push('external');return r.abort();}
     if(assets[url.pathname])return r.fulfill({path:path.join(__dirname,assets[url.pathname]),headers:{'Content-Security-Policy':"default-src 'self';base-uri 'none';object-src 'none';frame-ancestors 'none'"},contentType:(url.pathname.endsWith('.js')?'text/javascript':url.pathname.endsWith('.css')?'text/css':'text/html')+'; charset=utf-8'});
     if(url.pathname==='/api/backups'&&req.method()==='GET')return r.fulfill({json:data,status});
     if(url.pathname==='/api/backups/request'&&req.method()==='POST'){
       posts++;
       assert.equal(req.headers()['x-exportcrm'],'1');
       assert.deepEqual(req.postDataJSON(),{});
       data.pending='2026-12-28T00:15:00Z';
       return r.fulfill({json:{ok:true}});
     }
     errors.push('unexpected request '+url.pathname);
     return r.abort();
   });
   for(const width of [1440,1024,931,930,600,390,320]){
     await page.setViewportSize({width,height:900});
     await page.goto(host+'/backups');
     await page.waitForSelector('#rows a');
     assert.equal(await page.locator('body > header').count(),0);
     assert.equal(await page.locator('#rows a').count(),3);
     assert.equal(await page.locator('#rows a').first().getAttribute('href'),'/api/backups/download?key=manual%2F2026-12-28T00-11-22Z.tdb');
     assert.match(await page.innerText('#latest'),/08:11:22/);
     assert.equal(await page.innerText('#used'),'720.37 KB');
     assert.match(await page.getAttribute('meta[name=robots]','content'),/noindex/);
     assert.equal(await page.locator('input,form,script:not([src]),style,[style]').count(),0);
     if(process.env.SNAPSHOTS&&[1440,390].includes(width))await page.screenshot({path:path.join(__dirname,'preview-'+width+'.png'),fullPage:true});
     await page.locator('#rows summary').first().click();
     assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'overflow '+width);
   }
   await page.evaluate(()=>{const b=document.querySelector('#request');b.click();b.click();});
   await page.waitForFunction(()=>document.querySelector('#request').textContent==='云端处理中');
   assert.equal(posts,1);
   assert.ok(await page.isDisabled('#request'));
   assert.ok(await page.isVisible('#notice'));
   data.pending=null;
   data.bytes=8e9;
   await page.click('#refresh');
   await page.waitForSelector('#warning');
   assert.ok(await page.isEnabled('#request'));
   data={items:[],bytes:0,pending:null};
   await page.click('#refresh');
   await page.waitForSelector('#empty');
   assert.ok(await page.isHidden('#warning'));
   status=403;
   await page.click('#refresh');
   await page.waitForSelector('#notice.error');
   assert.match(await page.innerText('#notice'),/重新登录/);
   assert.ok(await page.isDisabled('#request'));
   assert.deepEqual(errors,[]);
   console.log('PASS offline R2 UI: 7 widths, list, encrypted link, duplicate guard, quota warning, empty, expired login');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
