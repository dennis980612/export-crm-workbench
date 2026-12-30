import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {parseQuote} from './parse.mjs';
import {reader} from './route.mjs';

test('PI, PO, quantity and unit price versus line and order totals',()=>{
 const r=parseQuote('Proforma Invoice PI-TEST01\n1 M12 female 40 pcs USD 2.92 USD 116.80\n2 M12 male 8 pcs USD 4.63 USD 37.04\nTotal quantity 48 pcs\nTOTAL AMOUNT PAYABLE USD 153.84',{});
 assert.equal(r.document.kind,'pi');assert.equal(r.items.length,2);
 assert.equal(r.document.calculated_total,r.document.total);assert.equal(r.document.total,'153.84');
 assert.equal(r.items[0].unit_price,'2.92');assert.equal(r.currency,'USD');
 assert.equal(parseQuote('Purchase Order #A001\nM8 20 pcs USD 3.00',{}).document.kind,'po');
 assert.equal(parseQuote('PI #A001\nPO #C001',{}).document.kind,'ambiguous');
});
test('bilingual tables, manual validity and tax',()=>{
 const r=parseQuote('有效期至 2028年02月29日\n产品名称\t型号\t数量\t单价(人民币)\t折扣\t税率\t金额\n工业型材\t6063-T5\t200 kg\t25.50\t2%\t13%\t5647.74',{});
 assert.equal(r.valid_until,'2028-02-29');assert.equal(r.currency,'CNY');
 assert.equal(r.items[0].name,'6063-T5 · 工业型材 (kg)');assert.equal(r.items[0].tax,'13');
 const text='Product | Qty | Unit Price (USD)\nA | 1,000 | 3.45\nA | 2,000 | 3.15';
 assert.equal(parseQuote(text,{}).items.length,2);
});
test('reject guessed values, missing columns, double prices, mixed currency, freight and referenced totals',()=>{
 for(const text of ['M12 500 pcs USD 5.25/100','Target price: 100 pcs @ USD 2.90','Total USD 350.00',
  'Product\tQty\tUnit price\tAmount\nP2\t20\t500','Product\tQty\tUnit price\nP2\t20\t',
  'Part\tQty\tPrice\tPrice\nP\t12\t2\t1','Freight 100 pcs USD 2','Part\tQty\tUnit\tUnit Price USD/kg\nP\t20\tpcs\t10',
  'Description\tQuantity\tAmount\nCable\t500\t1200','Cable 500 pcs @ USD 2.35/pc or 1000 pcs @ USD 2.00/pc',
  'Cable 500 pcs USD 2.35 USD 500.00','M8 100 pcs GBP 2.00\nM12 100 pcs USD 4.00']){
   const r=parseQuote(text,{});assert.deepEqual(r.items,[],text);assert.ok(r.warnings.length);
 }
});
test('history uses exact brand, account and direction, excludes trash, disabled and editorial accounts',async()=>{
 const db=new DatabaseSync(':memory:');
 for(const file of ['../cloudmail/schema.sql','../register/schema.sql'])db.exec(readFileSync(new URL(file,import.meta.url),'utf8'));
 const now=new Date().toISOString();
 for(const [id,site,purpose,enabled] of [['a','orbit','customer',1],['b','meadow','customer',1],['c','orbit','editor',1],['d','orbit','customer',0]]){
  db.prepare("INSERT INTO mail_accounts (id,account,site,purpose,enabled,provider,sealed,started,updated) VALUES(?,?,?,?,?,'gmail','mock',1,?)")
   .run(id,id+'@example.invalid',site,purpose,enabled,now);
  for(const folder of ['sent','inbox'])for(const uid of [1,2]){
   db.prepare('INSERT INTO mail_headers VALUES(?,?,?,?,?,?,?,?,0)').run(id,folder,uid,now,'Quote '+id+uid,'','',id+uid);
   const facts={stage:'quoted',email:folder+'@example.invalid',product:'M12',price:'USD 4.50',evidence:'Cable 20 pcs USD 4.50'};
   db.prepare("INSERT INTO mail_facts VALUES(?,?,?,?,?,?,'',1)").run(id,folder,uid,site,'contact',JSON.stringify(facts));
   if(uid===2)db.prepare("INSERT INTO mail_trash VALUES(?,?,?,?,'mock','lead',?)").run(site,id,folder,uid,now);
  }
 }
 const env={MAIL_DB:{prepare:sql=>{assert.match(sql,/^SELECT /);return {bind:(...args)=>({all:async()=>({results:db.prepare(sql).all(...args)})})};}}};
 const u=new URL('https://qa.invalid/api/quote-read');
 const params={mode:'history-list',site:'orbit',account:'a@example.invalid',days:365,folder:'sent'};
 const call=(changes={},origin=u.origin)=>reader(new Request(u,{method:'POST',headers:{Origin:origin,'X-ExportCRM':'1','Content-Type':'application/json'},
  body:JSON.stringify({...params,...changes})}),u,env,{},r=>r.arrayBuffer());
 const result=async changes=>{const r=await call(changes);assert.equal(r.status,200);return r.json();};
 assert.deepEqual((await result({mode:'history-boxes'})).accounts,[{account:'a@example.invalid'}]);
 const sent=await result(),incoming=await result({folder:'inbox'});
 assert.equal(sent.rows.length,1);assert.equal(sent.rows[0].subject,'Quote a1');assert.equal(sent.rows[0].peer,'sent@example.invalid');
 assert.equal(incoming.rows.length,1);assert.equal(incoming.rows[0].peer,'inbox@example.invalid');
 assert.notEqual(incoming.rows[0].fingerprint,sent.rows[0].fingerprint);
 for(const changes of [{filter:'nonexistent'},{site:'meadow'},{account:'b@example.invalid'},{account:'c@example.invalid'},{account:'d@example.invalid'}])
  assert.equal((await result(changes)).rows.length,0);
 for(const changes of [{site:'beacon'},{folder:'drafts'},{days:-1},{page:-5},{mode:'save'}])assert.equal((await call(changes)).status,400);
 assert.equal((await call({},'https://else.invalid')).status,403);db.close();
});
