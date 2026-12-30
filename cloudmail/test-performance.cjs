// Offline synthetic benchmark. All browser requests terminate at this in-memory Worker.
const assert=require('node:assert/strict'),fs=require('node:fs'),crypto=require('node:crypto');
const {build}=require('esbuild'),{Miniflare}=require('miniflare'),{chromium}=require('playwright');
(async()=>{
  const base='https://mail.example.invalid',site='orbit',box=crypto.randomUUID();
  const {outputFiles}=await build({
    stdin:{resolveDir:__dirname,contents:`
      import {cloudMail} from "./route.mjs";
      import {correspondence} from "./correspondence.mjs";
      export default {async fetch(req,env){
        const u=new URL(req.url),safe={"cache-control":"no-store"};
        if(req.method==='POST'&&u.pathname==='/api/correspondence'){
          const copy=req.clone();
          const data=copy.headers.get('content-type').startsWith('multipart/')?JSON.parse((await copy.formData()).get('data')):await copy.json();
          if(['draft','draft-files'].includes(data.op))return correspondence(req,u,env,safe,r=>r.arrayBuffer());
        }
        if(req.method!=="GET")return new Response("Forbidden",{status:405});
        return await cloudMail(req,u,env,safe)||await correspondence(req,u,env,safe)||new Response("",{status:404});
      }}`.replace(/\n/g,' ')},
    format:'esm',bundle:true,write:false,loader:{'.html':'text','.css':'text','.js':'text'},external:['cloudflare:sockets']
  });
  const worker=new Miniflare({host:'127.0.0.1',port:0,cf:false,modules:true,script:outputFiles[0].text,
    compatibilityDate:'2026-01-10',d1Databases:['MAIL_DB'],d1Persist:false,r2Buckets:['BACKUPS'],r2Persist:false,
    bindings:{MAIL_MASTER_V1:crypto.randomBytes(32).toString('base64')},outboundService:()=>{throw Error('Network disabled')}});
  let browser;
  try{
    const db=await worker.getD1Database('MAIL_DB');
    await db.exec(fs.readFileSync(__dirname+'/schema.sql','utf8').trim().replace(/\s+/g,' ').replaceAll('; ',';\n'));
    await db.prepare("INSERT INTO mail_accounts(id,site,account,provider,purpose,sealed,started,updated) VALUES(?,?,'staff@sample.invalid','tencent','customer','dummy',1,'v1')").bind(box,site).run();
    const jobs=[db.prepare("INSERT INTO mail_signatures VALUES(?,?)").bind(box,'Sales Team')];
    for(let i=0;i<60;i++)jobs.push(db.prepare("INSERT INTO mail_headers VALUES(?,'inbox',?,'2030-01-01','Product enquiry '||?,'client@example.invalid','staff@sample.invalid',?,1)").bind(box,i+1,i,'<'+i+'@sample.invalid>'));
    for(let i=0;i<150;i++){
      const mail={to:['client@example.invalid'],cc:[],bcc:[],subject:'Pricing '+i,body:'A'.repeat(4096),parent:'',files:[]};
      jobs.push(db.prepare("INSERT INTO mail_outbox(id,box,site,version,mid,content,created,changed,status) VALUES(?,?,?,'v1',?,?,1000,?,?)")
        .bind(crypto.randomUUID(),box,site,'<sent'+i+'@sample.invalid>',JSON.stringify(mail),Date.UTC(2026,11,26)+i,i<50?'draft':'accepted'));
    }
    for(let i=0;i<jobs.length;i+=40)await db.batch(jobs.slice(i,i+40));
    browser=await chromium.launch({executablePath:process.env.BROWSER_PATH,args:['--host-resolver-rules=MAP * ~NOTFOUND']});
    const p=await browser.newPage({serviceWorkers:'block'});
    const stats=[],errors=[];
    let failRead=false,saves=0;
    p.setDefaultTimeout(5000);
    p.on('pageerror',e=>errors.push(e.message));
    await p.route('**/*',async route=>{
      const req=route.request(),url=new URL(req.url());
      if(url.origin!==base)return route.abort();
      if(url.pathname==='/api/cloud-mail'&&failRead){
        failRead=false;return route.fulfill({status:503,json:{error:'模拟邮箱加载中断'}});
      }
      if(url.pathname==='/api/correspondence'&&req.method()==='POST'){
        if(saves){
          const h={...req.headers(),origin:base};delete h['content-length'];
          const response=await worker.dispatchFetch(url.href,{method:'POST',headers:h,body:req.postDataBuffer()});
          return route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:Buffer.from(await response.arrayBuffer())});
        }
        const body=req.postDataJSON();
        assert.equal(body.op,'draft');assert.equal(body.box,box);
        assert.equal(body.mail.body,'Offline test message');saves++;
        return route.fulfill({json:{id:crypto.randomUUID(),changed:Date.now()}});
      }
      if(url.pathname==='/api/storage/mail'){
        const form=new FormData();
        form.append('detail',JSON.stringify({text:'plain mail',cc:[],replyTo:['sample@example.invalid'],toList:[]}));
        const r=new Response(form);
        return route.fulfill({status:200,contentType:r.headers.get('content-type'),body:Buffer.from(await r.arrayBuffer())});
      }
      if(req.method()!=='GET')return route.abort();
      const response=await worker.dispatchFetch(url.href);
      const body=Buffer.from(await response.arrayBuffer());
      if(url.pathname.startsWith('/api/'))stats.push({path:url.pathname,size:body.length});
      return route.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body});
    });
    await p.goto(base+'/cloud-mail?site='+site);
    await p.locator('#letters details').first().waitFor({state:'attached'});
    const metrics={inboxRequests:stats.length,initialNodes:await p.locator('#letters *').count()};
    assert.equal(metrics.inboxRequests,1);
    assert.equal(metrics.initialNodes,180);
    await p.evaluate(()=>window.firstRow=document.querySelector('#letters details'));
    await p.locator('#letters summary').first().click();
    await p.locator('#letters .mailText').waitFor();
    await p.locator('#more').click();
    await p.waitForFunction(()=>document.querySelectorAll('#letters details').length===60);
    metrics.retained=await p.evaluate(()=>firstRow===document.querySelector('#letters details'));
    assert.equal(metrics.retained,true);
    assert.equal(await p.locator('#letters details[open] .mailText').textContent(),'plain mail');
    await p.locator('#letters summary').first().click();
    await p.locator('#letters .mailText').waitFor({state:'detached'});
    const modal=p.locator('#tdCompose');
    const open=async(label,selector)=>{
      stats.length=0;
      await p.locator('#composeBar').getByText(label,{exact:true}).click();
      await modal.locator(selector).first().waitFor();
      return stats.reduce((s,r)=>s+r.size,0);
    };
    const close=()=>modal.getByText('关闭',{exact:true}).click();
    metrics.writeBytes=await open('写邮件','#mc-body');
    assert.ok(metrics.writeBytes<100);
    await p.locator('#mc-body').fill('Offline test message');
    await p.locator('#mc-body').press('Control+s');
    await modal.getByText('已保存文字草稿。',{exact:true}).waitFor();
    assert.equal(saves,1);
    await close();
    metrics.historyBytes=await open('发件记录','.mc-actions');
    metrics.historyNodes=await modal.locator('*').count();
    assert.ok(metrics.historyBytes<25000&&metrics.historyNodes<1000);
    assert.equal(await modal.locator('.mc-summary').count(),0);
    await modal.getByText('详情',{exact:true}).first().click();
    await modal.locator('.mc-summary p').first().waitFor();
    assert.equal((await modal.locator('.mc-summary p').first().textContent()).length,4096);
    assert.equal(stats.length,2);
    await close();
    metrics.draftBytes=await open('草稿箱','.mc-actions');
    assert.ok(metrics.draftBytes<12000);
    assert.equal(await modal.locator('.mc-list>div small').first().textContent(),'更新于 2026-12-26 08:00 北京时间');
    await modal.getByText('编辑',{exact:true}).first().click();
    assert.equal((await modal.locator('#mc-body').inputValue()).length,4096);
    assert.equal(stats.length,2);
    await close();
    await p.locator('#search').fill('enquiry 42');
    await p.waitForFunction(()=>document.querySelectorAll('#letters details').length===1);
    assert.match(await p.locator('#letters summary').innerText(),/enquiry 42/);
    const other=crypto.randomUUID();
    await db.prepare("INSERT INTO mail_accounts(id,site,account,provider,purpose,sealed,started,updated) VALUES(?,?,'other@sample.invalid','tencent','customer','dummy',1,'v1')").bind(other,site).run();
    await p.locator('#refresh').click();
    await p.locator('#box option[value="'+other+'"]').waitFor({state:'attached'});
    await p.setViewportSize({width:390,height:760});
    failRead=true;
    await p.locator('#box').selectOption(other);
    await p.locator('#retry').click();
    await p.locator('#box').waitFor();
    assert.equal(await p.locator('#box').inputValue(),other);
    assert.equal(new URL(p.url()).searchParams.get('id'),other);
    assert.equal(await p.locator('#letters details').count(),0);
    await open('写邮件','#mc-body');
    assert.match(await modal.locator('.mc-sender').innerText(),/other@sample.invalid/);
    assert.ok(await modal.evaluate(e=>e.scrollWidth<=e.clientWidth+1));
    await close();
    failRead=true;
    await p.reload();
    await p.locator('#retry').click();
    await p.locator('#box').waitFor();
    assert.equal(await p.locator('#box').inputValue(),other);
    await db.prepare('DELETE FROM mail_accounts WHERE id=?').bind(other).run();
    await p.locator('#refresh').click();
    await p.locator('#retry').click();
    await p.waitForFunction(id=>document.querySelector('#box').value===id,box);
    assert.match(await p.locator('#status').innerText(),/目标邮箱已不存在/);
    await open('写邮件','#mc-body');
    await modal.locator('#mc-subject').fill('Scheduled draft');
    await modal.locator('#mc-body').fill('Review before sending');
    await modal.locator('input[type=file]').setInputFiles({name:'报价.pdf',mimeType:'application/pdf',buffer:Buffer.from('test-file')});
    await modal.locator('.mc-timing input[type=checkbox]').check();
    const at=await modal.locator('[type=datetime-local]').inputValue();
    await modal.locator('#mc-save').click();
    await modal.getByText(/已保存文字草稿及 1 个附件/).waitFor();
    await close();
    await p.reload();await p.locator('#mcWrite').waitFor();
    await open('草稿箱','.mc-actions');
    await modal.getByText('编辑',{exact:true}).first().click();
    await modal.getByText('报价.pdf',{exact:true}).waitFor();
    assert.equal(await modal.locator('#mc-body').inputValue(),'Review before sending');
    assert.ok(await modal.locator('.mc-timing input[type=checkbox]').isChecked());
    assert.equal(await modal.locator('[type=datetime-local]').inputValue(),at);
    assert.equal((await db.prepare("SELECT count(*) AS n FROM mail_outbox WHERE status='scheduled'").first()).n,0);
    await close();
    console.log('PASS save, reload and restore attachment and planned time without activation');
    assert.deepEqual(errors,[]);
    console.log(JSON.stringify(metrics));
  }finally{
    await browser?.close();
    await worker.dispose();
  }
})().catch(e=>{console.error(e);process.exitCode=1;});
