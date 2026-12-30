// Offline acceptance only. Generated invoice, synthetic mail, isolated Miniflare D1 and R2.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {Miniflare}=require('miniflare'),{chromium}=require('playwright');
const read=file=>fs.readFileSync(path.resolve(__dirname,'..',file),'utf8');
const origin='https://private.example.invalid',site='meadow',id=crypto.randomUUID(),mid='<q69@sample.invalid>',uid=73;
const account='sales@example.invalid',buyer='buyer@example.invalid',name='Q-69.pdf';
const item={site,box:id,folder:'inbox',uid,mid};
const scanItem={...item,uid:72,mid:'<scan69@sample.invalid>'};
const bytes=s=>Buffer.from(s).toString('base64url');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
function syntheticMail(pdf,messageId=mid,file=name){
  const letter='Hello, please review the attached quotation.\n'+
    'Dimensional notes for machined aluminum components, tolerances to be agreed upon. '.repeat(3100)+
    '\nLong body complete · 末段核对完成';
  const encoded=data=>Buffer.from(data).toString('base64').match(/.{1,76}/g).join('\r\n');
  const mime=['From: '+buyer,'To: '+account,'Message-ID: '+messageId,'Subject: Quotation Q-69','MIME-Version: 1.0',
    'Content-Type: multipart/mixed; boundary="quote69"','','--quote69','Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64','',encoded(letter),'--quote69','Content-Type: application/pdf; name="'+file+'"',
    'Content-Disposition: attachment; filename="'+file+'"','Content-Transfer-Encoding: base64','',encoded(pdf),'--quote69--',''];
  const body=Buffer.from(mime.join('\r\n'));
  assert.ok(body.length>192*1024);
  return {letter,body};
}
async function seed(mf){
  for(const [binding,files] of Object.entries({
    CRM:['crm/schema.sql'],DB:['core/cloud-schema.sql','gsc/schema.sql','gsc/bing.sql','business/schema.sql','development/schema.sql'],
    MAIL_DB:['cloudmail/schema.sql','register/schema.sql'],CMS:['core/schema.sql','gsc/indexnow.sql']
  })){
    const db=await mf.getD1Database(binding);
    for(const f of files)await db.exec(read(f).trim().replace(/\s+/g,' ').replaceAll(/; (?=CREATE|INSERT)/g,';\n'));
  }
  const db=await mf.getD1Database('MAIL_DB'),stamp=new Date().toISOString();
  await db.prepare("INSERT INTO mail_accounts(id,site,account,provider,purpose,updated,sealed,started) VALUES(?,?,?,'aliyun','customer',?,'not-real',1)").bind(id,site,account,stamp).run();
  await db.prepare("INSERT INTO mail_headers VALUES(?,'inbox',?,?,'Quotation Q-69',?,?,?,1)").bind(id,uid,stamp,buyer,account,mid).run();
  await db.prepare("INSERT INTO mail_headers VALUES(?,'inbox',?,?,'Scanned price sheet',?,?,?,1)").bind(id,scanItem.uid,stamp,buyer,account,scanItem.mid).run();
  const facts={stage:'review',email:buyer,price:'',product:'',evidence:'',summary:'',reason:''};
  await db.prepare("INSERT INTO mail_facts VALUES(?,'inbox',?,?,'contact',?,'PDF 附件需人工核对',1)").bind(id,uid,site,JSON.stringify(facts)).run();
  const bucket=await mf.getR2Bucket('BACKUPS');
  for(const [key,digest] of Object.entries(JSON.parse(read('reader/manifest.json')))){
    const data=fs.readFileSync(path.resolve(__dirname,'../reader-assets',key));
    assert.equal(sha(data),digest,key);
    await bucket.put('reader/'+key,data,{customMetadata:{sha256:digest}});
  }
}
async function scenario(browser,mf,auth,width,fixture){
  const ctx=await browser.newContext({viewport:{width,height:910},reducedMotion:'reduce',offline:true});
  const errors=[],seen=[],p=await ctx.newPage();
  p.setDefaultTimeout(12000);
  p.on('pageerror',e=>errors.push(e.message));
  p.on('console',m=>{if(m.type()==='error')errors.push(m.text().slice(0,180))});
  await ctx.route('**/*',async route=>{
    const req=route.request(),u=new URL(req.url());
    try{
      assert.equal(u.origin,origin,'No outside resources');
      seen.push(u.pathname);
      if(u.pathname==='/api/storage/mail'){
        assert.equal(req.method(),'POST');
        assert.equal(req.headers()['x-exportcrm-reader'],'mime-v1');
        const scan=req.postDataJSON().uid===scanItem.uid;
        assert.deepEqual(req.postDataJSON(),scan?scanItem:item);
        return await route.fulfill({status:200,body:scan?fixture.scan:fixture.body,contentType:'application/octet-stream',
          headers:{'X-ExportCRM-Partial':'0','Cache-Control':'private,no-store'}});
      }
      if(req.method()!=='GET'){
        assert.equal(u.pathname,'/api/quote-read');
        assert.ok(['history-boxes','history-list'].includes(req.postDataJSON().mode));
      }
      const headers={...req.headers(),...auth};delete headers['content-length'];
      const res=await mf.dispatchFetch(u.href,{method:req.method(),headers,body:req.postDataBuffer()??undefined});
      assert.equal(res.status,200,u.pathname);
      return await route.fulfill({status:res.status,headers:Object.fromEntries(res.headers),body:Buffer.from(await res.arrayBuffer())});
    }catch(e){errors.push(e.message);await route.abort().catch(()=>{});}
  });
  const fit=async selector=>assert.equal(await p.evaluate(s=>[document.documentElement,document.querySelector(s)]
    .every(n=>n.scrollWidth<=n.clientWidth+2),selector),true,selector+' horizontal overflow');
  const snap=label=>p.screenshot({path:path.join(__dirname,label+'-'+width+'.png')});
  const click=s=>p.locator(s).first().click();
  try{
    await p.goto(origin+'/cloud-mail?site='+site);
    await click('#letters summary');
    await p.locator('.mailText').waitFor();
    const text=await p.textContent('.mailText');
    assert.equal(text.length,fixture.letter.length);
    assert.equal(text.slice(-40),fixture.letter.slice(-40));
    assert.equal(sha(text),sha(fixture.letter));
    assert.ok(seen.includes('/cloud-mail-assets/mail-decode.js'));
    await fit('#reader');
    const view=p.getByRole('button',{name:'阅读 PDF · '+name,exact:true});
    await view.click();
    await p.locator('#pdfViewer[open]').waitFor();
    async function page(word){
      await p.waitForFunction(w=>{
        const n=document.querySelector('#pdfText'),c=document.querySelector('#pdfCanvas');
        return (n?.value||n?.textContent||'').includes(w)&&c?.width>10&&c?.height>10;
      },word);
      await fit('#pdfViewer');
      assert.ok(await p.isVisible('#pdfPage'));
    }
    await page('M12');
    assert.ok(await p.isDisabled('#pdfPrev'));
    await snap('pdf');
    await click('#pdfNext');await page('M16');
    assert.ok(await p.isDisabled('#pdfNext'));
    await click('#pdfPrev');await page('M12');
    const dialog=p.locator('#pdfViewer');
    await dialog.getByText('提取全文',{exact:true}).click();
    await p.waitForFunction(()=>/M12[\s\S]+M16/.test(document.getElementById('pdfText').textContent));
    await dialog.getByRole('button',{name:'本页文字',exact:true}).click();
    await p.waitForFunction(()=>!document.getElementById('pdfText').textContent.includes('M16'));
    await dialog.getByRole('button',{name:'放大',exact:true}).click();
    await dialog.getByText('125%',{exact:true}).click();
    await page('M12');await fit('#pdfViewer');
    await p.keyboard.press('Escape');await p.waitForSelector('#pdfViewer[open]',{state:'detached'});
    assert.equal(await p.locator('.mailText').count(),1);
    assert.ok(seen.includes('/reader-assets/pdf.mjs'));
    assert.ok(seen.includes('/reader-assets/pdf.worker.mjs'));
    await click('#letters summary');
    await p.locator('#letters summary').last().click();
    await p.getByRole('button',{name:'阅读 PDF · image-only.pdf',exact:true}).click();
    await p.waitForFunction(()=>/已识别|未识别|未能完成|无法/.test(document.querySelector('#pdfStatus')?.textContent||''),null,{timeout:96000});
    assert.match(await p.innerText('#pdfStatus'),/已识别/);
    assert.match(await p.textContent('#pdfText'),/USD\s*2\.35/i);
    assert.ok(seen.includes('/reader-assets/eng.traineddata.gz')&&seen.includes('/reader-assets/chi_sim.traineddata.gz'));
    await fit('#pdfViewer');await snap('pdf-ocr');await click('#pdfClose');
    await p.waitForSelector('#pdfViewer[open]',{state:'detached'});
    await p.goto(origin+'/crm?site='+site+'&view=deals');
    await click('#pastQuotes');
    await p.waitForSelector('#historyScope:not([disabled])');
    await p.selectOption('#historyFolder','inbox');
    await click('#showHistory');
    await p.locator('#historyCandidates').getByText('读取原件',{exact:true}).click();
    await p.locator('#historyCandidates').getByText('核对 · '+name,{exact:true}).click();
    await p.locator('#sheetReview').waitFor();
    const lines=await p.innerText('#sheetLines');
    assert.match(lines,/M12/);assert.match(lines,/2\.35/);assert.match(lines,/M16/);assert.match(lines,/4\.50/);
    assert.equal(await p.inputValue('#sheetKind'),'reference');assert.ok(await p.isDisabled('#sheetKind'));
    assert.ok(await p.isDisabled('#applySheet'));await fit('#readSheet');await snap('quote');
    assert.equal(seen.filter(k=>k==='/api/storage/mail').length,3);
    assert.equal((await (await mf.getD1Database('MAIL_DB')).prepare('SELECT sum(unread) AS n FROM mail_headers').first()).n,2);
    assert.equal((await (await mf.getD1Database('CRM')).prepare('SELECT count(*) AS n FROM crm_quotes').first()).n,0);
    assert.deepEqual(errors,[]);
    console.log('PASS',width,'full MIME',fixture.body.length,'bytes,',text.length,'characters, PDF pages, full text, zoom, image-only OCR, both quote candidates, no writes');
  }catch(e){
    console.log('FAIL',width,errors,seen.slice(-14), (await p.locator('body').innerText()).slice(-530));
    await snap('failed');
    throw e;
  }finally{await ctx.close();}
}
(async()=>{
  const {publicKey,privateKey}=crypto.generateKeyPairSync('rsa',{modulusLength:2048});
  const pub={...publicKey.export({format:'jwk'}),use:'sig',alg:'RS256',kid:'mock'};
  const env={HOST:'private.example.invalid',OWNER:'only@example.invalid',OWNER_AUD:'owner',ISSUER:'https://mock.invalid'};
  const iat=Math.floor(Date.now()/1000);
  const data=bytes(JSON.stringify({kid:'mock',alg:'RS256'}))+'.'+bytes(JSON.stringify({aud:'owner',email:env.OWNER,iss:env.ISSUER,iat,exp:iat+900}));
  const auth={'cf-access-jwt-assertion':data+'.'+crypto.sign('RSA-SHA256',Buffer.from(data),privateKey).toString('base64url')};
  const mf=new Miniflare({host:'127.0.0.1',port:0,cf:false,script:read('core/private.deploy.mjs'),modules:true,
    compatibilityDate:'2026-01-10',bindings:env,d1Databases:['CRM','DB','MAIL_DB','CMS'],d1Persist:false,r2Buckets:['BACKUPS'],r2Persist:false,
    outboundService:req=>{
      if(new URL(req.url).pathname!=='/cdn-cgi/access/certs')throw Error('Network disabled');
      return Response.json({keys:[pub]},{headers:{'Content-Type':'application/json'}});
    }});
  let browser;
  try{
    await seed(mf);
    browser=await chromium.launch({executablePath:process.env.BROWSER_PATH,args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND','--no-proxy-server']});
    const creator=await browser.newPage({offline:true});
    await creator.setContent('<style>body{font:19px Arial;color:#17222b}h2{margin:18px 0 26px}</style>'+
      '<h2>Quotation Q-69</h2><p>M12 cable 100 pcs unit price USD 2.35</p>'+
      '<section style="break-before:page"><h2>Additional options</h2><p>M16 cable 180 pcs unit price USD 4.50</p></section>');
    const fixture=syntheticMail(await creator.pdf({format:'A4',margin:{top:'18mm',left:'20mm'}}));
    await creator.setContent('<body style="margin:0"><img id="scan" width="680"></body>');
    await creator.evaluate(async()=>{
      const canvas=document.createElement('canvas'),ctx=canvas.getContext('2d');
      canvas.width=1360;canvas.height=360;ctx.fillStyle='white';ctx.fillRect(0,0,1360,360);
      ctx.font='bold 62px Arial';ctx.fillStyle='black';
      ctx.fillText('M12 CABLE',85,125);ctx.fillText('UNIT PRICE USD 2.35',85,235);
      const image=document.getElementById('scan');image.src=canvas.toDataURL();await image.decode();
    });
    const scan=await creator.pdf({width:'690px',height:'190px',printBackground:true});
    fixture.scan=syntheticMail(scan,scanItem.mid,'image-only.pdf').body;
    await creator.close();
    for(const width of [1440,390])await scenario(browser,mf,auth,width,fixture);
  }finally{if(browser)await browser.close();await mf.dispose()}
})().catch(e=>{console.error(e.stack.slice(0,850));process.exitCode=1});
