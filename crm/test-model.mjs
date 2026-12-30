import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import test from 'node:test';
import {crmRevision,importCRM,readCRM,saveCRM} from './model.mjs';

const schema=readFileSync(new URL('./schema.sql',import.meta.url),'utf8');
const tc='orbit',ta='meadow';
const customer={name:'Demo',email:' Example@Demo.invalid ',grade:'A'};
const project={title:'M8',stage:'new',next_step:'核图',due:'2030-03-27'};
const line={name:'Part',qty:'3',unit_price:'0.335',discount:'10',tax:'5'};
const quote={currency:'USD',status:'draft',items:[line],valid_until:'2099-02-01'};
const invalid=action=>assert.rejects(action,{publicStatus:400});
const conflict=action=>assert.rejects(action,{publicStatus:409});

function fixture(t){
 const sql=new DatabaseSync(':memory:');
 t.after(()=>sql.close());
 sql.exec('PRAGMA foreign_keys=ON;'+schema);
 const db={
   prepare(text){
     const stmt=sql.prepare(text);
     return {bind:(...values)=>({first:async()=>stmt.get(...values),run:()=>({results:stmt.all(...values)})})};
   },
   async batch(queries){
     sql.exec('BEGIN');
     try{
       const results=queries.map(q=>q.run());
       sql.exec('COMMIT');
       return results;
     }catch(e){sql.exec('ROLLBACK');throw e}
   }
 };
 async function save(kind,fields,site=tc){
   const version=await crmRevision(db,site);
   const x=await saveCRM(db,kind,{...fields,site},version);
   assert.equal(x.revision,version+1);
   return x.id;
 }
 return {sql,db,save,read:(site=tc)=>readCRM(db,site)};
}
test('customer and project dates stay independent, done can schedule a next date, clear does not close the deal',async t=>{
 const {db,save,read}=fixture(t);
 const today=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
 const future=new Date(Date.now()+8*3600000+5*86400000).toISOString().slice(0,10);
 const customer_id=await save('customer',customer);
 const id=await save('deal',{...project,customer_id,title:'M12',due:future});
 const second=await save('deal',{...project,customer_id,title:'M16',due:today});
 const plan={action:'set',target:'customer',id:customer_id,due:today};
 await save('followup',plan);
 const target={id,target:'deal',action:'set',due:today};
 await save('followup',target);
 const initial=await read();
 assert.equal(initial.customers[0].next_step,'跟进客户');
 assert.equal(initial.deals.find(d=>d.id===id).next_step,project.next_step);
 for(const due of ['2023-02-29','2018-12-01','',null,123])await invalid(save('followup',{...target,due}));
 await invalid(save('followup',{...target,target:'quote'}));
 await invalid(save('followup',{...target,next_step:'x'.repeat(501)}));
 await invalid(save('followup',target,ta));
 await conflict(saveCRM(db,'followup',{...target,site:tc},initial.revision-1));
 assert.deepEqual(await read(),initial);
 await save('followup',{...target,action:'done',due:future,next_step:'确认样品'});
 const state=await read();
 assert.equal(state.deals.find(d=>d.id===id).due,future);
 assert.equal(state.deals.find(d=>d.id===second).due,today);
 assert.equal(state.logs[0].deal_id,id);
 assert.equal(state.logs[0].next_step,'确认样品');
 assert.equal(state.customers[0].due,today);
 await save('followup',{...plan,action:'done',due:future});
 const after=(await read()).customers[0];
 assert.equal(after.last_followed.slice(0,10),today);
 await save('followup',{...plan,action:'clear',due:''});
 await save('followup',{...target,action:'clear',due:''});
 const cleared=await read();
 assert.equal(cleared.customers[0].last_followed,after.last_followed);
 assert.equal(cleared.customers[0].due,'');
 const first=cleared.deals.find(d=>d.id===id);
 assert.equal(first.stage,'new');
 assert.equal(first.due,'');
 await save('deal',{...first,note:'项目仍在进行'});
 await save('deal',{...first,stage:'won'});
 await invalid(save('followup',target));
});
test('schema can run twice, globally unique ids and brand-only relationships',async t=>{
 const {sql,save,read}=fixture(t);
 const id=await save('customer',customer);
 const other=await save('customer',customer,ta);
 assert.notEqual(id,other);
 await invalid(save('customer',customer));
 await invalid(save('customer',{...customer,id},ta));
 await invalid(save('customer',{...customer,id,grade:'VIP'}));
 await invalid(read('beacon'));
 await save('customer',{name:'Updated',id,email:customer.email});
 sql.exec(schema);
 const state=await read();
 assert.equal(state.revision,2);
 assert.equal(state.customers[0].grade,'A');
 assert.equal(state.customers[0].email,'example@demo.invalid');
 assert.equal((await read(ta)).customers[0].name,customer.name);
 for(const data of [{customer_id:other},{customer_id:true},{specs:{alloy:'6061'}},{due:'2026-02-29'},{stage:'broken'},{next_step:''}]){
   await invalid(save('deal',{...project,customer_id:id,...data}));
 }
 const deal_id=await save('deal',{...project,customer_id:id,specs:{pins:'8'}});
 assert.deepEqual((await read()).deals[0].specs,{pins:'8'});
 await invalid(save('quote',{...quote,deal_id},ta));
 await invalid(save('log',{deal_id,text:'Hi',channel:'note'},ta));
 await invalid(save('deal',{...project,id:deal_id,customer_id:other},ta));
});

test('two concurrent writers and repeated requests cannot overwrite each other',async t=>{
 const {db,read}=fixture(t);
 const post=()=>saveCRM(db,'customer',{site:tc,name:'Anonymous'},0);
 const simultaneous=await Promise.allSettled([post(),post()]);
 assert.equal(simultaneous.filter(x=>x.status==='fulfilled').length,1);
 assert.equal(simultaneous.find(x=>x.status==='rejected').reason.publicStatus,409);
 await conflict(post());
 await conflict(saveCRM(db,'customer',{site:tc,name:'Old client'}));
 assert.equal((await read()).customers.length,1);
 assert.equal(await crmRevision(db,ta),0);
});

test('contacts belong to the deal, maintain legacy rows and prevent duplicate imports',async t=>{
 const {sql,db,save,read}=fixture(t);
 const buyer=await save('customer',customer);
 const foreign=await save('customer',customer,ta);
 const tech=await save('customer',{name:'Tech',email:'tech@example.invalid'});
 const finance=await save('customer',{name:'Finance'});
 const legacyId=await save('deal',{...project,customer_id:buyer});
 const members=[{customer_id:buyer,role:'procurement'},{customer_id:tech,role:'technical'},{customer_id:finance,role:'finance'}];
 const orderId=await save('deal',{...project,title:'Order',customer_id:finance,contacts:members});
 const second=await save('deal',{...project,title:'Transfer',customer_id:tech,contacts:[
   {customer_id:tech,role:'decision'},{customer_id:finance,role:'logistics'},{customer_id:buyer}
 ]});
 const {deals,revision}=await read();
 assert.deepEqual(deals.map(d=>d.id),[second,orderId,legacyId]);
 assert.deepEqual(deals.map(d=>d.contacts),[
   [{customer_id:tech,role:'decision'},{customer_id:buyer,role:'other'},{customer_id:finance,role:'logistics'}],
   [members[2],members[0],members[1]],[{customer_id:buyer,role:'other'}]
 ]);
 assert.throws(()=>sql.prepare('INSERT INTO crm_deal_contacts(site,deal_id,customer_id) VALUES(?,?,?)').run(tc,orderId,foreign),/FOREIGN KEY/);
 const update={...project,id:orderId,customer_id:buyer,contacts:members.slice(0,2)};
 const dup={customer:{name:'Incoming',email:'tech@example.invalid'},deal:{...project,title:'ORDER'}};
 assert.deepEqual(await importCRM(db,tc,[dup],revision),{customers:0,deals:0,skipped:1,revision});
 const snapshot=await read();
 sql.exec("CREATE TRIGGER no_links BEFORE INSERT ON crm_deal_contacts BEGIN SELECT RAISE(ABORT,'link conflict'); END;");
 await assert.rejects(save('deal',update),/link conflict/);
 await assert.rejects(save('deal',{...update,id:null}),/link conflict/);
 assert.deepEqual(await read(),snapshot);
 sql.exec('DROP TRIGGER no_links');
 const results=await Promise.allSettled([saveCRM(db,'deal',{site:tc,...update},revision),
   saveCRM(db,'deal',{site:tc,...update,contacts:[members[0]]},revision)]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
 assert.equal(results.find(r=>r.status==='rejected').reason.publicStatus,409);
 const final=await read();
 assert.equal(final.revision,revision+1);
 assert.deepEqual(final.deals[1].contacts,results[0].status==='fulfilled'?update.contacts:[members[0]]);
 assert.deepEqual(final.deals[0],deals[0]);
 assert.equal(final.customers.length,3);
});

test('thread links are optional, site-specific, unique and atomic with the inquiry and contacts',async t=>{
 const {sql,db,save,read}=fixture(t);
 const customer_id=await save('customer',customer);
 const tech=await save('customer',{name:'Tech'});
 const other=await save('customer',customer,ta);
 const thread_id='a'.repeat(64),replacement='1f'.repeat(32);
 const row={...project,customer_id};
 const contacts=[{customer_id},{customer_id:tech,role:'technical'}];
 const legacy=await save('deal',row);
 assert.equal((await read()).deals[0].thread_id,'');
 for(const bad of [null,0,false,thread_id.toUpperCase(),thread_id.slice(1),thread_id+'1','x'.repeat(64),[thread_id]]){
   await invalid(save('deal',{...row,thread_id:bad}));
 }
 const id=await save('deal',{...row,contacts,thread_id});
 await save('deal',{...row,id,note:'older client'});
 assert.equal((await read()).deals[0].thread_id,thread_id);
 assert.throws(()=>sql.prepare('INSERT INTO crm_deal_threads VALUES(?,?,?)').run(ta,id,thread_id),/FOREIGN KEY/);
 assert.throws(()=>sql.prepare('INSERT INTO crm_deal_threads VALUES(?,?,?)').run(tc,legacy,'A'.repeat(64)),/CHECK/);
 await save('deal',{...row,customer_id:other,thread_id},ta);
 await save('deal',{...row,id:legacy,thread_id:replacement});
 const snapshot=await read();
 for(const target of [legacy,undefined]){
   await assert.rejects(save('deal',{...row,id:target,title:'conflict',contacts,thread_id}),{publicStatus:400,message:/已关联其他询盘/});
 }
 assert.deepEqual(await read(),snapshot);
 await save('deal',{...row,id:legacy,thread_id:''});
 await save('deal',{...row,id,thread_id:replacement});
 await conflict(saveCRM(db,'deal',{site:tc,...row,id,thread_id:''},snapshot.revision));
 assert.deepEqual((await read()).deals.map(d=>d.thread_id),[replacement,'']);
 assert.equal((await read(ta)).deals[0].thread_id,thread_id);
});

test('Beijing midnight, stage aging, reminder CAS, rollback and closure',async t=>{
 const {sql,save,read}=fixture(t);
 let now=Date.parse('2026-12-31T15:59:59Z');
 t.mock.method(Date,'now',()=>now);
 const customer_id=await save('customer',customer);
 const deal={...project,customer_id};
 const id=await save('deal',deal);
 now+=1000;
 await save('deal',{...deal,id});
 assert.equal((await read()).deals[0].stage_since,'2026-12-31');
 await save('deal',{...deal,id,stage:'quoted'});
 assert.equal((await read()).deals[0].stage_since,'2027-01-01');
 now+=10*86400000;
 assert.equal((await read()).deals[0].aging,'warning');
 now+=5*86400000;
 assert.equal((await read()).deals[0].aging,'overdue');
 const note={deal_id:id,channel:'email',text:'Response'};
 const log={...note,next_step:'Send drawing',due:'2030-06-30',expected_reminder:{next_step:deal.next_step,due:deal.due}};
 await save('log',log);
 await conflict(save('log',log));
 const baseline=await read();
 assert.equal(baseline.deals[0].due,log.due);
 assert.equal(baseline.logs.length,1);
 sql.exec("CREATE TRIGGER stop BEFORE INSERT ON crm_logs BEGIN SELECT RAISE(ABORT,'storage error');END;");
 await assert.rejects(save('log',{...note,due:deal.due,next_step:deal.next_step}),/storage error/);
 sql.exec('DROP TRIGGER stop');
 assert.deepEqual(await read(),baseline);
 await save('deal',{...deal,id,stage:'won',due:'',next_step:''});
 await invalid(save('log',log));
 await save('log',note);
 assert.equal((await read()).deals[0].aging,'closed');
});

test('quote half-up by line, numeric limits, revisions, expiry and customer locking',async t=>{
 const {save,read}=fixture(t);
 t.mock.method(Date,'now',()=>Date.parse('2026-12-31T16:00:00Z'));
 const customer_id=await save('customer',customer);
 const deal_id=await save('deal',{...project,customer_id});
 const input={...quote,deal_id};
 for(const bad of [{qty:'0'},{qty:'NaN'},{unit_price:1.7},{unit_price:'1.0000001'},{tax:'101'},{discount:'-1'}]){
   await invalid(save('quote',{...input,items:[{...line,...bad}]}));
 }
 const id=await save('quote',{...input,total:'0',items:[line,{name:'t',qty:'1',unit_price:'.05',tax:'10'},{name:'d',qty:'1',unit_price:'0.05',discount:'10'}]});
 const q=(await read()).quotes[0];
 assert.equal(q.number,'QA-202701-0001');
 assert.deepEqual(q.items.map(i=>i.total),['0.96','0.06','0.04']);
 assert.deepEqual([q.net,q.tax_amount,q.total],['1.00','0.06','1.06']);
 assert.equal(q.items[1].unit_price,'0.05');
 const another=await save('customer',{name:'Alternate'});
 await invalid(save('deal',{...project,id:deal_id,customer_id:another}));
 const latest=await save('quote',{...input,revise_id:id,items:[{...line,qty:'6'}]});
 await conflict(save('quote',{id,status:'sent'}));
 await invalid(save('quote',{id:latest,status:'sent',total:'0'}));
 await invalid(save('quote',{id:latest,status:'accepted'}));
 await save('quote',{id:latest,status:'sent'});
 await save('quote',{id:latest,status:'accepted'});
 await invalid(save('quote',{...input,revise_id:latest}));
 const old=await save('quote',{...input,valid_until:'2026-12-31',status:'sent'});
 assert((await read()).quotes[0].expired);
 await invalid(save('quote',{id:old,status:'accepted'}));
 await save('quote',{id:old,status:'declined'});
 const [second,revised,original]=(await read()).quotes;
 assert(!second.expired);
 assert.equal(second.number,'QA-202701-0002');
 assert.deepEqual([revised.number,revised.revision,revised.total,revised.is_latest,original.is_latest],[q.number,2,'1.90',true,false]);
 const big={name:'big',qty:'999999999999.999999',unit_price:'999999999999.999999'};
 await save('quote',{...input,items:[big]});
 assert.equal((await read()).quotes[0].total,'999999999999999998000000.00');
});

test('import 1000 customers, deduplicate by customer/title within site, no partial imports',async t=>{
 const {sql,db,read}=fixture(t);
 const rows=Array.from({length:1000},(_,i)=>({customer:{...customer,email:'user'+i+'@example.org',note:'x'.repeat(410)},deal:{...project,specs:{pins:'3'}}}));
 const ingest=(rows,rev=0)=>importCRM(db,tc,rows,rev);
 await invalid(ingest([...rows,rows[0]]));
 await invalid(ingest([rows[0],{customer:{...customer,email:'bad'},deal:null}]));
 assert.equal((await read()).revision,0);
 sql.exec("CREATE TRIGGER stop BEFORE INSERT ON crm_deals BEGIN SELECT RAISE(ABORT,'storage error');END;");
 await assert.rejects(ingest(rows),/storage error/);
 sql.exec('DROP TRIGGER stop');
 assert.equal((await read()).customers.length,0);
 assert.deepEqual(await ingest(rows),{customers:1000,deals:1000,skipped:0,revision:1});
 await conflict(ingest(rows));
 const extra={...rows[0],deal:{...project,title:'M12'}};
 assert.deepEqual(await ingest([extra,{...rows[0],deal:{...project,title:'m12'}},rows[0]],1),{customers:0,deals:1,skipped:2,revision:2});
 const state=await read();
 assert.equal(state.deals[0].customer_id,state.customers.find(c=>c.email===rows[0].customer.email).id);
 assert.deepEqual(state.deals[1].specs,{pins:'3'});
 assert.deepEqual(await ingest(rows,2),{customers:0,deals:0,skipped:1000,revision:2});
 assert.equal((await read(ta)).customers.length,0);
});
