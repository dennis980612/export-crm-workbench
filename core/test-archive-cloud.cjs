// Four isolated D1 stores and a temporary R2 bucket. No cloud accounts or real keys.
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const crypto=require('node:crypto'),vm=require('node:vm'),zlib=require('node:zlib');
const {DatabaseSync}=require('node:sqlite');
const {execFileSync}=require('node:child_process');
const {Miniflare}=require('miniflare'),{build}=require('esbuild');
const file=name=>fs.readFileSync(path.join(__dirname,name),'utf8');
const base='https://fixture.invalid',api='/api/backups';
const master=crypto.randomBytes(32),secret=crypto.randomBytes(32);
const names=['DB','CMS','CRM','MAIL_DB'];
const python=process.env.PYTHON||(process.platform==='win32'?'python':'python3');
function seal(key,plain,context){
  const iv=crypto.randomBytes(12),aes=crypto.createCipheriv('aes-256-gcm',key,iv);
  aes.setAAD(Buffer.from(context));
  return Buffer.concat([iv,aes.update(plain),aes.final(),aes.getAuthTag()]);
}
async function restore(html,bytes,key){
  const fields={go:{},msg:{},dataFile:{files:[new Blob([bytes])]},keyFile:{files:[new Blob([key])]}};
  let saved,filename;
  const document={getElementById:id=>fields[id],createElement:name=>{
    assert.equal(name,'a');return {click(){filename=this.download;}};
  }};
  assert.match(html,/connect-src 'none'/);
  const script=html.match(/<script>([\s\S]*?)<\/script>/)[1];
  vm.runInNewContext(script,{document,Blob,Response,DecompressionStream,TextDecoder,crypto:crypto.webcrypto,
    URL:{createObjectURL(blob){saved=blob;return 'blob:fixture';},revokeObjectURL(){}},setTimeout(){}});
  await fields.go.onclick();
  if(!filename){assert.match(fields.msg.textContent,/失败/);return null;}
  assert.match(fields.msg.textContent,/通过/);
  return {filename,bytes:Buffer.from(await saved.arrayBuffer())};
}
function checkSQL(name,sql){
  const db=new DatabaseSync(':memory:');
  try{
    db.exec('PRAGMA foreign_keys=ON;BEGIN;\n'+sql+'\nCOMMIT;');
    assert.deepEqual(db.prepare('PRAGMA foreign_key_check').all(),[]);
    assert.equal(db.prepare('PRAGMA integrity_check').get().integrity_check,'ok');
    const record=db.prepare('SELECT * FROM fixture').get();
    assert.equal(record.title,name+" fixture-private ' 测试\nline;");
    assert.deepEqual([...record.raw],[0,1,127,255]);assert.equal(record.optional,null);
    assert.equal(db.prepare("SELECT count(*) n FROM sqlite_schema WHERE name='_internal'").get().n,0);
    if(name==='DB'){
      const plan=db.prepare('SELECT * FROM dev_campaigns').get();
      assert.equal(plan.state,'archived');assert.equal(plan.approved+plan.follow_approved,0);
      assert.equal(plan.lease,'');assert.equal(plan.held_until,0);
      assert.equal(db.prepare('SELECT count(*) n FROM dev_do_not_contact').get().n,1);
      assert.equal(db.prepare('SELECT count(*) n FROM dev_deliveries').get().n,1);
    }
    if(name==='CMS'){
      const doc=db.prepare('SELECT * FROM content').get();
      assert.equal(doc.approval,null);assert.equal(doc.expires,null);assert.equal(doc.draft,'{"title":"test"}');
    }
    if(name==='CRM'){
      assert.equal(db.prepare('SELECT role FROM crm_deal_contacts').get().role,'technical');
      assert.equal(db.prepare('SELECT thread_id FROM crm_deal_threads').get().thread_id,'a'.repeat(64));
    }
    if(name==='MAIL_DB'){
      assert.equal(db.prepare('SELECT count(*) n FROM mail_trash').get().n,1);
      db.exec('DELETE FROM mail_accounts');
      for(const table of ['mail_headers','mail_facts','mail_edits','mail_trash'])assert.equal(db.prepare('SELECT count(*) n FROM '+table).get().n,0);
    }
  }finally{db.close();}
}

async function browserUI(send,count){
  const {chromium}=require('playwright');
  const browser=await chromium.launch({executablePath:process.env.CHROME_BIN,headless:true,
    args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND','--no-proxy-server']});
  try{
    const p=await browser.newPage({serviceWorkers:'block',acceptDownloads:true});
    p.setDefaultTimeout(3500);
    const errors=[];p.on('pageerror',e=>errors.push(e.message));
    await p.route('**/*',async r=>{
      const req=r.request(),url=new URL(req.url());
      if(url.origin!==base){errors.push(url.origin);return r.abort();}
      const res=await send(url.pathname+url.search,{method:req.method(),headers:req.headers(),body:req.postData()||undefined});
      return r.fulfill({status:res.status,headers:Object.fromEntries(res.headers),body:Buffer.from(await res.arrayBuffer())});
    });
    for(const width of [1440,390]){
      await p.setViewportSize({width,height:860});
      await p.goto(base+'/backups');
      await p.waitForSelector('#request:enabled');
      assert.equal(await p.locator('#dbStatus div').count(),4);
      assert.equal(await p.locator('#rows tr').count(),count);
      assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'overflow '+width);
      assert.match(await p.innerText('#rows'),/历史 50/);
    }
    await p.setViewportSize({width:1440,height:860});await p.reload();
    p.once('dialog',d=>d.accept());
    const downloaded=p.waitForEvent('download');
    await p.click('#exportKey');
    const item=await downloaded;
    assert.match(item.suggestedFilename(),/\.tdkey$/);
    assert.equal(fs.readFileSync(await item.path()).length,40);
    await p.click('#request');await p.waitForSelector('#request:text("云端处理中")');
    assert.deepEqual(errors,[]);
    console.log('PASS desktop and mobile UI, offline key download and manual request');
  }finally{await browser.close();}
}

(async()=>{
  const code=`
    import {archiveTick} from './archives.mjs';
    import {backups} from './backups.mjs';
    export default {async fetch(req,env){
      const url=new URL(req.url);
      if(url.pathname==='/tick'){
        if(url.search==='?missing')env={...env,ARCHIVE_MASTER_V1:''};
        if(url.search==='?broken')env={...env,ARCHIVE_MASTER_V1:'invalid'};
        await archiveTick(env);
        return Response.json({});
      }
      return backups(req,url,env,{'X-Robots-Tag':'noindex','Cache-Control':'no-store'});
    }}`;
  const compiled=await build({stdin:{contents:code,resolveDir:__dirname},format:'esm',bundle:true,write:false,loader:{'.js':'text','.html':'text','.css':'text'}});
  const mf=new Miniflare({host:'127.0.0.1',port:0,modules:true,script:compiled.outputFiles[0].text,
    compatibilityDate:'2026-01-10',d1Databases:names,d1Persist:false,r2Buckets:['BACKUPS'],r2Persist:false,
    bindings:{ARCHIVE_MASTER_V1:master.toString('base64')},outboundService:()=>{throw Error('offline')}});
  const send=(route,opts)=>mf.dispatchFetch(base+route,opts);
  const write=(suffix,headers={})=>send(api+suffix,{method:'POST',headers:{Origin:base,'X-ExportCRM':'1','Content-Type':'application/json',...headers},body:'{}'});
  const tick=async(suffix='')=>assert.equal((await send('/tick'+suffix)).status,200);
  const download=key=>send(api+'/download?key='+encodeURIComponent(key));
  const list=async()=>{
    const r=await send(api);
    assert.equal(r.status,200);assert.equal(r.headers.get('cache-control'),'no-store');
    const text=await r.text();
    assert.ok([master,secret].every(b=>!text.includes(b.toString('base64'))));
    assert.doesNotMatch(text,/fixture-private|unrelated|control\/request/);
    return JSON.parse(text);
  };
  try{
    const bucket=await mf.getR2Bucket('BACKUPS');
    const stores={};
    for(const name of names){
      const db=stores[name]=await mf.getD1Database(name);
      await db.exec('CREATE TABLE fixture (title TEXT,raw BLOB,optional INTEGER);\nCREATE TABLE _internal (x TEXT);');
      await db.prepare("INSERT INTO fixture VALUES(?,X'00017fff',NULL)").bind(name+" fixture-private ' 测试\nline;").run();
    }
    const {DB,CMS,CRM,MAIL_DB}=stores;
    for(const [db,schema] of [[DB,'cloud-schema.sql'],[DB,'../development/schema.sql'],[DB,'../gsc/schema.sql'],
      [CMS,'schema.sql'],[CRM,'../crm/schema.sql'],[MAIL_DB,'../cloudmail/schema.sql'],[MAIL_DB,'../register/schema.sql']]){
      await db.exec(file(schema).trim().replace(/\s+/g,' ').replaceAll(/; (?=CREATE|INSERT|UPDATE)/g,';\n'));
    }
    const sealed=seal(master,secret.toString('base64'),'desk/v1/desktop-recovery').toString('base64');
    await DB.prepare("INSERT INTO desk_vault(purpose,sealed) VALUES('desktop-recovery',?)").bind(sealed).run();
    await DB.prepare("INSERT INTO dev_campaigns(id,site,account,subject,body,start,end_time,spacing,daily_cap,state,created,approved,follow_approved,lease,held_until) "+
      "VALUES('one','orbit','a@example.invalid','subject','body','future','late',1,20,'active','now',1,1,'lease',30)").run();
    await DB.prepare("INSERT INTO dev_deliveries(campaign,email,name,company,due,mid) VALUES('one','a@example.invalid','demo','demo','future','mid')").run();
    await DB.prepare("INSERT INTO dev_do_not_contact VALUES('b@example.invalid','now')").run();
    await CMS.prepare("INSERT INTO content(site,id,kind,path,route,source,state,title,draft,approval,expires) VALUES('meadow','a','article','/a/','/a','desk','draft','test',?,'pending',100)").bind('{"title":"test"}').run();
    await CRM.prepare("INSERT INTO crm_customers VALUES(1,'orbit','now','Test','','test@example.invalid','','','','A')").run();
    await CRM.prepare("INSERT INTO crm_deals VALUES(2,'orbit','now',1,'Test','new','now','mail','','','','{}')").run();
    await CRM.prepare("INSERT INTO crm_deal_contacts VALUES('orbit',2,1,'technical')").run();
    await CRM.prepare("INSERT INTO crm_deal_threads VALUES('orbit',2,?)").bind('a'.repeat(64)).run();
    await MAIL_DB.prepare("INSERT INTO mail_accounts(id,site,account,provider,purpose,sealed,updated) VALUES('a','orbit','user@example.invalid','tencent','customer','mock','today')").run();
    await MAIL_DB.prepare("INSERT INTO mail_headers VALUES('a','inbox',1,'now','test','sender','recipient','mid',1)").run();
    await MAIL_DB.prepare("INSERT INTO mail_facts VALUES('a','inbox',1,'orbit','contact','{}','',10)").run();
    await MAIL_DB.prepare("INSERT INTO mail_edits VALUES('orbit','contact','{}',1)").run();
    await MAIL_DB.prepare("INSERT INTO mail_trash VALUES('orbit','a','inbox',1,'batch','lead','now')").run();
    for(const key of ['control/request','unrelated','history/desktop-51.zip','cloud/manual/OTHER-2040.tdc','../file']){
      if(key!=='../file')await bucket.put(key,'not visible');
      assert.equal((await download(key)).status,400);
    }
    assert.equal((await send(api+'/download?key=daily/2026-01-01.tdb&key=unrelated')).status,400);
    assert.equal((await download('daily/2001-02-03.tdb')).status,404);
    assert.equal((await write('/request',{Origin:'https://other.invalid'})).status,403);
    assert.equal((await write('/request',{'X-ExportCRM':''})).status,403);
    assert.equal((await write('/recovery')).status,403);
    assert.equal((await write('/recovery',{'X-Offline-Export':'confirmed',Origin:'https://other.invalid'})).status,403);
    assert.equal((await send(api+'/recovery')).status,403);
    const exported=await write('/recovery',{'X-Offline-Export':'confirmed'});
    assert.equal(exported.status,200);assert.match(exported.headers.get('content-disposition'),/\.tdkey/);
    const key=Buffer.from(await exported.arrayBuffer());
    assert.ok(key.equals(Buffer.concat([Buffer.from('TDKEY01\n'),secret])));
    const tool=await send(api+'/restore-tool');assert.match(tool.headers.get('content-disposition'),/\.html/);
    const html=await tool.text();
    for(const p of ['/backups','/backups/app.js','/backups/style.css']){
      const r=await send(p);assert.equal(r.status,200);assert.ok((await r.text()).length>100);
      assert.equal((await (await send(p,{method:'HEAD'})).text()).length,0);
    }
    await bucket.put('history/desktop-50.zip','offline-history');
    const legacyMagic=Buffer.from('TDESK01\n'),sample=execFileSync(python,['-B','-c',
      'import sqlite3,sys; db=sqlite3.connect(":memory:"); db.executescript("create table example(x); insert into example values (42);"); sys.stdout.buffer.write(db.serialize())']);
    const legacy=Buffer.concat([legacyMagic,seal(secret,zlib.deflateSync(sample),legacyMagic)]);
    await bucket.put('daily/2026-12-01.tdb',legacy);
    assert.equal(await (await download('history/desktop-50.zip')).text(),'offline-history');
    const old=await restore(html,await (await download('daily/2026-12-01.tdb')).arrayBuffer(),key);
    assert.match(old.filename,/\.sqlite3$/);assert.ok(old.bytes.equals(sample));
    execFileSync(python,['-B','-c','import sqlite3,sys; db=sqlite3.connect(":memory:"); db.deserialize(sys.stdin.buffer.read()); assert db.execute("select x from example").fetchone()==(42,)'],{input:old.bytes});
    console.log('PASS filtered historical downloads, legacy decrypt, origin and explicit export checks');
    await tick('?missing');assert.equal((await list()).items.length,2);
    await tick('?broken');
    const failed=await list();assert.ok(failed.databases.some(d=>d.issue));assert.equal(failed.items.length,2);
    await DB.prepare('UPDATE desk_archives SET due=0').run();
    for(let i=0;i<4;i++)await tick();
    const first=await list();
    assert.equal(first.pending,false,JSON.stringify(first.databases));
    assert.ok(first.databases.every(d=>d.finished&&!d.issue),JSON.stringify(first.databases));
    assert.equal(first.items.length,10);
    await tick();assert.equal((await list()).items.length,10);
    for(const name of names){
      const item=first.items.find(o=>o.key.startsWith('cloud/daily/'+name+'-'));
      const r=await download(item.key);
      assert.equal(r.status,200);assert.match(r.headers.get('content-disposition'),/\.tdc/);
      const data=Buffer.from(await r.arrayBuffer());
      assert.equal(data.length,item.size);assert.equal(crypto.createHash('sha256').update(data).digest('hex'),item.sha256);
      assert.ok(!data.includes('fixture-private')&&!data.includes(secret));
      const restored=await restore(html,data,key);
      assert.equal(restored.filename,'ExportCRM-'+name+'-restore.sql');
      checkSQL(name,restored.bytes.toString('utf8'));
      assert.equal(await restore(html,data,Buffer.concat([key.subarray(0,8),crypto.randomBytes(32)])),null);
      console.log('PASS offline SQL restoration, FK and isolated data',name);
    }
    assert.equal((await write('/request')).status,200);assert.ok((await list()).pending);
    await Promise.all([tick(),tick(),tick(),tick()]);
    const final=await list();
    assert.equal(final.pending,false);
    assert.equal(final.items.filter(o=>o.key.startsWith('cloud/manual/')).length,4);
    assert.equal(final.items.filter(o=>o.key.startsWith('cloud/monthly/')).length,4);
    assert.equal(await (await download('history/desktop-50.zip')).text(),'offline-history');
    assert.equal((await DB.prepare('SELECT state FROM dev_campaigns').first()).state,'active');
    console.log('PASS scheduled, concurrent manual, R2 readback, unchanged source and independent historical objects');
    if(process.env.CHROME_BIN)await browserUI(send,final.items.length);
    for(const [kind,count] of [['daily',30],['monthly',12],['manual',20]]){
      for(let i=0;i<count;i++){
        const stamp=String(1980+i)+(kind==='monthly'?'-01':kind==='daily'?'-01-01':'-01-01T00-00-00.000Z');
        await bucket.put('cloud/'+kind+'/CRM-'+stamp+'.tdc','prior');
      }
    }
    const month=final.items.find(o=>o.key.startsWith('cloud/monthly/CRM-')).key;
    await bucket.delete(month);
    await DB.prepare("UPDATE desk_archives SET due=CASE WHEN name='CRM' THEN 1 ELSE ? END").bind(Date.now()+3600000).run();
    await tick();
    await DB.prepare("UPDATE desk_archives SET due=0 WHERE name='CRM'").run();
    await tick();
    const retained=(await list()).items;
    for(const [kind,count] of [['daily',30],['monthly',12],['manual',20]]){
      const rows=retained.filter(o=>o.key.startsWith('cloud/'+kind+'/CRM-'));
      assert.equal(rows.length,count);assert.ok(!rows.some(o=>o.key.includes('1980')));
    }
    assert.equal(retained.filter(o=>o.key.startsWith('cloud/daily/DB-')).length,1);
    console.log('PASS independent 30 / 12 / 20 retention per database');
  }finally{await mf.dispose();}
})().catch(e=>{console.error(e.stack?.slice(0,1100));process.exitCode=1});
