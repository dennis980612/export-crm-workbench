'use strict';
// Only in-memory CRM / history fixtures. No requests to production or a real mailbox.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict'),{chromium}=require('playwright');
const host='https://qa.invalid',assets=path.resolve(__dirname,'../reader-assets');
const fixture=file=>fs.readFileSync(path.join(__dirname,file==='sample.xlsx'?'.':'../crm/ui',file));
const csp="default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self' data:; object-src 'none'";
const reader=require('esbuild').buildSync({entryPoints:[path.join(__dirname,'local.js')],bundle:true,format:'esm',write:false}).outputFiles[0].text;
const pasted='M12 cable 100 pcs unit price USD 2.35';
async function test(browser,width){
 const site=width===390?'meadow':'orbit';
 const customers=['buyer','wrong'].map((key,i)=>({site,id:i+1,name:key,company:'Test',email:key+'@example.invalid',grade:'',phone:'',note:''}));
 const deals=customers.map(c=>({site,id:c.id,customer_id:c.id,title:'Sample '+c.name,stage:'review',due:'2027-12-01',source:'mail',specs:{},next_step:'核对'}));
 const data={site,revision:2,customers,deals,logs:[],costs:[],emails:[],quotes:[]};
 const ctx=await browser.newContext({offline:true,reducedMotion:'reduce',viewport:{width,height:900}});
 const p=await ctx.newPage(),errors=[],seen=[];
 p.setDefaultTimeout(7000);
 p.on('pageerror',e=>errors.push(e.message));
 p.on('console',m=>{if(m.type()==='error'||m.text().includes('Policy'))errors.push(m.text().slice(0,130));});
 p.on('dialog',d=>d.type()==='confirm'?d.accept():d.dismiss());
 await ctx.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url()),k=u.pathname;
  try{
   assert.equal(u.origin,host);
   if(k==='/api/quote-read'){
    const body=req.postDataJSON();assert.equal(body.site,site);assert.equal(req.method(),'POST');
    const account='sales@example.invalid';
    if(body.mode==='history-boxes')return route.fulfill({json:{site,accounts:[{account}]}});
    assert.equal(body.mode,'history-list');assert.equal(body.account,account);
    const row={folder:body.folder,site,account,subject:'Sample quotation',peer:customers[0].email,
     date:'2026-08-09',price:'USD 2.35',fingerprint:'qm-123',evidence:pasted};
    return route.fulfill({json:{site,folder:body.folder,account,rows:[row]}});
   }
   assert.equal(req.method(),'GET');
   if(k==='/api/crm')return route.fulfill({json:data});
   if(k==='/api/register')return route.fulfill({json:{site,rows:[],threads:[],trash:[],today:'2027-01-01',progress:{}}});
   const map={'/crm':'index.html','/crm-assets/app.js':'app.js','/crm-assets/style.css':'style.css'};
   let body;
   if(k==='/crm-assets/reader.js'){body=reader;seen.push('reader.js');}
   else if(Object.hasOwn(map,k))body=fixture(map[k]);
   else if(k==='/register-assets/style.css')body=fs.readFileSync(path.resolve(__dirname,'../register/style.css'));
   else if(k.startsWith('/reader-assets/')){
    const name=path.basename(k);assert.match(name,/^[a-z0-9_.-]+\.(?:js|mjs|gz)$/i);
    body=fs.readFileSync(path.join(assets,name));seen.push(name);
   }else throw Error('blocked '+k);
   return route.fulfill({body,headers:{'Content-Security-Policy':csp},contentType:k==='/crm'?'text/html; charset=utf-8':
    k.endsWith('css')?'text/css':k.endsWith('gz')?'application/octet-stream':'text/javascript'});
  }catch(e){errors.push(e.message);await route.abort();}
 });
 const click=s=>p.locator(s).first().click();
 const review=async(count,timeout=8000)=>{
  await p.waitForFunction(()=>!document.querySelector('#sheetReview').hidden||document.querySelector('#readerMessage').classList.contains('error'),null,{timeout});
  assert.ok(await p.isVisible('#sheetReview'),await p.textContent('#readerMessage'));
  assert.equal(await p.locator('#sheetLines input').count(),count);
  assert.ok(await p.isDisabled('#applySheet'));
  const overflow=await p.evaluate(()=>[document.documentElement,document.getElementById('readSheet')].some(n=>n.scrollWidth>n.clientWidth+3));
  assert.ok(!overflow,'horizontal overflow');
 };
 const file=async(name,mimeType,buffer,n=1)=>{
  await p.setInputFiles('#sheetFile',{name,mimeType,buffer});await click('#readUpload');await review(n,90000);
 };
 try{
  await p.goto(host+'/crm?site='+site+'&view=deals');await click('#readPrices');
  assert.ok(!seen.includes('reader.js'));
  await click('[data-read=text]');await p.fill('#sheetText','Total USD 17.52');await click('#readPaste');await review(0);
  assert.match(await p.innerText('#sheetWarnings'),/手工录入/);
  await click('[data-read=text]');await p.fill('#sheetText',pasted);await click('#readPaste');await review(1);
  await p.selectOption('#sheetDeal','1');await p.check('#sheetLines input');await p.check('#checkedPrice');await click('#applySheet');
  assert.equal(await p.getAttribute('#editor','data-kind'),'quote');
  assert.equal(await p.inputValue('#editor [name=status]'),'draft');
  assert.equal(await p.inputValue('#items [name=unit_price]'),'2.35');
  await click('#editor #cancel');await click('#readPrices');await click('#clearSheet');await click('[data-read=file]');
  await file('test.xlsx','application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',fixture('sample.xlsx'));
  assert.match(await p.textContent('#sheetLines'),/40 × 2\.95/);
  await file('test.csv','text/csv',Buffer.from('Product,Qty,Unit price USD\nM12,100,2.80'));
  assert.match(await p.textContent('#sheetLines'),/100 × 2\.80/);
  const doc=await ctx.newPage();
  await doc.setContent('<body style="font:22px Arial"><h2>Proforma Invoice PI-TEST01</h2><p>1 M12 cable 40 pcs USD 2.95 USD 118.00</p><p>Total USD 118.00</p></body>');
  const pdf=await doc.pdf({format:'A4'});
  await file('sample.pdf','application/pdf',pdf);
  assert.ok(await p.isHidden('#applySheet'));assert.match(await p.innerText('#orderCheck'),/118\.00/);
  if(width===1440){
   const image=await doc.evaluate(()=>{
    const c=document.createElement('canvas');c.width=1400;c.height=160;
    const g=c.getContext('2d');g.fillStyle='white';g.fillRect(0,0,1400,160);
    g.fillStyle='black';g.font='bold 46px Arial';g.fillText('M12 cable 100 pcs unit price USD 2.35',40,95);
    return c.toDataURL().split(',')[1];
   });
   await file('demo.png','image/png',Buffer.from(image,'base64'));
   assert.match(await p.textContent('#ocrProof pre'),/USD/);
   assert.ok(seen.includes('eng.traineddata.gz')&&seen.includes('chi_sim.traineddata.gz'));
  }
  await click('#clearSheet');await click('#closeSheet');
  for(const dir of ['inbox','sent']){
   await click('#pastQuotes');await p.waitForSelector('#historyScope:not([disabled])');await p.selectOption('#historyFolder',dir);
   await click('#showHistory');await click('#historyCandidates button');await review(1);
   assert.equal(await p.inputValue('#sheetKind'),dir==='inbox'?'reference':'offer');
   assert.ok(await p.isDisabled('#sheetKind'));
   await p.check('#sheetLines input');await p.selectOption('#sheetDeal','2');
   assert.ok(await p.isDisabled('#checkedPrice'));await p.selectOption('#sheetDeal','1');
   await p.check('#checkedPrice');assert.ok(await p.isEnabled('#applySheet'));await click('#applySheet');
   assert.equal(await p.getAttribute('#editor','data-kind'),dir==='inbox'?'log':'quote');
   await click('#editor #cancel');await click('#readPrices');await click('#clearSheet');await click('#closeSheet');
  }
  assert.equal(seen.filter(name=>name==='reader.js').length,1);
  assert.deepEqual(errors,[]);console.log('PASS',width,seen);
 }catch(e){console.error('FAIL',width,seen,errors,await p.textContent('#readerMessage'),await p.textContent('#ocrProof pre'));await p.screenshot({path:path.join(__dirname,'error.png')});throw e;}
 finally{await ctx.close();}
}
(async()=>{
 const b=await chromium.launch({headless:true,executablePath:process.env.BROWSER_PATH,args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND','--no-proxy-server']});
 try{for(const w of [1440,390,320])await test(b,w);}finally{await b.close();}
})().catch(e=>{console.error(e.stack.slice(0,980));process.exitCode=1;});
