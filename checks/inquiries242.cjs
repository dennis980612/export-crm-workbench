'use strict';
module.exports=async({mf,auth,origin,assert})=>{
 const db=await mf.getD1Database('MAIL_DB'),crm=await mf.getD1Database('CRM');
 const run=(d,q,...a)=>d.prepare(q).bind(...a).run();
 for(const site of ['orbit','meadow']){
   const id=site==='orbit'?1:11,box=crypto.randomUUID(),own='sales@'+site+'.example.invalid',email='alex@example.invalid';
   const date=days=>new Date(Date.now()-days*86400000).toISOString();
   await run(db,"INSERT INTO mail_accounts(id,site,account,purpose,provider,sealed,updated,started,next_at) VALUES(?,?,?,'customer','tencent','fixture','now',1,?)",box,site,own,Date.now()+3600000);
   await run(crm,"INSERT INTO crm_customers(id,site,created,name,company,email,phone,country,note) VALUES(?,?,?,'Alex','Example',?,'','','')",id,site,date(10),email);
   for(const d of [id,id+1,id+2])await run(crm,"INSERT INTO crm_deals VALUES(?,?,?,?,?,?,?,?,?,?,?,?)",d,site,date(9),id,d===id?'Order PO AX1234':'Order '+d,d===id?'won':'quoted',date(9),'mail','','','','{}');
   async function add(uid,folder,title,deal,facts={}){
     const sent=folder==='sent',mid='<letter'+uid+'@example.invalid>';
     await run(db,'INSERT INTO mail_headers VALUES(?,?,?,?,?,?,?,?,1)',box,folder,uid,date(9-uid),title,sent?own:email,sent?email:own,mid);
     await run(db,"INSERT INTO mail_facts VALUES(?,?,?,?,?,?,'',?)",box,folder,uid,site,'a'.repeat(64),JSON.stringify({stage:sent?'quoted':'inquiry',email,triage:{decision:'lead'},...facts}),Date.now());
     if(deal)await run(crm,"INSERT INTO crm_deal_mail_refs VALUES(?,?,?,?,?)",site,deal,email,mid,'');
   }
   const board=async()=>(await(await mf.dispatchFetch(origin+'/api/business?site='+site,{headers:auth})).json()).threads;
   await add(1,'sent','Quote',id+1);
   await add(2,'sent','Quote',id+2);
   await add(3,'sent','Delivery PO AX1234',id);
   await add(4,'inbox','Re: Delivery PO AX1234',null,{newRequest:true,refs:['<letter3@example.invalid>']});
   const rows=await board(),find=uid=>rows.find(t=>t.messages.some(m=>m.uid===uid));
   assert.equal(find(4).status,'inbound','new request must not inherit a closed PO');
   assert.equal(find(3).stage,'won');
   assert.notEqual(find(1).thread,find(2).thread,'same title across distinct orders');
   await add(5,'inbox','Re: Quote',id+2);
   const updated=await board();
   assert.equal(updated.find(t=>t.messages.some(m=>m.uid===1)).status,'due');
   assert.equal(updated.find(t=>t.messages.some(m=>m.uid===2)).status,'replied');
 }
 console.log('PASS both sites, separate confirmed projects and genuine new inquiries reusing a closed PO subject');
};
