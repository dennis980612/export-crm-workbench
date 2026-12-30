'use strict';
module.exports=async({mf,origin,auth,assert,p,open,resize,png,errors})=>{
 const db=await mf.getD1Database('CRM');
 const insert=(sql,...values)=>db.prepare(sql).bind(...values).run();
 const ask=async (site,text)=>{
   const r=await mf.dispatchFetch(origin+'/api/assistant',{method:'POST',headers:{...auth,Origin:origin,'X-ExportCRM':'1','Content-Type':'application/json'},body:JSON.stringify({mode:'lookup',site,text})});
   assert.equal(r.status,200,text);return r.json();
 };
 for(const [site,id] of [['orbit',12],['meadow',34]]){
   for(const i of [id,id+1])await insert("INSERT INTO crm_customers(id,site,name,email,company,created,phone,country,note) VALUES(?,?,?,?,'示例工业','2026-10-29','','','')",i,site,'Buyer '+i,'user'+i+'@example.invalid');
   for(const i of [id,id+1,id+2]){
     await insert("INSERT INTO crm_deals VALUES(?,?,'2026-10-30',?,?,'won','2026-12-28','mail','','','','{}')",i,site,id,'Order '+i);
     await insert("INSERT INTO crm_orders VALUES(?,?,?,'2026-12-28','1200.00','USD','7.20','mail',?,'')",site,i,'PO-'+(i===id?'2026-11-A01':'2026-11-A01'+i),+(i===id));
   }
   await insert("INSERT INTO crm_deal_contacts VALUES(?,?,?,'finance')",site,id,id+1);
   await insert("INSERT INTO crm_deal_trash(site,deal_id,removed) VALUES(?,?,'now')",site,id+2);
   for(const [kind,amount,removed] of [['purchase','6000.00',''],['freight','240.00',''],['receipt','400.00',''],['receipt','100.00','old']]){
     const paid=kind==='receipt';
     await insert("INSERT INTO crm_entries(site,deal_id,kind,date,amount,currency,rate,note,removed) VALUES(?,?,?,'2026-12-29',?,?,?,'',?)",site,id,kind,amount,paid?'USD':'CNY',paid?'7.20':'1',removed);
   }
 }
 for(const [site,id] of [['orbit',12],['meadow',34]]){
   const all=await ask(site,'全部订单利润');
   assert.equal(all.rows.length,2);
   const partial=all.rows.find(r=>r.title==='Order '+(id+1));
   assert.match(partial.body,/待核齐|未核齐/);
   const one=await ask(site,'PO-2026-11-A01 订单毛利');
   assert.equal(one.rows.length,1);
   const row=one.rows[0];
   assert.equal(row.title,'Order '+id);assert.match(row.body,/USD 400\.00.*USD 800\.00/);
   assert.match(row.body,/6,?240\.00.*2,?400\.00.*27\.8%/);
   assert.equal(row.href,'/operations?site='+site+'&view=orders&deal='+id);
   assert.equal((await ask(site,'2026年12月 订单利润')).rows.length,2);
   assert.equal((await ask(site,'2026年10月 询盘转化率')).rows.length,2);
   assert.equal((await ask(site,'2026年10月 订单利润')).rows.length,0);
   assert.equal((await ask(site,'user'+(id+1)+'@example.invalid 订单利润')).rows.length,1);
   assert.equal((await ask(site,'全部报价利润')).rows.length,0);
   const mail=await mf.getD1Database('MAIL_DB'),box=crypto.randomUUID(),own='sales@'+site+'.example.invalid',peer='user'+id+'@example.invalid';
   await mail.prepare("INSERT INTO mail_accounts(id,site,account,purpose,provider,sealed,updated,started) VALUES(?,?,?,'customer','tencent','fixture','now',1)").bind(box,site,own).run();
   for(const [uid,age,subject] of [[1,10,'M12 sample'],[2,8,'M8 cable'],[3,2,'M16 trial']]){
     await mail.prepare("INSERT INTO mail_headers VALUES(?,'sent',?,?,?,?,?,?,0)").bind(box,uid,new Date(Date.now()-age*86400000).toISOString(),subject,own,peer,'<'+uid+'@example.invalid>').run();
   }
   const pending=await ask(site,'超过 7 天未回复的客户');
   assert.equal(pending.rows.length,1);
   assert.match(pending.rows[0].body,/M12 sample/);assert.match(pending.rows[0].body,/M8 cable/);
   assert.doesNotMatch(pending.rows[0].body,/M16 trial/);
   await resize(site==='orbit'?1440:390,890);await open('/assistant?site='+site);
   await p.click('[data-query="全部订单利润"]');
   await p.waitForSelector('#records article');
   assert.equal(await p.locator('#records article').count(),2);
   assert.match(await p.innerText('#records'),/27\.8%/);
   assert.ok(await p.locator('#records a').evaluateAll((items,site)=>items.every(el=>new URL(el.href).searchParams.get('site')===site),site));
   await png('orders-query-'+site);
 }
 assert.deepEqual(errors,[]);
 console.log('PASS actual orders vs quotation, dates, receipt, margin, precise number, multi-contact and tenant isolation');
};
