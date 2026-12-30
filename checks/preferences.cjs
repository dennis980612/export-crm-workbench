'use strict';
module.exports=async({p,open,mf,auth,origin,assert,resize,errors,settle})=>{
 const path='/api/preferences',url=origin+path;
 const headers={...auth,Origin:origin,'Content-Type':'application/json','X-ExportCRM':'1'};
 const post=(data,extra={})=>mf.dispatchFetch(url,{method:'POST',body:JSON.stringify(data),headers:{...headers,...extra}});
 assert.equal((await mf.dispatchFetch(url)).status,403);
 const source=await (await mf.dispatchFetch(url,{headers:auth})).json();
 assert.equal(source.revision,0);
 assert.equal((await post(source,{Origin:'https://else.invalid'})).status,403);
 assert.equal((await post(source)).status,400);
 await open('/settings?site=orbit');await p.waitForSelector('#apply:enabled');
 await p.fill('#product','Build & Trade');
 await p.click('[data-tab=branding]');
 await p.fill('#label','Northwind');await p.fill('#seller','Northwind Studio');
 await p.selectOption('#currency','EUR');
 await p.locator('#fields input').first().fill('样品工艺');
 const data=await p.evaluate(()=>{const c=document.createElement('canvas');c.width=300;c.height=200;const g=c.getContext('2d');g.fillStyle='navy';g.fillRect(0,0,300,200);return c.toDataURL().split(',')[1]});
 await p.setInputFiles('#upload-orbit',{buffer:Buffer.from(data,'base64'),name:'test.png',mimeType:'image/png'});
 await p.waitForFunction(()=>document.querySelector('#quoteLogo').src.startsWith('data:image/png'));
 await p.click('[data-tab=menus]');await p.uncheck('.option:first-child input');await p.fill('.option:nth-child(2) input[type=text]','销售档案');
 for(const width of [320,390,1440]){
  await resize(width,830);
  for(const name of ['identity','branding','menus','domains']){
   await p.click('[data-tab='+name+']');
   assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'overflow '+width+name);
  }
 }
 await p.click('#apply');await p.waitForURL('**/settings?site=orbit&saved=1');
 await p.waitForSelector('#apply:enabled');
 assert.equal(await p.innerText('#tdBrand span'),'Build & Trade');
 assert.equal(await p.locator('#tdLinks summary').filter({hasText:'经营汇总'}).count(),0);
 assert.equal(await p.locator('#tdLinks summary').filter({hasText:'销售档案'}).count(),1);
 const stored=await (await mf.dispatchFetch(url,{headers:auth})).json();
 assert.equal(stored.revision,1);
 assert.equal(stored.brands.orbit.name,'Northwind');
 assert.equal(stored.brands.meadow.name,'Meadow');
 const values={name:stored.name,profiles:stored.brands,images:stored.images,revision:0};
 assert.equal((await post(values)).status,409);
 assert.equal((await post({...values,revision:1,images:{icon:'data:image/svg+xml,test'}})).status,400);
 const template=await mf.dispatchFetch(origin+'/api/crm/export/template?site=orbit',{headers:auth});
 assert.equal(template.status,200);assert.match(await template.text(),/样品工艺,型号,材质,尺寸,数量/);
 const logo=origin+'/settings-assets/orbit.png?rev=1';
 assert.equal((await mf.dispatchFetch(logo)).status,403);
 assert.equal((await mf.dispatchFetch(logo,{headers:auth})).status,200);
 await open('/crm?site=orbit');await p.waitForSelector('#tdShell');
 assert.equal(await p.inputValue('#tdScope'),'orbit');
 assert.equal(await p.locator('#tdScope option:checked').innerText(),'Northwind');
 assert.equal(await p.evaluate(()=>window.tdBrands.orbit.currency),'EUR');
 const result=await p.evaluate(async()=>{
  const source=document.querySelector('script[src^="/crm-assets/app.js"]');
  const url=source.src.replace('/app.js','/quote-export.js');
  await new Promise((ok,no)=>{const script=document.createElement('script');script.src=url;script.onload=ok;script.onerror=no;document.head.append(script)});
  const pdf=await renderQuotePDF({site:'orbit',number:'TEST-100',kind:'quotation',brand:'Northwind',buyerName:'Sample',sellerName:'Northwind Studio',
    issued_on:'2026-01-02',valid_until:'',currency:'USD',revision:1,flags:'DRAFT',items:[{qty:'50',unit_price:'5.00',tax:'0',discount:'0',total:'250.00',name:'Box',unit:'pcs'}],
    net:'250.00',tax_amount:'0.00',total:'250.00',words:'Two hundred fifty dollars'});
  const s=await pdf.blob.text();
  return [s.startsWith('%PDF'),s.includes('/Logo Do'),s.includes('/Subtype /Image')];
 });
 assert.deepEqual(result,[true,true,true]);
 await open('/crm?site=meadow');
 assert.equal(await p.locator('#tdScope option:checked').innerText(),'Meadow');
 assert.equal(await p.locator('#tdLinks summary').filter({hasText:'经营汇总'}).count(),1);
 assert.deepEqual(errors,[]);
 console.log('PASS saved names, visibility, per-brand defaults, private PNGs, CAS, owner, CSRF, all settings tabs 320–1440');
}
