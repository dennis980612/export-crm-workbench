// Run after crm/ui/build.py. Browser, APIs and document extraction are entirely simulated.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const host='https://offline.invalid',asset=p=>path.join(__dirname,'../crm/ui/',p);
const files={'/crm':'index.html','/crm-assets/style.css':'style.css','/crm-assets/app.js':'app.js','/register-assets/style.css':'../../register/style.css'};
const card={name:'Taylor',email:'buyer@acme.invalid',company:'Acme'};
async function run(browser,width,site){
  const page=await browser.newPage({viewport:{width,height:800},offline:true,serviceWorkers:'block'});
  const errors=[],writes=[];
  const currency='USD',other=site==='orbit'?'meadow':'orbit';
  const offers=[{model:'M12-X',currency:'USD',qty:'350',unit:'pcs',unit_cost:'30.85'}];
  const item={name:'M12-X 25 m',qty:'350',unit_price:'53.90',discount:'0',tax:'0'};
  const deal={site,id:11,title:'25 m',customer_id:1,stage:'review',due:'',next_step:'',specs:{},source:'mail',note:'',contacts:[]};
  const q={site,id:2,number:'Q27',revision:1,deal_id:deal.id,currency,items:[item],is_latest:true,status:'sent',created:'2026-11-01',valid_until:'2026-12-01'};
  const formal=site==='orbit';
  const state={revision:1,customers:[{site,id:1,name:'Ana',company:'Company',email:'contact@company.invalid',grade:''}],deals:[deal],logs:[],emails:[],costs:[],
    suppliers:[{site,id:7,name:'Parts Ltd',currency:'USD',active:1},{site,id:8,name:'Stopped',currency:'USD',active:0},{site:other,id:9,name:'Other brand',currency:'CNY',active:1}],
    quotes:[...formal?[q]:[],{...q,id:3,site:other},{...q,id:4,currency:'EUR'},{...q,id:5,items:[{...item,name:'M12-X2'}]},{...q,id:6,items:[{...item,qty:'700'}]}]};
  if(!formal)state.quotes=[];
  page.on('pageerror',err=>errors.push(err.message));
  page.setDefaultTimeout(3000);
  await page.route('**/*',route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.origin!==host)return route.abort();
    if(url.pathname==='/api/register/extract'&&req.method()==='POST'){
      assert.equal(url.searchParams.get('site'),site);
      assert.equal(req.headers()['x-exportcrm'],'1');
      const kind=req.headers()['x-document-type'];
      return route.fulfill({json:{site,result:kind==='supplier'?{offers}:kind==='card'?{card}:{drawing:[['revision','B'],['material','<script>alert()</script>']]}}});
    }
    if(req.method()!=='GET'){writes.push(url.pathname);return route.abort();}
    if(files[url.pathname])return route.fulfill({path:asset(files[url.pathname])});
    if(url.pathname==='/api/crm')return route.fulfill({json:state});
    if(url.pathname==='/api/register')return route.fulfill({json:{site,today:'2026-12-28',progress:{boxes:0,pending:0,total:0},rows:[],threads:formal?[]:[
      {id:'t1',deal_id:11,verifiedPrices:{label:'Checked',currency,tiers:true,items:[item,{...item,qty:'500'}]},keys:[],people:[],events:[]}]}});
    return route.abort();
  });
  const dialog=page.locator('#documentDialog');
  const choose=async type=>{
    await dialog.locator('#documentType').selectOption(type);
    await dialog.locator('#documentFile').setInputFiles({name:'file.png',mimeType:'image/png',buffer:Buffer.from('fake')});
    await dialog.locator('#extractDocument').click();
    await dialog.locator('.ocr-file').waitFor();
  };
  try{
    await page.goto(host+'/crm?site='+site+'&view=register');
    await page.locator('#openOCR:not([disabled])').waitFor();
    await page.click('#readDocument');
    await choose('drawing');
    assert.match(await dialog.innerText(),/alert/);assert.equal(await dialog.locator('script').count(),0);
    await choose('supplier');
    assert.equal(await dialog.locator('.offer-preview option').count(),2);
    await dialog.getByText('带入试算',{exact:true}).click();
    assert.match(await dialog.locator('.offer-result').innerText(),/8,067\.50/);
    assert.ok(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth+1));
    page.once('dialog',d=>d.accept());
    await dialog.getByText('核对后带入成本表').click();
    const editor=page.locator('#editor[open]');
    await editor.waitFor();
    assert.equal(await editor.locator('[name=unit_cost]').inputValue(),'30.85');
    assert.equal(await editor.getAttribute('data-kind'),formal?'cost':'quote');
    assert.match(await editor.locator('.profit-metrics').innerText(),/8,067\.50/);
    assert.equal(await editor.locator('[name=cost_currency]').inputValue(),'USD');
    assert.equal(await editor.locator('[name=supplier_id]').inputValue(),'');
    await editor.locator('#cancel').click();
    Object.assign(offers[0],{currency:'CNY',unit_cost:'216'});
    await page.click('#readDocument');await choose('supplier');
    const vendor=dialog.getByLabel(/供应商（可选）/),target=dialog.getByLabel(/报价币种/);
    const rate=dialog.getByLabel(/等于多少 CNY/),matches=dialog.getByLabel('同品牌售价匹配');
    const result=dialog.locator('.offer-result'),trial=dialog.getByText('带入试算',{exact:true});
    assert.equal(await vendor.locator('option').count(),2);
    await vendor.selectOption('7');
    assert.equal(await target.inputValue(),'CNY');
    assert.equal(await trial.isVisible(),false);
    await target.selectOption('USD');
    assert.equal(await rate.inputValue(),'');
    for(const invalid of ['','0','-1','7.123456789','1e2']){
      await rate.fill(invalid);
      assert.equal(await trial.isVisible(),false);
      assert.doesNotMatch(await result.innerText(),/预计毛利/);
    }
    await rate.fill('7.20000000');
    assert.equal(await matches.locator('option').count(),2);
    await trial.click();
    assert.match(await result.innerText(),/USD 10,500\.00.*USD 8,365\.00/);
    await target.selectOption('EUR');
    assert.equal(await rate.inputValue(),'');
    assert.doesNotMatch(await result.innerText(),/预计毛利/);
    await rate.fill('8');
    if(formal){
      await trial.click();
      assert.match(await result.innerText(),/EUR 9,450\.00.*EUR 9,415\.00/);
    }else assert.equal(await trial.isVisible(),false);
    await target.selectOption('USD');
    await rate.fill('7.2');await trial.click();
    assert.ok(await dialog.evaluate(d=>d.scrollWidth<=d.clientWidth+1));
    page.once('dialog',d=>d.accept());
    await dialog.getByText('核对后带入成本表').click();
    await editor.waitFor();
    assert.equal(await editor.locator('[name=unit_cost]').inputValue(),'216');
    assert.equal(await editor.locator('[name=supplier_id]').inputValue(),'7');
    assert.equal(await editor.locator('[name=cost_currency]').inputValue(),'CNY');
    assert.equal(await editor.locator('[name=fx_rate]').inputValue(),'7.2');
    assert.match(await editor.locator('.profit-metrics').innerText(),/8,365\.00/);
    await editor.locator('#cancel').click();
    await page.click('#readDocument');await choose('card');
    await dialog.getByText('带入新客户表单').click();
    await editor.waitFor();
    assert.equal(await editor.locator('[name=email]').inputValue(),card.email);
    assert.deepEqual(errors,[]);assert.deepEqual(writes,[]);
    console.log('PASS',width,site,'card, drawing, scoped supplier, manual CNY to USD/EUR, exact cost trial, no writes');
  }catch(err){console.error(errors, (await page.locator('body').innerText()).slice(0,370));throw err}
  finally{await page.close()}
}
(async()=>{
  const b=await chromium.launch({executablePath:process.env.BROWSER_PATH,headless:true});
  try{await run(b,1440,'orbit');await run(b,390,'meadow');await run(b,320,'orbit');}
  finally{await b.close()}
})().catch(e=>{console.error(e.stack.slice(0,900));process.exitCode=1});
