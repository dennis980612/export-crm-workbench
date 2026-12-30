// In-memory D1, isolated browser and a fake chat endpoint; no live customer or provider.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {build}=require('esbuild'),{Miniflare}=require('miniflare');
const {chromium}=require('playwright');
const read=file=>fs.readFileSync(path.join(__dirname,file),'utf8');
const base='https://fixture.invalid',site='orbit',other='meadow',api=base+'/api/assistant';
const makeDate=(offset,hour=8)=>new Date(Date.now()+8*3600000+offset*86400000).toISOString().slice(0,10)+' '+String(hour).padStart(2,'0')+':00:00';
const today=makeDate(0).slice(0,10);
const worker=String.raw`
import {assistant} from './route.mjs';
import {calls} from '../models/chat.mjs';
export default {async fetch(req,env){
 const url=new URL(req.url);
 if(url.pathname==='/mock')return Response.json(calls);
 return await assistant(req,url,env,{'X-Robots-Tag':'noindex'},async req=>req.arrayBuffer())||new Response(null,{status:404});
}};`
;(async()=>{
 const bundle=await build({stdin:{resolveDir:__dirname,contents:worker},bundle:true,write:false,platform:'browser',format:'esm',
  loader:{'.js':'text','.html':'text','.css':'text'},plugins:[{name:'offline',setup(api){
   api.onResolve({filter:/models\/chat\.mjs$/},()=>({path:'mock',namespace:'mock'}));
   api.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:"export const calls=[]; export async function chat(env,input){calls.push(input);if(input.prompt==='limited')throw Object.assign(Error('额度已用完'),{publicStatus:429});return '<img src=external> Model result';}"}));
  }}]});
 const mf=new Miniflare({host:'127.0.0.1',port:0,modules:true,script:bundle.outputFiles[0].text,compatibilityDate:'2026-01-10',
   d1Databases:['CRM','MAIL_DB','DB'],outboundService:()=>{throw Error('external call')}});
 let browser;
 try{
   const db=await mf.getD1Database('DB'),mail=await mf.getD1Database('MAIL_DB'),crm=await mf.getD1Database('CRM');
   for(const [d,key] of [[crm,'crm'],[db,'business'],[db,'development'],[mail,'cloudmail'],[mail,'register']])
     await d.exec(read('../'+key+'/schema.sql').trim().replace(/\s+/g,' ').replaceAll(/; (?=CREATE|INSERT|UPDATE)/g,';\n'));
   const run=(d,s,...args)=>d.prepare(s).bind(...args).run();
   for(const [id,s,company,email] of [[1,site,'Factory A','buyer@example.org'],[2,site,'Factory A','finance@example.org'],[3,other,'Factory A','foreign@different.org']]){
     await run(crm,"INSERT INTO crm_customers VALUES(?,?,'now','Buyer',?,?,'','','','')",id,s,company,email);
   }
   for(const [id,brand,owner,stage,title] of [[1,site,1,'won','RFQ D12345'],[2,site,1,'review','RFQ D67890'],[3,other,3,'won','Other brand']]){
     await run(crm,"INSERT INTO crm_deals VALUES(?,?,?,?,?,?,'web',?,'','','','{}')",id,brand,makeDate(0),owner,title,stage,today);
   }
   await run(crm,"INSERT INTO crm_deal_contacts VALUES(?,1,2,'finance')",site);
   await run(crm,"INSERT INTO crm_logs VALUES(1,?,?,1,'Confirmed drawing','email','','')",site,makeDate(0));
   const identity='buyer@example.org';
   await run(mail,"INSERT INTO mail_accounts(id,site,account,purpose,provider,sealed,started,updated,last_sync) VALUES('customer',?,'sales@orbit.example.invalid','customer','gmail','no-access',1,'now','2026-12-29')",site);
   for(const [uid,subject,address,offset,folder] of [
     [1,'RFQ D12345',identity,-10,'inbox'],[2,'Unanswered','a@b.org',-8,'sent'],[3,'Recent','two@b.org',-2,'sent'],
     [4,'Replied','c@d.org',-9,'sent'],[5,'Re: Replied','c@d.org',-4,'inbox'],[6,'Unsubscribe','no@d.org',-10,'sent'],
     [7,'PO AB1234',identity,-10,'sent'],[8,'Other unanswered','a@b.org',-12,'sent'],
     [9,'Previous message','recent@example.org',-12,'sent'],[10,'Follow up','recent@example.org',-2,'sent']
   ]){
     const local='sales@orbit.example.invalid',sent=folder==='sent';
     await run(mail,'INSERT INTO mail_headers VALUES(?,?,?,?,?,?,?,?,1)','customer',folder,uid,makeDate(offset),subject,sent?local:address,sent?address:local,'<m'+uid+'>');
   }
   await run(db,"INSERT INTO dev_do_not_contact VALUES('no@d.org','x')");
   await run(crm,"INSERT INTO crm_deal_mail_refs VALUES(?,1,?,'<m1>','AB1234')",site,identity);
   await run(mail,"INSERT INTO mail_facts VALUES('customer','inbox',1,?,'contact',?,'',1)",site,JSON.stringify({email:identity,stage:'order'}));
   await run(mail,"INSERT INTO mail_ocr(site,box,folder,uid,result) VALUES(?,'customer','inbox',1,?)",site,JSON.stringify({verifiedPrices:{site,deal_id:1,label:'Ref D12345',currency:'EUR',items:[{qty:'300',unit_price:'4.39'}]}}));
   const calls=async()=>mf.dispatchFetch(base+'/mock').then(r=>r.json());
   async function ask(text,mode='lookup',brand=site,status=200,origin=base){
     const r=await mf.dispatchFetch(api,{method:'POST',headers:{'Content-Type':'application/json',Origin:origin,'X-ExportCRM':'1'},
       body:JSON.stringify({mode,site:brand,text,language:'英语'})});
     const data=await r.json();assert.equal(r.status,status,JSON.stringify(data).slice(0,110));return data;
   }
   const unchanged=async()=>Promise.all([crm.prepare('SELECT * FROM crm_deals').all(),mail.prepare('SELECT unread FROM mail_headers').all()].map(async p=>(await p).results));
   const initial=await unchanged();
   const ratio=await ask('分析本月 Orbit 的询盘转化率。');
   assert.match(ratio.title,/50\.00%/);assert.equal(ratio.rows.length,2);
   const orders=await ask('帮我整理 Factory A 的全部历史订单。');
   assert.equal(orders.rows.length,1);assert.match(orders.rows[0].body,/Confirmed drawing/);
   assert.match(orders.rows[0].body,/EUR 1317\.00/);assert.doesNotMatch(JSON.stringify(orders),/Other brand/);
   assert.equal((await ask('finance@example.org')).rows.length,1);
   const unknown=await ask('Factory A 这笔订单赚了多少钱？');
   assert.match(unknown.rows.find(x=>x.title.includes('D12345')).body,/还没有正式报价/);
   const unregistered=await ask('超过 7 天未回复的未建档联系人');
   assert.equal(unregistered.rows.length,1);assert.equal(unregistered.rows[0].title,'a@b.org');
   assert.equal((await ask('超过 7 天未回复的客户')).rows.length,0);
   await run(crm,"INSERT INTO crm_customers VALUES(4,?,'now','Alice','Buyer Inc','a@b.org','','','','')",site);
   const waiting=await ask('帮我找出超过七天没有回复的客户。');
   assert.equal(waiting.rows.length,1);assert.equal(waiting.rows[0].title,'a@b.org');
   assert.equal((await ask('Meadow 客户订单')).rows,undefined);
   await ask('test','lookup','beacon',400);await ask('test','ask',site,403,'https://other.invalid');
   assert.deepEqual(await calls(),[]);
   const items=JSON.stringify([{name:'Cable',qty:'10',unit_price:'10',discount:'10'}]);
   for(const n of [1,2])await run(crm,"INSERT INTO crm_quotes(id,site,created,deal_id,number,revision,currency,valid_until,terms,note,status,items,total,net,tax_amount) VALUES(?,?,'now',1,'QABCD',?,'EUR',?,'','','sent',?,'99.00','90.00','9.00')",n,site,n,today,items);
   assert.match((await ask('D12345 毛利率')).rows[0].body,/待填成本/);
   await run(crm,"INSERT INTO crm_costs VALUES(1,?,2,0,'6','3','0')",site);
   const value=(await ask('Factory A 毛利率')).rows.find(x=>x.title.includes('D12345')).body;
   assert.match(value,/EUR 27\.00.*30\.00%/);assert.doesNotMatch(value,/V1/);
   await run(crm,"UPDATE crm_costs SET unit_cost='0',extra_cost='0' WHERE id=1");
   assert.match((await ask('D12345 毛利率')).rows[0].body,/100\.00%/);
   await run(crm,"UPDATE crm_costs SET unit_cost='10',extra_cost='0' WHERE id=1");
   assert.match((await ask('D12345 毛利率')).rows[0].body,/−10\.00.*−11\.11%/);
   await run(crm,"UPDATE crm_costs SET unit_cost='30',extra_cost='37.50' WHERE id=1");
   await run(crm,"INSERT INTO crm_cost_terms(site,quote_id,line_index,cost_currency,fx_rate) VALUES(?,2,0,'CNY','7.5')",site);
   assert.match((await ask('D12345 毛利率')).rows[0].body,/成本 EUR 45\.00.*毛利 EUR 45\.00.*50\.00%/);
   assert.deepEqual(await unchanged(),initial);assert.deepEqual(await calls(),[]);
   for(const mode of ['summary','translate','draft','ask'])await ask('Test text',mode);
   assert.doesNotMatch(JSON.stringify(await calls()),/Factory A|D12345|buyer@example/);
   await ask('limited','ask',site,429);
   console.log('PASS read-only brand isolation, unresolved clients, deterministic profit and conversion, email and model boundaries');
   browser=await chromium.launch({executablePath:process.env.BROWSER_PATH,headless:true});
   for(const width of [1440,390,320]){
     const page=await browser.newPage({viewport:{width,height:855},offline:true,serviceWorkers:'block'});
     page.setDefaultTimeout(3500);
     const errors=[];
     page.on('pageerror',e=>errors.push(e.message));
     await page.route('**/*',async route=>{
       const req=route.request(),url=new URL(req.url()),headers=req.headers();
       if(url.origin!==base){errors.push('network request');return route.abort();}
       const uri=url.pathname,q=uri.startsWith('/nav-assets/');
       if(q){
         const nav=n=>read('../navigation/'+n);
         if(uri==='/nav-assets/mark.svg')return route.fulfill({contentType:'image/svg+xml',body:nav('mark.svg')});
         const source=uri.endsWith('.css')?['all.css','overview.css','crm.css'].map(nav).join('\n'):uri.endsWith('all.js')?nav('all.js').replace('/*TD_ICONS*/{}',()=>JSON.stringify(JSON.parse(nav('icons.json')))):'';
         return route.fulfill({contentType:uri.endsWith('.css')?'text/css':'text/javascript',body:source});
       }
       const r=await mf.dispatchFetch(req.url(),{method:req.method(),headers,body:req.postData()||undefined});
       let body=await r.text();
       if(uri==='/assistant')body=body.replace('</title>','</title>'+read('../navigation/route.mjs').match(/const html='([^']*nav-assets[^']*)';/)[1]);
       return route.fulfill({status:r.status,contentType:r.headers.get('content-type')||'text/plain',body});
     });
     await page.goto(base+'/assistant?site='+site);
     await page.click('#suggestions button[data-query="本月询盘转化率"]');await page.waitForSelector('#result');
     assert.match(await page.textContent('#title'),/50\.00%/);
     await page.click('[data-mode=draft]');await page.fill('#prompt','Test letter');await page.click('#run');
     await page.waitForSelector('#result');assert.match(await page.textContent('#answer'),/<img/);assert.equal(await page.locator('#result img').count(),0);
     assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);
     await page.selectOption('#site',other);await page.waitForURL(base+'/assistant?site='+other);
     await page.fill('#prompt','全部历史订单');await page.press('#prompt','Enter');await page.waitForSelector('#result');
     assert.match(await page.textContent('#result'),/Other brand/);assert.doesNotMatch(await page.textContent('#result'),/D12345/);
     assert.deepEqual(errors,[]);await page.close();
     console.log('PASS '+width+' lookup, draft, text escaping, responsive layout and switching brands');
   }
 }finally{if(browser)await browser.close();await mf.dispose();}
})().catch(e=>{console.error(e.stack?.slice(0,1150));process.exitCode=1});
