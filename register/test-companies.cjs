'use strict';
// Offline register only. Every customer, deal, and mail source is synthetic.
const {chromium}=require('playwright'),assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const read=file=>fs.readFileSync(path.join(__dirname,file),'utf8');
const host='https://register.invalid';
async function run(browser,site,width){
  const page=await browser.newPage({offline:true,viewport:{width,height:820},acceptDownloads:true});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(4500);
  const rows=Array.from({length:44},(_,n)=>({site,key:'k'+n,name:'Buyer '+n,
    company:n===0?'Acme':n===42?' ACME ':n===43?'Wrong Source':n<3?'':'Factory '+n,
    email:'customer'+n+'@same.invalid',stage:n===0||n>41?'won':'pending_quote',
    deal_id:n===0||n===42?11:n===43?12:undefined,crm_id:n+1,product:n===43?'M16':'M12',
    last:'2026-12-28T00:00:00Z',count:1}));
  rows[1].stage='won';
  const threads=[0,42,43,1,2].map(n=>({
    site,id:'t'+n,keys:[rows[n].key],company:rows[n].company,title:rows[n].product,
    customer_id:n+1,deal_id:rows[n].deal_id,stage:rows[n].stage,last:rows[n].last,
    people:[{kind:'contact',email:rows[n].email}],count:1,events:[{subject:'Topic '+n}]
  }));
  await page.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(req.method()!=='GET'||url.origin!==host){errors.push(req.method());return route.abort();}
    if(url.pathname==='/')return route.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><div id="root"></div>'});
    if(url.pathname==='/register-assets/style.css')return route.fulfill({contentType:'text/css',body:read('style.css')});
    if(url.pathname==='/api/register'&&url.searchParams.get('site')===site){
      const key=url.searchParams.get('key');
      return route.fulfill({json:key?{site,row:rows.find(r=>r.key===key),events:[]}:
        {site,rows,threads,progress:{boxes:1,total:44,done:44,pending:0},today:'2026-12-29'}});
    }
    errors.push(url.pathname);return route.abort();
  });
  try{
    await page.goto(host);
    await page.addScriptTag({content:read('app.js')});
    await page.evaluate(({site,html})=>{
      const root=document.getElementById('root').attachShadow({mode:'open'});
      root.innerHTML=html;
      mountRegister(root,site,{hidden:()=>false,counts(){},companyFor:r=>r.deal_id===12?'Acme':r.company,
        linked:t=>t.deal_id?{id:t.deal_id,title:'PO '+t.deal_id,stage:'won'}:null,
        openDeal:d=>{window.opened=d.id}});
    },{site,html:read('index.html')});
    const toggle=page.locator('.company-toggle');
    await toggle.waitFor();
    assert.match(await page.innerText('#count'),/40 家公司 · 44 位联系人 · 成交 2 单 · 公司待补 2 人/);
    assert.match(await page.innerText('#rows'),/成交待核实/);
    assert.equal(await page.innerText('#page'),'第 1 / 2 页');
    await toggle.click();assert.equal(await page.locator('#rows .member:visible').count(),3);
    await page.locator('.member').nth(2).locator('button').first().click();
    await page.waitForSelector('#detail[open]');assert.match(await page.innerText('#heading'),/Buyer 43/);
    await page.click('#close');await page.click('#next');
    assert.equal(await page.locator('#rows tr:visible').count(),2);
    await page.fill('#query','acme');assert.match(await page.innerText('#count'),/1 家公司 · 3 位联系人 · 成交 2 单/);
    await page.fill('#query',rows[42].email);
    assert.equal(await page.locator('#rows tr:visible').count(),1);
    assert.match(await page.innerText('#count'),/1 家公司 · 1 位联系人 · 成交 1 单/);
    await page.click('#threads');assert.match(await page.innerText('#threadStats'),/2 笔询盘 · 成交 2 单 · 未关联 2 组/);
    assert.equal(await page.locator('.thread-card').count(),4);
    assert.equal(await page.locator('.thread-source').count(),2);
    await page.fill('#threadQuery',rows[42].email);
    assert.equal(await page.locator('.thread-card').count(),1);
    await page.locator('.thread-source summary').last().click();
    await page.locator('.thread-source .link:visible').filter({hasText:'核对往来'}).click();
    await page.waitForSelector('#detail[open]');assert.match(await page.innerText('#heading'),/Buyer 42/);
    await page.click('#close');await page.locator('.thread-card button.primary').click();
    assert.equal(await page.evaluate(()=>window.opened),11);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    assert.deepEqual(errors,[]);
    console.log('PASS register',site,width,'company pagination, verified deals, source contacts, independent inquiries, missing company');
  }finally{await page.close();}
}
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.BROWSER_PATH});
  try{for(const [site,width] of [['orbit',1440],['meadow',390],['orbit',320]])await run(browser,site,width);}
  finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
