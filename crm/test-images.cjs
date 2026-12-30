'use strict';
// Synthetic documents, local Workers runtime, in-memory D1/R2. No browser network.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {chromium}=require('playwright'),{Miniflare}=require('miniflare'),{build}=require('esbuild');
const read=name=>fs.readFileSync(path.join(__dirname,name),'utf8');
const root='https://fixture.invalid',api='/api/storage/quote-images';
const png=Buffer.from(JSON.parse(read('../models/sample.json')).png,'base64');
const input={name:'quotation-private.png',mimeType:'image/png',buffer:png};

async function test(browser,mf,site,id,width){
  const p=await browser.newPage({offline:true,serviceWorkers:'block',viewport:{width,height:850}});
  p.setDefaultTimeout(7000);
  const errors=[],writes=[],base=root+'/crm?site='+site;
  let refuse=false,quoteId;
  p.on('pageerror',err=>errors.push(err.message));
  p.on('console',msg=>{if(msg.type()==='error'&&/Content Security Policy/i.test(msg.text()))errors.push(msg.text())});
  p.on('dialog',d=>d.accept());
  await p.route('**/*',async r=>{
    try{
      const req=r.request(),url=new URL(req.url()),headers=req.headers();
      assert.equal(url.origin,root);
      if(url.pathname==='/api/register')return r.fulfill({json:{site,rows:[],threads:[],progress:{boxes:0,pending:0,total:0}}});
      if(url.pathname==='/register-assets/style.css')return r.fulfill({path:path.join(__dirname,'../register/style.css')});
      const post=req.method()==='POST',upload=post&&url.pathname===api&&headers['content-type'].startsWith('multipart/');
      if(post){
        assert.equal(headers['x-exportcrm'],'1');
        assert.ok(url.pathname===api||url.pathname==='/api/crm/quote');
        writes.push(upload?'upload':url.pathname===api?'unlink':'quote');
        if(upload&&refuse){
          refuse=false;
          return r.fulfill({status:503,json:{error:'模拟上传失败，请重试。'}});
        }
      }
      const response=await mf.dispatchFetch(req.url(),{method:req.method(),headers,body:post?req.postDataBuffer():undefined});
      const payload=Buffer.from(await response.arrayBuffer());
      assert.ok(response.ok,url.pathname+' '+response.status+' '+payload.toString().slice(0,100));
      if(post&&url.pathname==='/api/crm/quote')quoteId=JSON.parse(payload).id;
      await r.fulfill({status:response.status,headers:Object.fromEntries(response.headers),body:payload});
    }catch(error){errors.push(error.message);await r.abort();}
  });
  const wait=s=>p.locator(s).first().waitFor();
  const click=s=>p.locator(s).first().click();
  const hidden=s=>p.locator(s).waitFor({state:'hidden'});
  const fit=async sel=>assert.ok(await p.locator(sel).evaluate(e=>e.scrollWidth<=e.clientWidth+1),sel+' overflow '+width);
  const files=async (kind,target)=>{
    const response=await mf.dispatchFetch(root+api+'?site='+site+'&kind='+kind+'&id='+target);
    assert.equal(response.status,200);
    return (await response.json()).files;
  };
  const prepare=async(mode='standard')=>{
    await wait('#quotePrepare[open] .qp-item');
    await fit('#quotePrepare');
    if(mode!=='standard')await p.selectOption('#qpMode',mode);
    await click('#qpAccept:not(:disabled)');await hidden('#quotePrepare');
  };
  async function dispatch(target,type){
    await p.locator(target).evaluate((el,{type,png})=>{
      const content=new DataTransfer();
      content.items.add(new File([Uint8Array.from(atob(png),x=>x.charCodeAt(0))],'quotation-private.png',{type:'image/png'}));
      el.dispatchEvent(type==='paste'?new ClipboardEvent(type,{bubbles:true,clipboardData:content}):
        new DragEvent('drop',{bubbles:true,cancelable:true,dataTransfer:content}));
    },{type,png:png.toString('base64')});
  }
  const openQuote=async()=>{
    await click('#newQuote');await wait('#editor[open]');
    await p.fill('#items [name=name]','Connector sample');
    await p.fill('#items [name=unit_price]','12.30');
  };
  try{
    await p.goto(base+'&view=deals&deal='+id);
    await openQuote();
    await p.setInputFiles('#quoteDraftFiles',input);
    await wait('#quotePrepare[open]');assert.equal(await p.inputValue('#qpMode'),'standard');
    await click('#qpCancel');await hidden('#quotePrepare');
    await dispatch('#editor .qi-zone','drop');await prepare('high');
    await wait('#editor .qi-remove');
    await click('#cancel');await hidden('#editor');
    assert.deepEqual(writes,[]);
    await openQuote();
    await p.setInputFiles('#quoteDraftFiles',input);await prepare('original');
    await fit('#editor');assert.deepEqual(writes,[]);
    refuse=true;await click('#save');await wait('#quoteImages .qi-message.error');await wait('#retryQuoteImages');
    assert.deepEqual(writes,['quote','upload']);assert.ok(quoteId);
    assert.equal((await files('quote',quoteId)).length,0);
    await click('#retryQuoteImages');await wait('#quoteImages .qi-saved .qi-open');
    assert.deepEqual(writes,['quote','upload','upload']);
    await fit('#quoteImages');
    const original=(await files('quote',quoteId))[0];
    assert.equal(original.size,png.length);
    await click('#quoteImages .qi-open');
    await p.waitForFunction(()=>document.querySelector('#quoteImagePreview[open] img')?.naturalWidth>0);
    await fit('#quoteImagePreview');
    await click('#qiZoom');await wait('#quoteImagePreview .qi-large');
    await p.keyboard.press('Escape');await hidden('#quoteImagePreview');
    const href=await p.locator('#quoteImages .qi-download').first().getAttribute('href');
    const download=new URL(href,root);
    assert.equal(download.origin,root);assert.equal(download.searchParams.get('download'),'1');
    const file=await mf.dispatchFetch(download.href);
    assert.match(file.headers.get('content-disposition'),/^attachment/);
    assert.deepEqual(Buffer.from(await file.arrayBuffer()),png);
    await click('#qiClose');await hidden('#quoteImages');
    const printed=await p.evaluate(()=>quotationPaper(state.quotes[0],state.customers[0]).outerHTML);
    assert.doesNotMatch(printed,/quotation-private|quote-images|原始报价图片|qi-download/);
    const csv=await mf.dispatchFetch(root+'/api/crm/export/quotes?site='+site);
    assert.equal(csv.status,200);assert.doesNotMatch(await csv.text(),/quotation-private|quote-images/);
    await p.goto(base+'&view=quotes&quote='+quoteId+'&panel=images');
    await wait('#quoteImages .qi-saved .qi-open');await wait('#qiClose:enabled');
    await dispatch('#quoteImages','paste');
    await prepare('original');
    await wait('#qiClose:enabled');
    assert.deepEqual(writes,['quote','upload','upload','upload']);
    assert.equal((await files('quote',quoteId)).length,1);
    await click('#qiClose');
    await p.goto(base+'&view=deals&deal='+id+'&panel=images');
    await wait('#quoteImages[open] #qiClose:enabled');
    assert.equal((await files('deal',id)).length,0);
    const bytes=await p.evaluate(()=>{
      const canvas=document.createElement('canvas');
      canvas.width=2900;canvas.height=1750;
      const c=canvas.getContext('2d');
      c.fillStyle='#fff';c.fillRect(0,0,2900,1750);
      // An opaque, deterministic noisy block models a photo in a scanned sheet.
      const photo=c.createImageData(920,790);
      let s=37;
      for(let i=0;i<photo.data.length;i++){
        s=(Math.imul(s,1664525)+1013904223)>>>0;
        photo.data[i]=(i%4===3)?255:s>>>24;
      }
      c.putImageData(photo,1510,410);
      c.fillStyle='#111';c.font='36px sans-serif';
      for(let i=1;i<=36;i++)c.fillText('Sample RFQ '+i+'   100 x USD 12.30',30,i*44);
      c.font='21px monospace';
      c.fillText('M12-X  350 pcs  USD 53.90  |  M16  700 pcs  EUR 51.94',32,1640);
      return canvas.toDataURL('image/png').split(',')[1];
    });
    const large=Buffer.from(bytes,'base64');
    await p.setInputFiles('#quoteImageFiles',{...input,buffer:large,name:'large.png'});
    await wait('#qpAccept:enabled');
    await p.waitForFunction(()=>document.querySelector('#qpImg')?.naturalWidth===2200);
    await p.screenshot({path:path.join(process.cwd(),'compression-'+width+'.png')});
    await click('#qpZoom');
    await p.locator('#qpPaper').evaluate(el=>{el.scrollTop=el.scrollHeight;el.scrollLeft=0;});
    await p.locator('#qpPaper').screenshot({path:path.join(process.cwd(),'compression-zoom-'+width+'.png')});
    await click('#qpZoom');
    await prepare();await wait('#quoteImages .qi-saved .qi-open');
    const saved=(await files('deal',id))[0];
    assert.ok(saved.size>0&&saved.size<large.length,'standard mode should shrink the large synthetic scan');
    assert.notEqual(saved.id,original.id);
    await click('#quoteImages .qi-unlink');await hidden('#quoteImages .qi-open');
    assert.equal((await files('deal',id)).length,0);
    assert.deepEqual((await files('quote',quoteId)).map(f=>f.id),[original.id]);
    assert.equal(writes.filter(v=>v==='quote').length,1);
    assert.deepEqual(errors,[]);
    console.log('PASS',site,width,'staging, cancel, retry, preview, original bytes, private print, deep links, standard compression',large.length,'->',saved.size,'unlink');
  }catch(err){
    console.error({errors,writes,where:p.url(),screen:(await p.innerText('body')).slice(-420)});
    throw err;
  }finally{await p.close()}
}

(async()=>{
  const edge=read('../core/private.mjs');
  const safe=edge.match(/const SAFE=\{[\s\S]*?\n\};/)[0];
  const bounded=edge.slice(edge.indexOf('async function bounded('),edge.indexOf('const redirect='));
  const reader=edge.slice(edge.indexOf('const readerSafe='),edge.indexOf('async function readerAsset'));
  const {outputFiles}=await build({stdin:{resolveDir:__dirname,contents:safe+bounded+reader+`
    import {crmRoute} from './route.mjs';
    import {storage} from '../storage/route.mjs';
    export default {async fetch(req,env){
      const url=new URL(req.url);
      if(url.pathname.startsWith('/api/storage'))return storage(req,url,env,SAFE,bounded);
      return crmRoute(req,url,env,url.pathname==='/crm'?crmSafe:SAFE,bounded,async()=>{throw Error('offline')});
    }}`},bundle:true,write:false,format:'esm',loader:{'.html':'text','.css':'text','.js':'text'},plugins:[{name:'offline',setup(api){
      api.onResolve({filter:/cloudmail\/files\.mjs$/},()=>({path:'mail',namespace:'fake'}));
      api.onLoad({filter:/.*/,namespace:'fake'},()=>({contents:'export const mailFiles=()=>{throw Error("offline")};'}));
    }}]});
  const mf=new Miniflare({host:'127.0.0.1',port:0,script:outputFiles[0].text,modules:true,compatibilityDate:'2026-01-10',
    d1Persist:false,d1Databases:['DB','CRM'],r2Buckets:['BACKUPS'],r2Persist:false,outboundService:()=>{throw Error('no network')}});
  let browser;
  try{
    const crm=await mf.getD1Database('CRM'),db=await mf.getD1Database('DB');
    for(const [target,file] of [[crm,'schema.sql'],[db,'../core/cloud-schema.sql']])
      await target.exec(read(file).trim().replace(/\s+/g,' ').replaceAll('; ',';\n'));
    browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_PATH,args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
    for(const [id,site,width] of [[1,'orbit',1440],[2,'meadow',390]]){
      await crm.prepare("INSERT INTO crm_customers(id,site,created,name,company,email,phone,country,note) VALUES(?,?,'now','Tester','Fixture','buyer@example.invalid','','','')").bind(id,site).run();
      await crm.prepare("INSERT INTO crm_deals VALUES(?,?,'2026-01-01',?,'Test deal','review','mail','2026-01-01','','','','{}')").bind(id,site,id).run();
      await test(browser,mf,site,id,width);
    }
  }finally{await browser?.close();await mf.dispose()}
})().catch(e=>{console.error(e.stack?.slice(0,900));process.exitCode=1});
