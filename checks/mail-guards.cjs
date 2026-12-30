'use strict';
// This fixture talks to the signed-in, in-memory Worker supplied by checks/harness.cjs.
module.exports=async({mf,auth,origin,assert})=>{
  const mail=await mf.getD1Database('MAIL_DB'),crm=await mf.getD1Database('CRM');
  const day='2026-12-28',date=day+'T09:00:00Z',site='orbit';
  const account='sales@orbit.example.invalid',owner='buyer@sample.invalid',engineer='tech@sample.invalid';
  const box=require('node:crypto').randomUUID();
  const rows=async(sql,...args)=>(await crm.prepare(sql).bind(...args).all()).results;
  const run=(sql,...args)=>crm.prepare(sql).bind(...args).run();
  const post=async(input,status=200,extra={})=>{
    const r=await mf.dispatchFetch(origin+'/api/register',{method:'POST',
      headers:{...auth,Origin:origin,'X-ExportCRM':'1','Content-Type':'application/json',...extra},
      body:JSON.stringify({op:'mailCRM',...input})});
    const data=await r.json();
    assert.equal(r.status,status,'uid '+input.uid+' '+input.mode+' '+JSON.stringify(data).slice(0,200));
    if(status!==200)assert.ok(data.error);
    return data;
  };
  await mail.prepare("INSERT INTO mail_accounts(id,site,account,purpose,provider,sealed,updated,last_sync,started) VALUES(?,?,?,'customer','tencent','fixture',?,?,1)")
    .bind(box,site,account,day,day).run();
  async function message(uid,address,folder='inbox',facts){
    const mid='<guard-'+uid+'@sample.invalid>';
    await mail.prepare('INSERT INTO mail_headers VALUES(?,?,?,?,?,?,?,?,?)').bind(box,folder,uid,date,'Request '+uid,
      folder==='inbox'?address:account,folder==='inbox'?account:address,mid,1).run();
    if(facts)await mail.prepare('INSERT INTO mail_facts VALUES(?,?,?,?,?,?,?,?)')
      .bind(box,folder,uid,site,'e'.repeat(64),JSON.stringify(facts),'',1).run();
    return {site,box,folder,uid,date,mid,mode:'customer'};
  }
  for(const [id,brand] of [[1,site],[2,'meadow']]){
    await run("INSERT INTO crm_customers(id,site,name,company,email,phone,country,note,created) VALUES(?,?,'Owner','Sample',?,'','','',?)",id,brand,owner,day);
    await run("INSERT INTO crm_deals(id,site,created,customer_id,title,stage,stage_since,source,next_step,due,note,specs) VALUES(?,?,?,?,'M12','quoted',?,'mail','Call','2030-01-01','','{}')",10+id,brand,day,id,day);
    await run("INSERT INTO crm_deal_contacts VALUES(?,?,?,'procurement')",brand,10+id,id);
  }
  await run("INSERT INTO crm_quotes(id,site,created,deal_id,number,revision,currency,valid_until,terms,note,status,items,total,net,tax_amount) VALUES(1,?,?,11,'Q-M12',1,'USD','2030-01-01','','','sent','[]','12.00','12.00','0.00')",site,day);
  const original=await rows('SELECT * FROM crm_deals ORDER BY id');
  const quotes=await rows('SELECT * FROM crm_quotes');
  const multi=await message(1,'Buyer <BUYER@sample.invalid>, Tech <'+engineer+'>, office@orbit.example.invalid','sent');
  const lookup=await post(multi);
  assert.deepEqual(lookup.emails.slice().sort(),[owner,engineer].sort());
  assert.equal(lookup.customer_id,undefined);
  await post({...multi,confirmed:true},400);
  await post({...multi,email:'stranger@sample.invalid'},400);
  const existing=await post({...multi,email:'  BUYER@SAMPLE.INVALID  '});
  assert.equal(existing.customer_id,1);assert.equal(existing.existing,true);
  await post(await message(2,'office@orbit.example.invalid'),400);
  await post(await message(3,'support@meadow.example.invalid'),400);
  const relay='notify+abc@web3forms.com';
  await post(await message(4,relay),400);
  await post(await message(14,relay,'inbox',{formSite:'meadow',email:'wrong-brand@sample.invalid'}),409);
  const form=await message(5,relay,'inbox',{formSite:site,email:'WebBuyer@sample.invalid',name:'Web buyer',company:'Sample',stage:'inquiry',cc:[],refs:[]});
  const detected=await post(form);
  assert.equal(detected.email,'webbuyer@sample.invalid');assert.equal(detected.contact.name,'Web buyer');
  await post({...form,email:relay},400);
  await post({...form,site:'meadow'},409);
  await post({...form,mid:multi.mid},409);
  await post(form,403,{Origin:'https://other.invalid'});
  assert.equal((await rows('SELECT id FROM crm_customers')).length,2);
  const create={...form,mode:'new',confirmed:true,email:detected.email,revision:detected.revision,
    customer_id:null,name:detected.contact.name,company:'Sample',title:'M16',due:'2030-01-01',next_step:'Review drawing'};
  const fresh=await post(create);
  assert.ok(fresh.customer_id>2&&fresh.deal_id>12);
  const repeat=await post(create);
  assert.equal(repeat.existing,true);assert.equal(repeat.deal_id,fresh.deal_id);
  assert.deepEqual(await rows('SELECT title,customer_id FROM crm_deals WHERE id=?',fresh.deal_id),[{title:'M16',customer_id:fresh.customer_id}]);
  assert.deepEqual(await rows('SELECT email,deal_id FROM crm_deal_mail_refs WHERE site=? AND mid=?',site,form.mid),[{email:detected.email,deal_id:fresh.deal_id}]);
  const attach={...multi,mode:'attach',email:engineer};
  const info=await post(attach);
  assert.ok(info.deals.some(d=>d.id===11&&!d.member));
  assert.ok(!info.deals.some(d=>d.id===12));
  const add={...attach,confirmed:true,customer_id:null,revision:info.revision,name:'Tech',company:'Sample',deal_id:11,role:'technical',addContact:true};
  await post({...add,revision:detected.revision},409);
  await post({...add,deal_id:12},400);
  await post({...add,addContact:false},400);
  assert.equal((await rows('SELECT id FROM crm_customers WHERE email=?',engineer)).length,0);
  const joined=await post(add);
  assert.equal(joined.deal_id,11);assert.notEqual(joined.customer_id,1);
  assert.equal((await post(add)).deal_id,11);
  assert.deepEqual(await rows('SELECT * FROM crm_deals WHERE id<=12 ORDER BY id'),original);
  assert.deepEqual(await rows('SELECT * FROM crm_quotes'),quotes);
  const linked=async(site,deal)=>(await mf.dispatchFetch(origin+'/api/crm/linked-mail?site='+site+'&deal='+deal,{headers:auth})).json();
  assert.equal((await linked(site,11)).items.length,1);
  assert.equal((await linked('meadow',11)).items.length,0);
  assert.deepEqual(await rows('SELECT customer_id,role FROM crm_deal_contacts WHERE site=? AND deal_id=11 ORDER BY customer_id',site),
    [{customer_id:1,role:'procurement'},{customer_id:joined.customer_id,role:'technical'}]);
  assert.equal((await rows('SELECT id FROM crm_customers')).length,4);
  assert.equal((await rows('SELECT id FROM crm_deals')).length,3);
  assert.equal((await rows('SELECT * FROM crm_deal_mail_refs')).length,2);
  assert.equal(await mail.prepare('SELECT count(*) AS n FROM mail_outbox').first('n'),0);
  console.log('PASS mail CRM guards: scoped identity, named recipients, form relay, idempotency, stale writes, participant consent and quote preservation');
};
