const {strict:assert}=require('node:assert');
module.exports=async({mf,auth,origin,p,open,errors})=>{
 const paths=['/','/seo','/crm','/operations','/content','/mail','/pipeline','/outreach','/followups','/cloud-mail','/mail-setup','/backups','/models','/assistant','/guide','/storage','/prospects','/campaigns','/gsc-alerts'];
 const asset=new Set(),noStore=r=>assert.match(r.headers.get('cache-control'),/no-store/);
 const get=(path,headers=auth)=>mf.dispatchFetch(origin+path,{headers});
 let rev;
 for(const path of paths){
   const r=await get(path+'?site=meadow');assert.equal(r.status,200,path);noStore(r);
   const html=await r.text();
   assert.doesNotMatch(html,/<body[^>]*>\s*(?:<div id="tdStartup"[^]*?<\/div>)?\s*<header|id="(sidebar|toggleNav|jumpSearch|growth|quickOpen)"|<dialog[^>]+id="jump"|static\/shell\.js/,path);
   const urls=[...html.matchAll(/(?:src|href)="(\/[^" ]+\.(?:css|js|svg)(?:\?[^"]*)?)"/g)].map(m=>m[1]);
   assert.ok(urls.length>=3,path);
   for(const url of urls){
     const stamp=new URL(url,origin).search;
     assert.match(stamp,/^\?v=[0-9a-f]{16}$/,url);
     rev||=stamp;assert.equal(stamp,rev);asset.add(url);
   }
 }
 for(const [entry,files] of Object.entries({
   '/cloud-mail-assets/app.js':['mail-crm.js','read.js','pdf-view.js'],
   '/cloud-mail-assets/read.js':['mail-decode.js'],
   '/crm-assets/app.js':['reader.js','quote-export.js','read.js'],
   '/crm-assets/quote-export.js':['compose.js','compose.css']
 })){
   const code=await (await get(entry+rev)).text();
   for(const file of files){
     const path='/'+(['reader.js','quote-export.js'].includes(file)?'crm':'cloud-mail')+'-assets/'+file;
     assert.ok(code.includes(path+rev),entry+' missing '+path+rev);
     asset.add(path+rev);
   }
 }
 for(const url of asset){
   const r=await get(url);assert.equal(r.status,200,url);
   assert.match(r.headers.get('cache-control'),/^private, max-age=3600, immutable$/,url);
   assert.ok((await r.arrayBuffer()).byteLength>10);
 }
 for(const path of ['/nav-assets/all.js','/static/app.css','/crm-assets/app.js','/crm-assets/reader.js','/cloud-mail-assets/mail-decode.js']){
   noStore(await get(path));noStore(await get(path+'?v=old'));
   const noAuth=await get(path+rev,{});assert.equal(noAuth.status,403);noStore(noAuth);
 }
 for(const path of ['/?site=meadow','/api/crm?site=meadow','/api/cloud-mail?site=orbit','/guide'+rev,'/api/state'+rev])noStore(await get(path));
 await open('/?site=meadow');await p.waitForSelector('#tdTools #sync');
 assert.equal(await p.locator('#sync').count(),1);
 await p.keyboard.press('Control+k');await p.fill('#tdAllSearch','PI');
 await p.press('#tdAllSearch','Enter');await p.waitForSelector('#views [data-view="quotes"][aria-pressed=true]');
 assert.equal(await p.inputValue('#site'),'meadow');
 await open('/guide?site=meadow');await p.fill('#guideSearch','报价');await p.waitForSelector('#chapters a:visible');
 assert.equal(await p.locator('body>header').count(),0);
 assert.deepEqual(errors,[]);
 console.log('PASS',paths.length,'private pages',asset.size,'revisioned code/style/icon resources, unversioned and data requests no-store, authentication, sync, Ctrl+K, guide');
}
