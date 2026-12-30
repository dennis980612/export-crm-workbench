'use strict';
const fs=require('node:fs');
const path=require('node:path');
const assert=require('node:assert/strict');
const playwright=process.env.PLAYWRIGHT||'playwright';
const {chromium}=require(playwright);
const origin='http://127.0.0.1:18794';
const source=path.resolve(__dirname,'editor');
const assets={'/content':'index.html','/content/app.js':'app.js','/content/style.css':'style.css'};
const browserPath=process.env.BROWSER_PATH;
const inspect=process.argv.includes('--audit');
const failures=[];
const check=(ok,label)=>{if(!ok)failures.push(label);};
const csp="default-src 'self';script-src 'self';connect-src 'self';worker-src 'none';style-src 'self' 'unsafe-inline';img-src 'self' https: data:;font-src 'self' https:;frame-src 'self';frame-ancestors 'none';base-uri 'none';form-action 'self'";
const basic={site:'orbit',kind:'product',revision:7,source:'desk',title:'Synthetic Notebook Draft',description:'Sample SEO',body:'## Options\n\n- Test',sku:'EX-8',specs:'Pages: 30',path:'/products/sample',state:'published',updated:'2026-12-27T17:36:58.500Z',image:'',image_alt:'',redirect:'',dirty:false};
async function run(browser,width){
 const p=await browser.newPage({viewport:{width,height:width===390?844:960},timezoneId:'Asia/Shanghai',locale:'zh-CN',isMobile:width===390,hasTouch:width===390});
 p.setDefaultTimeout(2200);
 const errors=[],saves=[],previews=[],confirms=[];
 const store={orbit:[
   {...basic,id:'hidden',path:'/products/hidden',title:'Draft not live',state:'hidden',redirect:'/products/sample',dirty:true},
   {...basic,id:'existing'},
   {...basic,id:'original',source:'original',path:'/products/factory',title:'Factory sample',updated:''},
   {...basic,id:'legacy',kind:'article',source:'original',path:'/articles/old-guide/',title:'Old guide',format:'html',
      body:'<h2>Examples</h2><p>Old paragraph</p>',seo_title:'Legacy SEO',robots:'index',import_info:'Synthetic import check'},
   {...basic,id:'incomplete',kind:'article',source:'original',path:'/articles/incomplete',title:'Missing import',body:'',import_missing:true},
   {...basic,id:'details-missing',kind:'article',source:'original',path:'/articles/no-text',title:'Unverified import',dirty:true},
   ...Array.from({length:42},(_,i)=>({...basic,id:'row'+i,path:'/products/fixture-'+i,title:'Model #'+i})),
 ],meadow:[],beacon:[]};
 let failSave=false,wrongPreview=false,expiry=600000,failSite=false,failConfirm=false,wrongSite=false,redirectMutated=false,legacy=false;
 p.on('pageerror',e=>errors.push(e.message));
 let discard=true;
 p.on('dialog',d=>discard?d.accept():d.dismiss());
 await p.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url()),key=u.pathname;
  if(u.origin!==origin){errors.push('external '+u.origin);return route.abort();}
  if(Object.hasOwn(assets,key))return route.fulfill({body:fs.readFileSync(path.join(source,assets[key])),headers:{'Content-Security-Policy':csp},contentType:(key.endsWith('.css')?'text/css':key.endsWith('.js')?'text/javascript':'text/html')+'; charset=utf-8'});
  if(!['/api/content','/api/content/item','/api/content/save','/api/content/preview','/api/content/confirm'].includes(key)){errors.push('unexpected '+key);return route.abort()}
  const post=req.method()==='POST';
  const input=post?req.postDataJSON():Object.fromEntries(u.searchParams);
  if(post&&req.headers()['x-exportcrm']!=='1')errors.push('missing confirmation header');
  const {site,action,id}=input;
  const rows=store[site],item=rows.find(r=>r.id===id);
  const conflict=()=>route.fulfill({status:409,json:{error:'内容已变化，请刷新并重新预览。'}});
  const response=json=>route.fulfill({json});
  if(key==='/api/content'){
   if(failSite){failSite=false;return route.fulfill({status:503,json:{error:'模拟列表失败'}});}
   return response({site:wrongSite?'meadow':site,origin:'https://'+site+'.example.invalid',items:rows,prefixes:{article:'/articles/',product:'/products/'}});
  }
  if(!post)return response({item:id==='details-missing'?{...item,body:'Partial data',import_missing:true}:item});
  if(key.endsWith('/save')){
   saves.push(input);
   if(failSave||!input.title||!input.description||!input.body||input.slug==='index'||input.slug.length>115||input.image.includes('@'))return conflict();
   const fresh={...input,source:item?.source||'desk',id:id||'created'+saves.length,path:item?.path||('/'+(input.kind==='product'?'products':'articles')+'/'+input.slug),state:item?.state||'draft',dirty:true,revision:input.revision+1,updated:'2026-12-27T17:36:58.500Z'};
   store[site]=[fresh,...rows.filter(r=>r.id!==fresh.id)];
   return response({item:fresh});
  }
  if(key.endsWith('/preview')){
   previews.push(input);
   const title=action==='publish'?item.title:'Actually published';
   return response({token:'mock-'+previews.length,previewTitle:legacy?undefined:title,expires:legacy?undefined:Date.now()+expiry,html:'<!doctype html><h1>'+title+'</h1><script>parent.ran=true</script>',url:'https://'+site+'.example.invalid'+(wrongPreview?'/different':item.path),redirect:redirectMutated?'/other/':input.redirect});
  }
  confirms.push(input);
  if(failConfirm||!input.confirmed||!input.token||input.revision!==item.revision)return conflict();
  item.revision++;
  item.state=action==='hide'?'hidden':'published';
  if(action==='publish'){item.dirty=false;item.overridden=item.source==='original';}
  if(action==='revert'){item.overridden=false;item.dirty=true;}
  item.redirect=input.redirect;
  return response({item,message:'演示成功'});
 });
 const wait=s=>p.waitForSelector(s);
 const row=id=>p.locator('#rows tr').filter({hasText:id}).first();
 const action=(id,name)=>row(id).getByRole('button',{name,exact:true}).click();
 const shot=async label=>{
  check(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),label+' overflow');
  if(!inspect)await p.screenshot({path:path.join(__dirname,'review-'+width+'-'+label+'.png')});
 };
 const status=async()=>p.innerText('#draftStatus');
 const input=async(k,v)=>p.fill('#'+k,v);
 const ready=async()=>wait('#new:enabled');
 const home=async site=>{
   assert.equal(await p.locator('body>header').count(),0);
 };
 const visit=async()=>{await p.goto(origin+'/content?site=orbit');await ready()};
 const reset=async()=>{discard=true;await p.click('#back');await ready()};
 const verify=async()=>{await p.check('#verified');await p.click('#confirm')};
 const turn=async site=>{await p.selectOption('#site',site);await ready()};
 try{
  await visit();
  await home('orbit');
  await p.click('[data-kind=article]');await action('Old guide','编辑');await wait('#editor');
  const beforeNav=await p.evaluate(()=>history.length);
  for(const key of ['seoSection','codeSection','copySection']){
    await p.click('a[href="#'+key+'"]');
    assert.equal(await p.evaluate(()=>document.activeElement.id),key);
    const box=await p.locator('#'+key).boundingBox();
    check(box.y>0&&box.y<400,'editor nav did not reach '+key);
  }
  const grew=await p.evaluate(()=>history.length)>beforeNav;
  check(!grew,'section navigation added browser history');
  await reset();await turn('meadow');await home('meadow');
  if(grew){
    await p.goBack();
    check(new URL(p.url()).searchParams.get('site')===await p.inputValue('#site'),'browser Back shows another site in URL while editing current site');
  }
  await visit();
  check((await row('Synthetic Notebook Draft').innerText()).includes('2026-12-28 01:36'),'UTC not localized');
  assert.equal(await row('Factory sample').getByRole('button',{name:'编辑'}).count(),0);
  await shot('list');
  await p.click('#next');await action('Model #41','编辑');await wait('#editor');await reset();
  check((await p.innerText('#page')).startsWith('2 '),'editing loses pagination');
  await input('search','Synthetic');await action('Synthetic','编辑');await wait('#editor');await reset();
  check((await p.inputValue('#search'))==='Synthetic','editing loses search');
  await visit();
  await action('Draft not live','恢复');await wait('#review[open]');
  check((await p.innerText('#reviewTitle')).includes('Actually published'),'restore shows draft title');
  check((await p.innerText('#reviewAction')).includes('草稿'),'restore omitted draft status');
  check((await p.innerText('#reviewRedirect')).includes('/products/sample'),'restore omitted previous redirect');
  assert(await p.isDisabled('#confirm'));assert.equal(await p.getAttribute('#frame','sandbox'),'');
  await shot('restore');await p.click('#dismiss');assert.equal(confirms.length,0);
  expiry=140;
  await action('Draft not live','恢复');await wait('#review[open]');await p.check('#verified');
  await p.waitForTimeout(280);
  check(await p.isDisabled('#confirm'),'expired approval still enabled');
  await p.click('#dismiss');expiry=600000;
  if(!inspect){
    legacy=true;await action('Draft not live','恢复');await wait('#review[open]');
    assert.equal(await p.isDisabled('#confirm'),true);
    assert(!(await p.innerText('#reviewTitle')).includes('Draft not live'));
    await p.click('#dismiss');legacy=false;
    redirectMutated=true;await action('Factory sample','下架');await input('redirect','/products/sample');
    await p.click('#prepareHide');await wait('#hideError');
    assert.equal(confirms.length,0);await p.click('#cancelHide');redirectMutated=false;
  }
  await action('Factory sample','下架');
  await p.fill('#redirect','//external.example/path');
  await p.click('#prepareHide');await wait('#hideError');
  const previous=previews.length;
  await input('redirect','/products/factory/');
  await p.click('#prepareHide');await p.waitForTimeout(160);
  check(previews.length===previous,'self redirect trailing slash accepted');
  if(await p.isVisible('#review'))await p.click('#dismiss');else await p.click('#cancelHide');
  await action('Factory sample','下架');await input('redirect','/products/sample');
  await p.click('#prepareHide');await wait('#review[open]');
  assert((await p.innerText('#reviewRedirect')).includes('https://orbit.example.invalid/products/sample'));
  await verify();await p.waitForSelector('#review',{state:'hidden'});
  assert.equal(confirms.length,1);assert.equal(confirms[0].action,'hide');
  await action('Factory sample','恢复');await wait('#review[open]');await verify();
  await p.waitForSelector('#review',{state:'hidden'});assert.equal(confirms[1].action,'restore');
  await turn('meadow');await wait('#empty');assert.equal(await p.locator('#rows tr').count(),0);
  await p.click('#new');await input('title','Custom 6063 profile');await input('slug','profile');await input('description','SEO description');await input('body','Sample body');
  assert.equal(await p.innerText('#address'),'https://meadow.example.invalid/products/profile');
  for(const [field,invalid] of [['title','    '],['body','  \n '],['description','  '],['slug','index'],['image','https://demo:password@example.org/cover.jpg']]){
   const normal=await p.inputValue('#'+field),before=saves.length;
   await input(field,invalid);if(field==='image')await input('imageAlt','demo');
   await p.click('#save');await p.waitForTimeout(70);
   check(saves.length===before,'invalid '+field+' sent to server');
   await input(field,normal);
  }
  const image=Buffer.from(await p.evaluate(()=>{const c=document.createElement('canvas');c.width=900;c.height=420;const g=c.getContext('2d');g.fillStyle='#e4e9e8';g.fillRect(0,0,c.width,c.height);g.fillStyle='#345856';g.font='48px sans-serif';g.fillText('Image A',150,200);return c.toDataURL().split(',')[1]}),'base64');
  await p.setInputFiles('#file',{name:'image.png',mimeType:'image/png',buffer:image});
  await wait('#photo');await input('imageAlt','Sample 6063');
  const uploaded=await p.getAttribute('#photo','src');
  await p.click('#save');await wait('#publish:enabled');
  assert.equal(saves.at(-1).image,uploaded);
  await p.setInputFiles('#file',{name:'broken.png',mimeType:'image/png',buffer:Buffer.from('broken')});
  await p.waitForFunction(()=>document.querySelector('#draftStatus').textContent.includes('未替换'));
  check(!(await p.isDisabled('#publish')),'failed image dirties saved draft');
  await input('image','https://example.org/other.webp');await input('image','');
  check(await p.getAttribute('#photo','src')===uploaded,'attempted URL change erases prior upload');
  await input('title','I want to keep this');await p.click('#save');await wait('#publish:enabled');
  check(saves.at(-1).image===uploaded,'saved draft silently deletes image');
  await p.click('#removeImage');await p.click('#save');await wait('#publish:enabled');
  assert.equal(saves.at(-1).image,'');assert.equal(saves.at(-1).image_alt,'');
  await input('description','New unsaved SEO');discard=false;await p.click('#back');
  assert.equal(await p.inputValue('#description'),'New unsaved SEO');assert(await p.isVisible('#editor'));
  failSave=true;await p.keyboard.press('Control+s');await wait('#draftStatus.error');
  assert.equal(await p.inputValue('#description'),'New unsaved SEO');
  check((await status()).includes('保留'),'409 does not explain input retention');
  await shot('conflict');failSave=false;discard=true;await p.click('#save');await wait('#publish:enabled');
  wrongPreview=true;const prior=confirms.length;await p.click('#publish');await wait('#draftStatus.error');
  assert.equal(confirms.length,prior);wrongPreview=false;
  await p.click('#publish');await wait('#review[open]');failConfirm=true;await verify();await wait('#confirmError');
  assert(await p.isDisabled('#confirm'));await p.click('#dismiss');failConfirm=false;
  await p.click('#publish');await wait('#review[open]');await verify();await p.waitForSelector('#review',{state:'hidden'});
  assert.equal(await p.evaluate(()=>window.ran),undefined);
  await input('search','profile');failSite=true;await p.selectOption('#site','orbit');
  await wait('#notice.error');check(new URL(p.url()).searchParams.get('site')==='orbit','failed switch leaves previous URL');
  await home('orbit');
  check(!await p.inputValue('#search'),'failed switch leaves previous search');
  assert.equal(await p.locator('#rows tr').count(),0);assert(await p.isDisabled('#new'));
  await turn('beacon');await wait('#empty');assert(!await p.isVisible('[data-kind=product]'));
  await p.click('#new');await wait('#editor');
  await home('beacon');
  assert.equal(await p.inputValue('#title'),'');assert.equal(await p.inputValue('#imageAlt'),'');assert(!await p.isVisible('#productFields'));
  await input('slug','hello');assert.equal(await p.innerText('#address'),'https://beacon.example.invalid/articles/hello');
  await shot('solo');
  if(!inspect){
    const beforeIncomplete=saves.length;
    await p.keyboard.press('Control+s');assert.equal(saves.length,beforeIncomplete);
    assert.equal(await p.evaluate(()=>document.activeElement.id),'title');
    await input('title','New article');await input('description','Summary');await input('body','Plain text');
    const saveStart=saves.length,confirmStart=confirms.length,previewStart=previews.length;
    for(const [i,key] of ['Control+s','Meta+s'].entries()){
      await input('body','Plain text '+i);
      await p.locator('#body').evaluate(field=>field.setSelectionRange(3,5));
      await p.keyboard.press(key);
      const saved=await p.waitForSelector('#publish:enabled',{timeout:750}).then(()=>true,()=>false);
      check(saved&&saves.length===saveStart+i+1&&saves.at(-1)?.body==='Plain text '+i,key+' did not save the current draft');
      check(await p.evaluate(()=>document.activeElement.id==='body'),key+' moved focus out of the article');
      check(await p.locator('#body').evaluate(field=>field.selectionStart===3&&field.selectionEnd===5),key+' lost caret position');
      if(!saved){await p.click('#save');await wait('#publish:enabled')}
    }
    await p.keyboard.press('Control+s');
    await p.click('#publish');await wait('#review[open]');
    await p.check('#verified');await p.keyboard.press('Control+s');await p.click('#dismiss');
    check(saves.length===saveStart+2&&confirms.length===confirmStart&&previews.length===previewStart+1,'save shortcut sent redundant requests or affected review');
    assert.equal(saves.at(-1).format,'text');assert.equal(saves.at(-1).robots,'index');
    assert.equal(saves.at(-1).jsonld,'');assert.equal(saves.at(-1).seo_title,'');
    await reset();wrongSite=true;await p.selectOption('#site','orbit');await wait('#notice.error');
    assert.equal(await p.locator('#rows tr').count(),0);assert(await p.isDisabled('#new'));
    wrongSite=false;await p.click('#refresh');await ready();
    await p.click('[data-kind=product]');await p.waitForSelector('#rows tr');
    assert.equal(await p.locator('#rows tr').count(),40);
    await p.click('[data-kind=article]');
    assert.equal(await row('Missing import').getByText('编辑').count(),0);
    assert.equal(await row('Missing import').locator('a').count(),1);
    const beforeUnverified=[saves.length,previews.length,confirms.length];
    for(const label of ['编辑','预览发布']){
      const [result]=await Promise.all([p.waitForResponse(r=>r.url().includes('/api/content/item?')),action('Unverified import',label)]);
      assert.equal(result.status(),200);await wait('#notice.error a');await ready();
      assert.equal(await p.getAttribute('#notice a','href'),'https://orbit.example.invalid/articles/no-text');
      assert(!await p.isVisible('#editor'));assert(!await p.isVisible('#review'));
    }
    assert.deepEqual([saves.length,previews.length,confirms.length],beforeUnverified);
    await action('Old guide','编辑');await wait('#editor');
    assert(await p.isVisible('#originalNotice'));assert(await p.isVisible('#openOriginal'));
    assert.equal(await p.inputValue('#format'),'html');
    assert.equal(await p.inputValue('#seo_title'),'Legacy SEO');
    assert(await p.locator('#slug').evaluate(e=>e.readOnly));
    assert.equal(await p.innerText('#address'),'https://orbit.example.invalid/articles/old-guide/');
    const oldBody=await p.inputValue('#body');
    discard=false;await p.selectOption('#format','text');
    assert.equal(await p.inputValue('#format'),'html');
    discard=true;await p.selectOption('#format','text');
    assert.equal(await p.inputValue('#body'),oldBody);
    await p.selectOption('#format','html');
    await input('body','<p class="summary">Revised body</p>');
    await shot('html');
    const savedBefore=saves.length,confirmedBefore=confirms.length;
    await input('canonical','https://meadow.example.invalid/elsewhere');await p.click('#save');
    assert.equal(saves.length,savedBefore);
    await input('canonical','https://orbit.example.invalid/articles/old-guide/');
    await input('seo_title','Revised SEO');await p.selectOption('#robots','noindex');
    await input('og_image','https://orbit.example.invalid/illustration.webp');
    await p.click('a[href="#seoSection"]');await shot('seo');
    await input('css','.summary { color: red');await p.click('#save');
    await wait('#cssError');assert.equal(saves.length,savedBefore);
    await input('css','.summary { color: #328793; }');
    await input('jsonld','{broken}');await p.keyboard.press('Control+s');
    await wait('#jsonError');assert.equal(saves.length,savedBefore);
    await input('jsonld','{"@type":"Article"}');
    await p.click('a[href="#codeSection"]');await shot('code');
    await p.click('#save');await wait('#publish:enabled');
    const saved=saves.at(-1);
    assert.equal(saved.id,'legacy');assert.equal(saved.revision,7);
    assert.equal(saved.robots,'noindex');assert.equal(saved.format,'html');
    assert.equal(saved.jsonld,'{"@type":"Article"}');
    assert.equal(saved.css,'.summary { color: #328793; }');
    assert.equal(saved.seo_title,'Revised SEO');assert.equal(confirms.length,confirmedBefore);
    await p.click('#publish');await wait('#review[open]');
    assert((await p.innerText('#reviewAction')).includes('模板'));
    assert(await p.isDisabled('#confirm'));await verify();await p.waitForSelector('#review',{state:'hidden'});
    await action('Old guide','恢复原站 HTML');await wait('#review[open]');
    assert((await p.innerText('#reviewAction')).includes('恢复原站 HTML'));
    assert.equal(confirms.length,confirmedBefore+1);
    assert(await p.isDisabled('#confirm'));await shot('revert');
    await verify();await p.waitForSelector('#review',{state:'hidden'});
    assert.equal(confirms.at(-1).action,'revert');
    assert.equal(await row('Old guide').getByText('恢复原站 HTML').count(),0);
    assert.equal(await row('Old guide').getByText('预览发布').count(),1);
  }
  assert.deepEqual(errors,[]);
  console.log(width,'completed. Saves:',saves.length,'preview requests:',previews.length,'explicit confirmations:',confirms.length);
 }finally{await p.close()}
}
(async()=>{
 const browser=await chromium.launch({headless:true,executablePath:browserPath,args:['--disable-background-networking','--no-proxy-server','--host-resolver-rules=MAP * ~NOTFOUND']});
 try{
  for(const width of inspect?[1440]:[1440,390])await run(browser,width);
  if(failures.length){console.log('Reproduced:',[...new Set(failures)]);process.exitCode=1}
  else console.log('PASS all editor checks via local fixtures');
 }finally{await browser.close()}
})().catch(e=>{console.error(e.stack);process.exitCode=1});
