'use strict';
// Synthetic mail only. Exercise the packaged app's review and reminder APIs for both brands.
module.exports=async({mf,auth,origin,assert,errors})=>{
  const {analyze}=await import('../cloudmail/signals.mjs');
  const {triage}=await import('../register/intent.mjs');
  const db=await mf.getD1Database('MAIL_DB'),now=Date.now();
  const run=(sql,...args)=>db.prepare(sql).bind(...args).run();
  const api=async(path,body)=>{
    const r=await mf.dispatchFetch(origin+path,{headers:{...auth,Origin:origin,'X-ExportCRM':'1','Content-Type':'application/json'},
      ...(body?{method:'POST',body:JSON.stringify(body)}:{})});
    const result=await r.json();assert.ok(r.ok,JSON.stringify(result.error));return result;
  };
  for(const site of ['orbit','meadow']){
    const own='sales@'+site+'.example.invalid',box=crypto.randomUUID(),stamp=days=>new Date(now+days*86400000).toISOString();
    const email=k=>k+'@example.invalid',key=k=>k.repeat(64);
    const part=site==='orbit'?'M12 connectors':'6063 aluminum extrusions';
    await run("INSERT INTO mail_accounts(id,site,account,purpose,provider,sealed,updated,last_sync,started,next_at) VALUES(?,?,?,'customer','tencent','fixture',?,?,1,?)",box,site,own,stamp(0),stamp(0),now+3600000);
    const board=async()=>(await api('/api/business?site='+site)).threads;
    const home=async()=>(await api('/api/sales-overview?focus='+site))[site];
    const details=k=>api('/api/register?site='+site+'&key='+key(k));
    const mark=async(k,uid,decision)=>{
      const e=(await details(k)).events.find(e=>e.uid===uid);
      assert.ok(e.canReview&&e.anchor,'operator can open and correct the original message');
      await api('/api/register',{op:'classify',site,box,uid,decision,key:key(k),anchor:e.anchor,processed:e.processed});
    };
    async function add(uid,k,subject,days,decision,facts={}){
      const sent=decision==='sent',folder=sent?'sent':'inbox',address=email(k);
      await run('INSERT INTO mail_headers VALUES(?,?,?,?,?,?,?,?,1)',box,folder,uid,stamp(days),subject,sent?own:address,sent?address:own,'<'+uid+'@example.invalid>');
      const data={email:address,stage:sent?'quoted':'inquiry',readVersion:2,readStatus:'ok',cc:[],refs:[],...facts,
        ...sent?{}:{triage:{decision,reason:'mock'}}};
      await run("INSERT INTO mail_facts VALUES(?,?,?,?,?,?,'',?)",box,folder,uid,site,key(k),JSON.stringify(data),Date.now());
    }
    const incoming=(subject,text)=>analyze({site,account:own,folder:'inbox',from:email('a'),to:own,subject,text});
    const samples=[
      ['RFQ','We are a machine manufacturer. Can you supply 100 '+part+'? What is the unit price and lead time?'],
      ['Re: PO 123456','Please confirm the delivery status of our PO 123456 for 100 '+part+'.'],
      ['RFQ','We saw your newsletter. Please quote 100 '+part+'.'],
      ['RFQ','Can you quote 100 '+part+'? I will be out of office from Friday.']
    ];
    let calls=0;
    const offline={AI:{},ANALYTICS_SQL:{},MAIL_DB:{prepare(){calls++;throw Error('must not call model')}}};
    for(const [i,[subject,text]] of samples.entries()){
      const facts=incoming(subject,text);
      assert.equal(facts.email,email('a'),text);
      assert.equal((await triage(offline,{site,subject,text,facts,readable:true})).decision,'review',text);
      await add(i+1,'a',subject,-2,'review',facts);
      await mark('a',i+1,'nonlead');
    }
    assert.equal(calls,0);
    for(const subject of ['Automatic reply: RFQ','Delivery Status Notification (Failure)','Unsubscribe','Verification code']){
      const f=incoming(subject,'Please quote 100 '+part+'.');
      assert.equal(f.stage,'excluded',subject);assert.equal(f.email,'');
    }
    await add(10,'b','Website inquiry',-4,'review');
    await add(11,'b','Website inquiry',-2,'review');
    assert.equal((await home()).reviewMail,2);
    await mark('b',11,'nonlead');
    assert.equal((await details('b')).row.reviewCount,1);
    assert.equal((await home()).reviewMail,1);
    const byId=async uid=>(await board()).find(t=>t.messages.some(m=>m.uid===uid));
    assert.equal((await byId(10)).status,'review');
    assert.equal(await byId(11),undefined);
    await mark('b',10,'lead');
    assert.equal((await byId(10)).status,'inbound');
    assert.equal((await home()).reviewMail,0);
    await add(20,'c','M12 original',-6,'lead');
    await add(21,'c','Re: M12 original',-4,'sent');
    const due=(await byId(21)).due;
    assert.equal((await byId(21)).status,'due');
    await add(22,'c','Unrelated promo',-3,'review');
    assert.equal((await byId(21)).due,due);
    await mark('c',22,'nonlead');
    assert.equal((await byId(21)).due,due);
    await add(23,'c','New M16 project',-2,'lead');
    assert.equal((await byId(21)).due,due);
    assert.equal((await home()).reminders.customer,1);
    await add(24,'c','Re: M12 original',-1,'lead');
    assert.equal((await byId(21)).status,'replied');
    assert.equal((await home()).reminders.customer,0);
    await add(30,'d','Quote',-4,'sent');
    await add(31,'d','Unsubscribe',-1,'nonlead');
    assert.equal((await byId(30)).status,'blocked');
    await add(32,'e','M12 quotation',-4,'sent');
    await add(33,'e','Re: M12 quotation',-3,'review',{bodyModel:'M16',parent:'<32@example.invalid>'});
    assert.equal((await byId(32)).status,'due');
    assert.equal((await byId(33)).status,'review');
    await add(34,'e','Re: M12 quotation',-1,'lead',{newRequest:true,bodyModel:'M16'});
    assert.equal((await byId(32)).status,'due');
    assert.equal((await byId(34)).status,'inbound');
    await run("INSERT INTO mail_register_trash VALUES(?,?,'inbox',33,'test','lead','2026-12-30')",site,box);
    assert.equal((await home()).reviewMail,0);
    const crm=await mf.getD1Database('CRM'),id=site==='orbit'?1:11;
    const save=(sql,...args)=>crm.prepare(sql).bind(...args).run();
    await save("INSERT INTO crm_customers(id,site,created,name,company,email,phone,country,note) VALUES(?,?,?,'Alex','Example',?,'','','')",id,site,stamp(-7),email('f'));
    for(const deal of [id,id+1])await save("INSERT INTO crm_deals VALUES(?,?,?,?,'Order','quoted',?,'mail','','','','{}')",deal,site,stamp(-7),id,stamp(-7));
    for(const [uid,deal] of [[40,id],[41,id],[42,id+1]]){
      await save("INSERT INTO crm_deal_mail_refs VALUES(?,?,?,?,'')",site,deal,email('f'),'<'+uid+'@example.invalid>');
    }
    await add(40,'f','Confirmed project',-6,'lead');
    await add(41,'f','M12 delivery date',-5,'sent');
    await add(42,'f','Another project',-3,'lead',{parent:'<41@example.invalid>'});
    assert.equal((await byId(41)).status,'due','a different verified order beats the reply header');
    await add(43,'f','Timeline accepted',-1,'lead',{parent:'<41@example.invalid>'});
    assert.equal((await byId(41)).status,'replied','new direct reply beats older project mail');
  }
  assert.deepEqual(errors,[]);
  console.log('PASS buyer and notice conflicts, per-message review, independent reminders, opt-outs and genuine replies on both brands');
};
