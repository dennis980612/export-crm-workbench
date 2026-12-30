// No live accounts. Exercise the storage list with shared and unlinked test files.
const {chromium}=require('playwright'),assert=require('node:assert/strict'),path=require('node:path');
const root='https://fixture.invalid';
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_PATH});
 try{
   for(const width of [1440,390,320]){
     const page=await browser.newPage({offline:true,serviceWorkers:'block',viewport:{width,height:width===320?568:900}});
     page.setDefaultTimeout(4000);
     const file={size:350000,source:'报价原图',expires:'',created:'2026-10-08T09:37:45Z'};
     const files=[{...file,name:'PO <sample>.png',id:'first',links:[{kind:'quote',id:3},{kind:'deal',id:7}]},
       {...file,name:'scan.webp',id:'second',links:[]}];
     const state={site:'orbit',bytes:31000000,other:30300000,estimate:35000000,limit:1e10,dbs:[],brands:[],files};
     const warnings=[],posts=[];
     page.on('pageerror',e=>warnings.push(e.message));
     await page.route('**/*',async r=>{
       const {pathname,origin}=new URL(r.request().url());
       if(origin!==root)return r.abort();
       if(pathname==='/api/storage'&&r.request().method()==='POST'){
         const body=r.request().postDataJSON();
         posts.push(body);
         state.files=state.files.filter(f=>!body.ids.includes(f.id));
         return r.fulfill({json:{message:'已删除测试副本'}});
       }
       if(r.request().method()!=='GET')return r.abort();
       if(pathname==='/api/storage')return r.fulfill({json:state});
       const asset={'/storage':'index.html','/storage-assets/app.js':'app.js','/storage-assets/style.css':'style.css'}[pathname];
       return asset?r.fulfill({path:path.join(__dirname,asset)}):r.abort();
     });
     await page.goto(root+'/storage?site=orbit');
     await page.waitForSelector('#rows tr');
     assert.equal(await page.locator('#rows tr').count(),2);
     assert.match(await page.innerText('#room'),/18,929/);
     assert.equal(await page.locator('#rows input:disabled').count(),0);
     await page.selectOption('#filter','linked');
     assert.equal(await page.locator('#rows tr').count(),1);
     assert.equal(await page.locator('#rows sample').count(),0);
     assert(await page.isEnabled('#selectAll'));
     assert.deepEqual(await page.locator('.related-files a').evaluateAll(links=>links.map(a=>a.getAttribute('href'))),
       ['/crm?site=orbit&view=quotes&quote=3&panel=images','/crm?site=orbit&view=deals&deal=7&panel=images']);
     await page.selectOption('#filter','detached');
     assert.equal(await page.locator('#rows tr').count(),1);
     await page.selectOption('#filter','');
     const buttons=page.locator('#rows td:last-child button.danger');
     assert.equal(await buttons.count(),2);
     for(const button of await buttons.all()){
       await button.scrollIntoViewIfNeeded();
       assert.ok(await button.evaluate(b=>{
         const r=b.getBoundingClientRect();
         return r.left>=0&&r.right<=innerWidth&&r.top>=0&&r.bottom<=innerHeight&&b.scrollWidth<=b.clientWidth+1;
       }),'delete button fits '+width);
     }
     assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
     await page.check('#selectAll');
     assert.equal(await page.locator('#rows input:checked').count(),2);
     await page.click('#remove');
     assert.equal(await page.locator('#deleteList li').count(),2);
     assert(await page.isDisabled('#confirmRemove'));
     await page.check('#ackLinks');
     await page.click('#cancelRemove');
     assert.deepEqual(posts,[]);
     await buttons.last().click();
     assert.equal(await page.locator('#deleteList li').count(),1);
     assert.match(await page.innerText('#deleteList'),/scan\.webp/);
     assert(await page.isEnabled('#confirmRemove'));
     await page.click('#cancelRemove');
     await buttons.first().click();
     assert.equal(await page.locator('#deleteList li').count(),1);
     const text=await page.innerText('#deleteList');
     for(const value of ['PO <sample>.png','询盘 #7','报价版本 #3'])assert.ok(text.includes(value),value);
     assert.equal(await page.locator('#deleteList sample').count(),0);
     assert(await page.isDisabled('#confirmRemove'));
     assert.ok(await page.locator('#deleteDialog').evaluate(d=>d.scrollWidth<=d.clientWidth+1));
     await page.check('#ackLinks');
     await page.click('#confirmRemove');
     await page.waitForSelector('#rows tr:only-child');
     assert.match(await page.innerText('#rows'),/scan\.webp/);
     assert.deepEqual(posts.map(p=>[p.site,p.op,p.ids,p.links.first]),[['orbit','remove',['first'],files[0].links]]);
     state.files=files;
     await page.click('#refresh');
     await page.waitForSelector('#rows tr:nth-child(2)');
     await page.check('#selectAll');
     await page.click('#remove');
     assert(await page.isDisabled('#confirmRemove'));
     await page.check('#ackLinks');
     await page.click('#confirmRemove');
     await page.waitForSelector('#empty');
     assert.equal(posts.length,2);
     assert.deepEqual(posts[1].ids,['first','second']);
     assert.deepEqual(posts[1].links.first,files[0].links);
     assert.deepEqual(warnings,[]);
     await page.close();console.log('PASS linked image confirmation, cancel, single and batch deletion, space and filtering',width);
   }
 }finally{await browser.close()}
})().catch(e=>{console.error(e.stack?.slice(0,760));process.exitCode=1});
