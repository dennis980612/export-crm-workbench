// Runs only with an in-memory Miniflare database. No Cloudflare credentials.
const path=require('node:path');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {build}=require('esbuild');
const {Miniflare}=require('miniflare');

(async()=>{
 const source=p=>fs.readFileSync(path.join(__dirname,p),'utf8');
 const worker=source('../core/private.mjs');
 const bounded=worker.slice(worker.indexOf('async function bounded('),worker.indexOf('const redirect='));
 const {outputFiles}=await build({stdin:{resolveDir:__dirname,contents:bounded+`
   import {crmRoute,crmOverview} from './route.mjs';
   export default {async fetch(req,env){
     const url=new URL(req.url);
     if(url.pathname==='/summary')return Response.json(await crmOverview(env.CRM));
     const headers={'X-Robots-Tag':'noindex','Cache-Control':'no-store'};
     if(url.searchParams.has('parallel')){
       const db=env.CRM;
       let pending=false;
       const crm={prepare:sql=>db.prepare(sql),async batch(list){
         pending=true;
         try{return await db.batch(list);}finally{pending=false;}
       }};
       const mail=site=>[{site,deal_id:1,pending},{site,deal_id:777},{site:'meadow',deal_id:1}];
       return crmRoute(req,url,{CRM:crm},headers,bounded,mail);
     }
     return crmRoute(req,url,env,headers,bounded,()=>{throw Error('Mail unavailable')});
   }};`},format:'esm',bundle:true,write:false,loader:{'.html':'text','.css':'text','.js':'text'}});
 const mf=new Miniflare({host:'127.0.0.1',port:0,script:outputFiles[0].text,modules:true,compatibilityDate:'2026-01-10',
   d1Databases:['CRM'],d1Persist:false,outboundService:()=>{throw Error('External access disabled')}});
 const base='https://desk.example.invalid';
 const send=(path,options={})=>mf.dispatchFetch(base+path,options);
 const headers=rev=>({'Origin':base,'X-ExportCRM':'1','X-CRM-Revision':String(rev)});
 const post=(kind,data,rev)=>send('/api/crm/'+kind,{method:'POST',headers:{...headers(rev),'Content-Type':'application/json'},body:JSON.stringify(data)});
 async function json(response,status=200){
   const r=await response,data=await r.json();
   assert.equal(r.status,status,JSON.stringify(data).slice(0,150));
   if(status!==200)assert.ok(data.error);
   return data;
 }
 const site='orbit';
 const read=(brand=site)=>json(send('/api/crm?site='+brand));
 try{
   const db=await mf.getD1Database('CRM');
   await db.exec(source('schema.sql').trim().replace(/\s+/g,' ').replaceAll('; ',';\n'));
   assert.equal((await read()).revision,0);assert.equal((await read('meadow')).revision,0);
   await json(send('/api/crm?site=beacon'),400);
   await json(send('/api/crm/customer',{method:'POST',body:'{}'}),403);
   const input={site,name:'Demo',email:'demo@example.invalid',grade:'A'};
   const concurrent=await Promise.all([post('customer',input,0),post('customer',{...input,email:'other@example.invalid'},0)]);
   assert.deepEqual(concurrent.map(r=>r.status).sort(),[200,409]);
   const {id:customer_id}=await json(concurrent.find(r=>r.status===200));
   assert.equal(customer_id,1);
   const first=await read();
   assert.equal(first.customers.length,1);
   assert.equal(first.mailAvailable,false);
   await json(post('customer',{...input,email:first.customers[0].email.toUpperCase()},1),400);
   const deal={site,customer_id,title:'Project',stage:'new',next_step:'Reply',due:'2020-01-01'};
   await json(post('deal',{...deal,site:'meadow'},0),400);
   const {id:deal_id}=await json(post('deal',deal,1));
   const withMail=await json(send('/api/crm?site='+site+'&parallel=1'));
   assert.equal(withMail.mailAvailable,true);
   assert.deepEqual(withMail.emails,[{site,deal_id,pending:true}]);
   const log={site,deal_id,channel:'note',text:'Quoted',next_step:'Sample',due:'2020-01-02'};
   const savedLog=await json(post('log',log,2));
   await json(post('log',log,2),409);
   const line={name:'Demo',qty:'3',unit_price:'0.335',tax:'5',discount:'10'};
   const quote={site,deal_id,currency:'USD',items:[line],status:'draft',valid_until:'2099-01-01'};
   const {id}=await json(post('quote',quote,3));
   await json(post('quote',{...quote,revise_id:id},4));
   const state=await read();
   assert.equal(state.revision,5);
   assert.equal(state.logs.length,1);
   assert.deepEqual(savedLog.log,state.logs[0]);
   assert.equal(state.deals[0].due,log.due);
   assert.deepEqual(state.quotes.map(q=>[q.revision,q.total,q.is_latest]),[[2,'0.96',true],[1,'0.96',false]]);
   const csv='品牌,联系人,邮箱,询盘标题,下一步,跟进日期,合金\r\nmeadow,陈,A@example.invalid,Profile,Review,2020-10-01,6061';
   const form=new FormData();
   form.append('file',new Blob([csv],{type:'text/csv'}),'list.csv');
   const upload=await new Request(base,{method:'POST',body:form});
   const result=await json(send('/api/crm/import?site=meadow',{method:'POST',
     headers:{...headers(0),'Content-Type':upload.headers.get('content-type')},body:await upload.arrayBuffer()}));
   assert.deepEqual([result.customers,result.deals,result.revision],[1,1,1]);
   const raw=async(text,rev)=>{
     const body=new FormData();body.append('file',new Blob([text],{type:'text/csv'}),'list.csv');
     const upload=new Request(base,{method:'POST',body});
     return send('/api/crm/import?site=meadow',{method:'POST',
       headers:{...headers(rev),'Content-Type':upload.headers.get('content-type')},body:await upload.arrayBuffer()});
   };
   const upload2=await json(raw(csv+'\r\nmeadow,A,a@example.invalid,Next,Call,2099-02-28,6063',1));
   assert.deepEqual([upload2.customers,upload2.deals,upload2.skipped],[0,1,1]);
   await json(raw(csv,1),409);
   await json(raw(csv+'\r\nmeadow,B,b@example.invalid,Bad,Check,2099-02-29,6063',2),400);
   const imported=await read('meadow');
   assert.equal(imported.customers.length,1);
   assert.notEqual(imported.customers[0].id,customer_id);
   assert.equal(imported.deals[0].specs.alloy,'6063');
   assert.equal(imported.deals[1].customer_id,imported.customers[0].id);
   assert.equal(imported.revision,2);
   const csvResponse=await send('/api/crm/export/deals?site=meadow');
   assert.match(csvResponse.headers.get('content-disposition'),/meadow-deals/);
   const output=await csvResponse.text();
   assert.match(output,/6061/);
   assert.doesNotMatch(output,/Project/);
   const flags={crm_today:0,crm_late:1,customer_due:0};
   assert.deepEqual(await json(send('/summary')),{orbit:{active:1,due:1,...flags},meadow:{active:2,due:1,...flags}});
   assert.equal((await read()).revision,5);assert.equal((await read('meadow')).revision,2);
   const quote_id=state.quotes[0].id;
   const cost={site,quote_id,line_index:0,unit_cost:"0.251001",extra_cost:"1",target_margin:"25"};
   await json(post('cost',{...cost,site:'meadow'},2),400);
   await json(post('cost',{...cost,target_margin:'100'},5),400);
   await json(post('cost',{...cost,line_index:1},5),400);
   await json(post('cost',cost,5));
   await json(post('cost',cost,5),409);
   await json(post('cost',{...cost,extra_cost:'0'},6));
   const saved=await read();
   assert.equal(saved.costs.length,1);assert.equal(saved.costs[0].unit_cost,cost.unit_cost);
   assert.equal(saved.costs[0].extra_cost,'0');
   assert.equal((await read('meadow')).costs.length,0);
   assert(!(await (await send('/api/crm/export/quotes?site=orbit')).text()).includes(cost.unit_cost));
   await json(post('quote',{site,id:quote_id,status:'sent'},7));
   const sent_on=(await read()).quotes[0].sent_on;
   assert(sent_on);
   await json(post('reminder',{site,quote_id,sent_on,follow_on:'2090-01-03',reply_on:sent_on},8));
   assert.equal((await read()).quotes[0].reply_on,sent_on);
   await json(post('reminder',{site,quote_id,sent_on:'2000-01-01'},9),400);
   console.log('PASS cost update, exports, tenant scope, sent date, reminder and stale writes');
   console.log('PASS D1 CRM concurrency, brand isolation, duplicate email, quote revisions, logs, multipart + text CSV, exports and homepage counts');
   const migration=source('upgrade-contacts.sql').trim().replace(/\s+/g,' ').replaceAll('; ',';\n');
   await db.exec(migration);
   await db.exec(migration);
   assert.deepEqual((await read()).deals[0].contacts,[{customer_id,role:'other'}]);
   const tech=await json(post('customer',{site,name:'Engineer',email:'eng@example.invalid'},9));
   const finance=await json(post('customer',{site,name:'Finance'},10));
   const people=[{customer_id:tech.id,role:'technical'},{customer_id,role:'procurement'},{customer_id:finance.id,role:'finance'}];
   const many={...deal,title:'One order',customer_id:finance.id,contacts:people};
   for(const contacts of [null,[],[people[0]],[...people,people[0]],[...people,{customer_id:imported.customers[0].id}],
                         [...people,{customer_id:987654}],[...people,{customer_id:true}],[{customer_id:finance.id,role:'unknown'}]]){
     await json(post('deal',{...many,contacts},11),400);
   }
   const one=await json(post('deal',many,11));
   const expected=[people[2],people[1],people[0]];
   const current=async()=> (await read()).deals.find(d=>d.id===one.id);
   assert.deepEqual((await current()).contacts,expected);
   assert.equal((await current()).title,many.title);
   const legacy={...deal,title:many.title,id:one.id,customer_id:finance.id,note:'old desktop update'};
   await json(post('deal',legacy,12));
   assert.deepEqual((await current()).contacts,expected);
   await json(post('deal',{...legacy,customer_id},13),400);
   const updated={...many,id:one.id,customer_id,contacts:people.slice(0,2)};
   await json(post('deal',updated,13));
   await json(post('deal',{...many,id:one.id},13),409);
   assert.deepEqual((await current()).contacts,[people[1],people[0]]);
   await json(post('quote',{...quote,deal_id:one.id},14));
   await json(post('deal',{...many,id:one.id},15),400);
   const replaced={...updated,contacts:[people[2],people[1]]};
   await json(post('deal',replaced,15));
   assert.deepEqual((await current()).contacts,[people[1],people[2]]);
   const stateCopy=await read();
   assert.equal(stateCopy.deals[0].id,one.id);
   assert.equal(stateCopy.deals[0].customer_id,customer_id);
   assert.equal(stateCopy.quotes.filter(q=>q.deal_id===one.id).length,1);
   assert.deepEqual(stateCopy.deals[0].contacts,[people[1],people[2]]);
   assert.equal((await read('meadow')).revision,2);
   console.log('PASS D1 contact migration, multiple contacts, legacy edits, primary lock, stale and cross-brand rejections');
   const threads=source('upgrade-threads.sql').trim().replace(/\s+/g,' ').replaceAll('; ',';\n');
   await db.exec(threads);
   await db.exec(threads);
   assert.equal((await current()).thread_id,'');
   const {saveCRM}=await import('./model.mjs');
   const linked={...many,thread_id:'ab'.repeat(32)};
   const bound=await saveCRM(db,'deal',linked,stateCopy.revision);
   const after=await read();
   assert.equal(after.deals[0].id,bound.id);
   assert.equal(after.deals[0].thread_id,linked.thread_id);
   assert.deepEqual(after.deals[0].contacts,expected);
   await assert.rejects(saveCRM(db,'deal',linked,bound.revision),{publicStatus:400,message:/已关联其他询盘/});
   assert.deepEqual(await read(),after);
   console.log('PASS D1 thread migration, atomic link and duplicate rollback');
   const dueList=s=>json(send('/api/crm/followups?site='+s));
   const dueDate=(await dueList(site)).today;
   const prior=await json(send('/summary'));
   const set={site,id:customer_id,target:'customer',action:'set',next_step:'联系客户',due:dueDate};
   await json(post('followup',{...set,site:'meadow'},2),400);
   await json(post('followup',set,after.revision));
   await json(post('followup',set,after.revision),409);
   const overview=await json(send('/summary'));
   assert.equal(overview[site].crm_today,prior[site].crm_today+1);
   assert.equal(overview[site].customer_due,1);
   assert.equal(overview[site].due,prior[site].due);
   assert.deepEqual(overview.meadow,prior.meadow);
   const pending=await dueList(site);
   assert.equal(pending.items.filter(r=>r.target==='customer').length,1);
   assert.equal(pending.items.find(r=>r.target==='customer').next_step,'联系客户');
   assert.ok(!(await dueList('meadow')).items.some(r=>r.target==='customer'));
   await json(post('followup',{...set,action:'done',due:'',next_step:''},after.revision+1));
   assert.deepEqual(await json(send('/summary')),prior);
   await json(send('/api/crm/followups?site=orbit&site=meadow'),400);
   await json(send('/api/crm/followups?site=beacon'),400);
   console.log('PASS customer reminders in dashboard, single-brand lists, completion, preserved inquiry dates');
   const v=(await read()).revision;
   const a={line_index:0,unit_cost:'12.345678',extra_cost:'1.50',target_margin:'25'};
   const b={line_index:1,unit_cost:'0'};
   const priced={...quote,items:[line,{...line,name:'Other'}],costs:[a,b]};
   for(const costs of [[a,a],[a,{...b,unit_cost:''}],[a,{...b,line_index:2}],[a,{...b,unit_cost:'-4'}]]){
     await json(post('quote',{...priced,costs},v),400);
   }
   const beforeCost=await read();
   assert.equal(beforeCost.revision,v);
   const made=await json(post('quote',priced,v));
   const savedCost=await read();
   assert.equal(savedCost.quotes.length,beforeCost.quotes.length+1);
   assert.equal(savedCost.quotes[0].id,made.id);
   assert.equal(savedCost.costs.filter(c=>c.quote_id===made.id).length,2);
   assert.ok(!JSON.stringify(savedCost.quotes).includes(a.unit_cost));
   const batch={site,quote_id:made.id,costs:[{...a,unit_cost:'20'},{line_index:1,clear:true}]};
   await json(post('cost',{...batch,site:'meadow'},(await read('meadow')).revision),400);
   await json(post('cost',batch,v),409);
   await json(post('cost',batch,made.revision));
   const afterCost=await read();
   assert.deepEqual(afterCost.quotes,savedCost.quotes);
   assert.equal(afterCost.costs.filter(c=>c.quote_id===made.id).length,1);
   const remaining=afterCost.costs.find(c=>c.quote_id===made.id);
   assert.equal(remaining.unit_cost,'20');assert.equal(remaining.target_margin,'25');
   assert.equal(afterCost.costs.find(c=>c.quote_id===quote_id).unit_cost,cost.unit_cost);
   console.log('PASS atomic quote costs, revisions, stale edits, clearing, explicit zero, tenant isolation');
   // A legacy cost has no terms row. Reapplying the additive schema must preserve it.
   await runNoTerms();
   async function runNoTerms(){
     await db.prepare('DELETE FROM crm_cost_terms WHERE site=? AND quote_id=?').bind(site,made.id).run();
     await db.exec(source('schema.sql').trim().replace(/\s+/g,' ').replaceAll('; ',';\n'));
     const legacy=(await read()).costs.find(c=>c.quote_id===made.id);
     assert.deepEqual([legacy.unit_cost,legacy.cost_currency,legacy.fx_rate,legacy.supplier_id],['20','USD','1',null]);
   }
   const vendor={site,name:' ACME  Parts ',currency:'CNY',contact:'Buyer',email:'Vendor@Example.invalid',phone:'1234',note:'private margin',active:true};
   const rev=afterCost.revision;
   const created=await json(post('supplier',vendor,rev));
   const supplier_id=created.id;
   assert.deepEqual(created.supplier,{...vendor,id:supplier_id,name:'ACME  Parts',email:'vendor@example.invalid'});
   assert.deepEqual((await read()).suppliers,[created.supplier]);
   await json(post('supplier',{...vendor,name:'acme parts'},rev+1),400);
   await json(post('supplier',{...vendor,name:'Bad',currency:'BAD'},rev+1),400);
   await json(post('supplier',{site,id:supplier_id,active:false},rev),409);
   const otherRev=(await read('meadow')).revision;
   const otherVendor=await json(post('supplier',{...vendor,site:'meadow'},otherRev));
   await json(post('supplier',{site,id:otherVendor.id,active:false},rev+1),400);
   assert.equal((await read()).suppliers.length,1);
   const fx={...a,unit_cost:'68.600001',cost_currency:'CNY',fx_rate:'7.00000001',supplier_id};
   const price={...quote,currency:'EUR',costs:[fx]};
   for(const patch of [{fx_rate:undefined},{fx_rate:''},{fx_rate:'-1'},{fx_rate:'0.0'},{fx_rate:'1e-8'},{fx_rate:'1.000000001'},{fx_rate:'1234567890123'},
     {cost_currency:'EUR'},{cost_currency:'RMB'},{supplier_id:otherVendor.id},{supplier_id:0}]){
     await json(post('quote',{...price,costs:[{...fx,...patch}]},rev+1),400);
   }
   assert.equal((await read()).revision,rev+1);
   const quoted=await json(post('quote',price,rev+1));
   const stored=async()=> (await read()).costs.find(c=>c.quote_id===quoted.id);
   const oneFX=await stored();
   assert.deepEqual([oneFX.cost_currency,oneFX.fx_rate,oneFX.unit_cost,oneFX.supplier_id],['CNY',fx.fx_rate,fx.unit_cost,supplier_id]);
   const exported=await (await send('/api/crm/export/quotes?site='+site)).text();
   assert.doesNotMatch(exported,/ACME|private margin|68\.600001|7\.00000001/);
   const stopped=await json(post('supplier',{site,id:supplier_id,currency:'GBP',active:false},rev+2));
   assert.equal(stopped.supplier.active,false);
   assert.equal(stopped.supplier.contact,'Buyer');
   assert.deepEqual(await stored(),oneFX);
   await json(post('quote',price,rev+3),400);
   await json(post('cost',{...a,site,quote_id:quoted.id},rev+3),409);
   await json(post('cost',{...fx,site,quote_id:quoted.id,unit_cost:'12',fx_rate:'.2345'},rev+3));
   assert.equal((await stored()).fx_rate,'0.2345');
   await json(post('supplier',{site,id:supplier_id,active:true},rev+4));
   const revise=await json(post('quote',{...price,currency:'USD',revise_id:quoted.id,costs:[{...fx,fx_rate:'7.3'}]},rev+5));
   assert.equal((await stored()).fx_rate,'0.2345');
   assert.equal((await read()).costs.find(c=>c.quote_id===revise.id).fx_rate,'7.3');
   await json(post('cost',{site,quote_id:quoted.id,costs:[{line_index:0,clear:true}]},revise.revision));
   assert.equal(await stored(),undefined);
   assert.equal(await db.prepare('SELECT 1 FROM crm_cost_terms WHERE site=? AND quote_id=?').bind(site,quoted.id).first(),null);
   console.log('PASS supplier deactivation, isolation, legacy rows, FX validation, snapshots, quote separation and cost deletion');
 }finally{await mf.dispose()}
})().catch(err=>{console.error(err.stack?.slice(0,700));process.exitCode=1});
