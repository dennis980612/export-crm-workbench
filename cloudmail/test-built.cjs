const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),zlib=require('node:zlib'),crypto=require('node:crypto');
const {Miniflare}=require('miniflare');
const read=name=>fs.readFileSync(path.join(__dirname,name),'utf8');
(async()=>{
 const {privateKey,publicKey}=crypto.generateKeyPairSync('rsa',{modulusLength:2048});
 const pub={...publicKey.export({format:'jwk'}),use:'sig',alg:'RS256',kid:'mock'};
 const base='https://private.example.invalid';
 const enc=x=>Buffer.from(JSON.stringify(x)).toString('base64url');
 const env={HOST:'private.example.invalid',OWNER:'test@example.invalid',DEVICE_AUD:'device',OWNER_AUD:'owner',ISSUER:'https://mock.invalid',MAIL_MASTER_V1:crypto.randomBytes(32).toString('base64')};
 const auth=(aud,email)=>{
  const iat=Math.floor(Date.now()/1000);
  const msg=enc({alg:'RS256',kid:'mock'})+'.'+enc({aud,email,iss:env.ISSUER,iat,exp:iat+600});
  return {'cf-access-jwt-assertion':msg+'.'+crypto.sign('RSA-SHA256',Buffer.from(msg),privateKey).toString('base64url')};
 };
 const owner=auth('owner',env.OWNER),device=auth('device'),other=auth('owner','other@example.invalid');
 const mf=new Miniflare({host:'127.0.0.1',port:0,script:read('../core/private.deploy.mjs'),modules:true,compatibilityDate:'2026-01-10',d1Databases:['MAIL_DB','DB','CRM','CMS'],d1Persist:false,r2Buckets:['BACKUPS'],r2Persist:false,bindings:env,
 outboundService:req=>{
  if(new URL(req.url).pathname!=='/cdn-cgi/access/certs')throw Error('blocked external access');
  return new Response(JSON.stringify({keys:[pub]}),{headers:{'Content-Type':'application/json'}});
 }});
 try{
 const db=await mf.getD1Database('MAIL_DB');
 await db.exec(read('schema.sql').trim().replace(/\s+/g,' ').replaceAll('; ',';\n'));
 await db.exec(read('../register/schema.sql').trim().replace(/\s+/g,' ').replaceAll(/; (?=CREATE)/g,';\n'));
 await (await mf.getD1Database('CRM')).exec(read('../crm/schema.sql').trim().replace(/\s+/g,' ').replaceAll('; ',';\n'));
 const workspace=await mf.getD1Database('DB');
 for(const path of ['core/cloud-schema.sql','gsc/schema.sql','business/schema.sql','development/schema.sql']){
   await workspace.exec(read('../'+path).trim().replace(/\s+/g,' ').replaceAll(/; (?=CREATE|INSERT)/g,';\n'));
 }
 const pages=['/','/seo','/mail','/followups','/outreach','/pipeline','/prospects','/campaigns'];
 async function send(p,headers=owner,status=200,opts={}){
  const r=await mf.dispatchFetch(base+p,{...opts,headers});
  const text=await r.text();
  assert.equal(r.status,status,p+' expected '+status+' got '+r.status+' '+text.slice(0,84));
  assert.ok(r.headers.get('X-Robots-Tag')?.includes('noindex'));assert.match(r.headers.get('Cache-Control'),/no-store/);
  return text;
 }
 for(const p of ['/gsc-alerts','/gsc-assets/app.js','/gsc-assets/tools.js','/api/google-tools?site=orbit','/api/gsc-alerts/home','/api/gsc-alerts?site=meadow','/mail-setup','/cloud-mail','/cloud-mail-assets/app.js','/api/cloud-mail?site=orbit','/register','/api/register?site=orbit','/register-assets/style.css','/nav-assets/all.js','/nav-assets/all.css','/nav-assets/mark.svg','/favicon.ico']){
  for(const bad of [{},device,other])await send(p,bad,403);
 }
 for(const site of ['orbit','meadow']){
   const live={...owner,cookie:'__Host-tdlive=yes'};
   for(const headers of [owner,live]){
    const setup=await send('/mail-setup?site='+site,headers);
    assert.ok(setup.includes('/cloud-mail-assets/app.js')&&!setup.includes('mail_setup.js'));
    assert.ok((await send('/cloud-mail?site='+site,headers)).includes('首次同步'));
    assert.deepEqual(JSON.parse(await send('/api/cloud-mail?site='+site,headers)),{accounts:[]});
     const old=await mf.dispatchFetch(base+'/register?site='+site,{headers,redirect:'manual'});
     assert.equal(old.status,302);
     assert.equal(old.headers.get('Location'),'/crm?site='+site+'&view=register');
     assert.ok((await send('/crm?site='+site+'&view=register',headers)).includes('id="registerPane"'));
     assert.deepEqual(JSON.parse(await send('/api/register?site='+site,headers)).rows,[]);
     await send('/api/register',{...headers,origin:'https://untrusted.invalid','content-type':'application/json','x-exportcrm':'1'},403,{method:'POST',body:'{}'});
    await send('/api/mail/setup',headers,410,{method:'POST',body:'{}'});
    await send('/api/cloud-mail',{...headers,origin:'https://untrusted.invalid','content-type':'application/json','x-exportcrm':'1'},403,{method:'POST',body:'{}'});
   }
   const page=await send('/mail?site='+site);
   assert.ok(page.includes('/cloud-mail')&&page.includes('添加邮箱')&&page.includes('/business-assets/app.js'));
   for(const endpoint of ['/api/prospects','/api/business','/api/campaigns','/api/seo','/api/mail-templates']){
     await send(endpoint+'?site='+site);
     await send(endpoint+'?site=beacon',owner,endpoint==='/api/seo'?200:400);
   }
 }
 for(const path of ['/api/site-sync','/sync-assets/ui.js','/sync-assets/ui.css','/api/correspondence','/cloud-mail-assets/compose.js','/cloud-mail-assets/compose.css','/storage','/storage-assets/app.js','/api/storage?site=meadow','/api/storage/file','/api/storage/upload','/api/storage/mail']){
   for(const bad of [{},device,other])await send(path,bad,403);
 }
 assert.ok((await send('/cloud-mail?site=meadow')).includes('id="composeBar"'));
 assert.ok((await send('/cloud-mail-assets/compose.js')).includes('/api/correspondence'));
 for(const asset of ['read.js','pdf-view.js','pdf-view.css','mail-decode.js']){
   await send('/cloud-mail-assets/'+asset,{},403);
   assert.ok((await send('/cloud-mail-assets/'+asset)).length>150);
 }
 for(const path of ['/mail-setup','/cloud-mail','/crm']){
   const r=await mf.dispatchFetch(base+path,{headers:owner});
   const csp=r.headers.get('content-security-policy');
   assert.ok(csp.includes("worker-src 'self'")&&csp.includes("'wasm-unsafe-eval'")&&!csp.includes("'unsafe-eval'"));
   await r.text();
 }
 await send('/api/correspondence?site=beacon&box=bad',owner,400);
 await send('/api/correspondence',{...owner,origin:'https://untrusted.invalid','x-exportcrm':'1','content-type':'application/json'},403,{method:'POST',body:'{}'});
 for(const site of ['orbit','meadow','beacon']){
   const usage=JSON.parse(await send('/api/storage?site='+site));
   assert.equal(usage.site,site);
   assert.equal(usage.dbs.length,4);
   assert.deepEqual(usage.files,[]);
 }
 for(const path of [...pages,'/storage','/gsc-alerts','/crm','/content','/content/','/backups','/backups/','/guide','/mail-setup','/cloud-mail']){
   const page=await send(path);
   const version=page.match(/src="\/nav-assets\/all\.js(\?v=[a-f0-9]{16})"/)?.[1];
   assert.ok(version,path+' missing menu revision');
   for(const file of ['all.js','all.css','mark.svg'])
     assert.equal(page.split('/nav-assets/'+file+version+'"').length,2,path+' missing '+file);
   assert.doesNotMatch(page,/id="(?:quickOpen|jumpSearch|sidebar|growth)"|\/static\/shell\.js/);
 }
 const navigation=await send('/nav-assets/all.js');
 await (await mf.getD1Database('CMS')).exec(read('../core/schema.sql').trim().replace(/\s+/g,' ').replaceAll('; ',';\n'));
 assert.equal(JSON.parse(await send('/api/site-sync')).sites.length,5);
 for(const path of ['/content','/content/'])assert.ok((await send(path)).includes('/sync-assets/ui.js'));
 assert.ok((await send('/sync-assets/ui.js')).includes('/api/site-sync'));
 assert.ok(navigation.includes('/gsc-alerts'));
 const home=await send('/'),seo=await send('/seo');
 assert.ok(home.includes('/static/app.js')&&seo.includes('/static/seo.js'));
 assert.ok(!home.includes('/static/cloud.js')&&!navigation.includes('page=/prospects'));
 for(const path of pages)assert.equal(await send(path),await send(path,{...owner,cookie:'__Host-tdlive=yes'}));
 for(const path of ['/__device/check','/__device/crm?site=orbit','/__device/cloud-transfer','/__device/backups']){
   await send(path,device,403);
   await send(path,owner,404);
 }
 await send('/api/state');await send('/api/sales-overview');await send('/api/seo?site=orbit');
 await send('/api/quote-read',owner,405);
 const js=await send('/static/app.js');
 assert.ok(js.includes('/api/gsc-alerts/home')&&js.includes('/api/site-sync'));
 for(const path of ['/gsc-assets/tools.js','/gsc-assets/tools.css','/api/google-tools?site=orbit'])
   await send(path,owner,404);
 await send('/api/google-tools',{...owner,origin:base,'x-exportcrm':'1','content-type':'application/json'},404,{method:'POST',body:'{}'});
 for(const bad of [{},device,other])await send('/api/seo?site=orbit',bad,403);
 await send('/api/seo',{...owner,origin:'https://untrusted.invalid','x-exportcrm':'1','content-type':'application/json'},403,{method:'POST',body:'{}'});
 assert.ok((await send('/static/seo.js')).includes('/api/seo'));
 for(const site of ['orbit','meadow','beacon']){
   const state=JSON.parse(await send('/api/seo?site='+site));
   assert.equal(state.site,site);
   for(const tool of ['queries','pages','metrics','ideas','ga4'])assert.ok(Object.hasOwn(state.status,tool));
 }
 await send('/__device/activate-search',device,403,{method:'POST',body:'{}'});
 await send('/__device/activate-search',owner,404,{method:'POST',body:'{}'});
 for(const feature of ['tdAllOpen','tdRail','tdMenu','tdCollapse','layout-dashboard'])assert.ok(navigation.includes(feature));
 assert.ok(!navigation.includes('/*TD_ICONS*/'));
 const skin=await send('/nav-assets/all.css');
 for(const style of ['#tdRail','prefers-reduced-motion'])assert.ok(skin.includes(style));
 assert.ok(!skin.includes('.page-crm')&&!skin.includes('container:overview'));
 assert.ok((await send('/crm-assets/style.css')).includes('.page-crm'));
 assert.ok((await send('/static/app.css')).includes('container:overview'));
 for(const [path,type] of [['/favicon.ico','image/x-icon'],['/nav-assets/mark.svg','image/svg+xml']]){
   const response=await mf.dispatchFetch(base+path,{headers:owner});
   assert.equal(response.status,200);
   assert.equal(response.headers.get('content-type'),type);
   const payload=Buffer.from(await response.arrayBuffer());
   assert.equal(payload.equals(fs.readFileSync(__dirname+'/../navigation/'+path.split('/').at(-1))),true);
 }
 assert.ok((await send('/register-assets/style.css')).includes(':host'));
 const guide=await send('/guide');
 assert.ok(guide.includes('GSC')&&guide.includes('云端邮箱')&&guide.includes('内容管理'));
 await send('/api/cloud-mail?site=beacon',owner,400);
 await send('/api/register?site=beacon',owner,400);
 await send('/api/register?site=orbit&site=meadow',owner,400);
 await send('/api/cloud-mail?site=orbit&site=meadow',owner,400);
 await send('/cloud-mail-assets/nav.js',owner,404);
 await send('/static/shell.js',owner,404);
 await send('/static/mail_setup.js',owner,410);
 await (await mf.getWorker()).scheduled({cron:'*/5 * * * *'});
 console.log('PASS owner-only built Worker, rejected unrelated/blank/device identities, both brands, disconnected + connected modes, retired device setup, guide, noindex, scheduler.');
 }finally{await mf.dispose()}
})().catch(e=>{console.error(e.message.slice(0,200),e.stack.split('\n').filter(l=>l.includes(' at ')).slice(0,2));process.exitCode=1});
