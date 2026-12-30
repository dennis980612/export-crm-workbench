'use strict';
module.exports=async({p,mf,open,resize,assert,origin,auth,errors})=>{
  const crm=await mf.getD1Database('CRM'),mail=await mf.getD1Database('MAIL_DB');
  const run=(db,s,...args)=>db.prepare(s).bind(...args).run();
  const reads=[],date='2026-12-29T09:30:00.000Z';
  await p.route('**/api/storage/mail',async route=>{
    const m=route.request().postDataJSON();
    reads.push(m);
    const data=new FormData();
    data.set('detail',JSON.stringify({text:'Body '+m.uid,cc:[],replyTo:[]}));
    const res=new Response(data);
    await route.fulfill({body:Buffer.from(await res.arrayBuffer()),contentType:res.headers.get('content-type')});
  });
  for(const [id,site,width] of [[1,'orbit',1440],[2,'meadow',320]]){
    const box=crypto.randomUUID(),sender='alex@example.invalid',account='sales@'+site+'.example.invalid';
    await run(crm,"INSERT INTO crm_customers(id,site,created,name,company,email,phone,country,note) VALUES(?,?,?,'Alex','Sample',?,'','','')",id,site,date,sender);
    await run(crm,"INSERT INTO crm_deals VALUES(?,?,?,?,'M12','quoted',?,'mail','','','','{}')",id,site,date,id,date);
    await run(mail,"INSERT INTO mail_accounts(id,site,account,purpose,provider,sealed,updated,started) VALUES(?,?,?,'customer','tencent','fixture',?,1)",box,site,account,date);
    const seed=(uid,folder,mid)=>run(mail,"INSERT INTO mail_headers VALUES(?,?,?,?,?,?,?,?,1)",box,folder,uid,date,'Same subject '+folder,folder==='sent'?account:sender,folder==='sent'?sender:account,mid);
    const link=mid=>run(crm,"INSERT INTO crm_deal_mail_refs VALUES(?,?,?,?,'')",site,id,sender,mid);
    for(const folder of ['inbox','sent']){
      const mid='<old-'+folder+'@example.invalid>';await seed(7,folder,mid);await link(mid);
    }
    for(let i=8;i<=39;i++)await seed(i,'inbox','<other-'+i+'@example.invalid>');
    const outbox=crypto.randomUUID(),mid='<accepted-'+site+'@example.invalid>';
    await run(mail,"INSERT INTO mail_outbox(id,box,site,version,mid,content,created,changed,status) VALUES(?,?,?,'1',?,?,1,1,'accepted')",
      outbox,box,site,mid,JSON.stringify({subject:'Outgoing only',body:'Sent via composer',to:[sender],cc:[],bcc:[],files:[]}));
    await link(mid);
    await resize(width,750);
    await open('/crm?site='+site+'&view=deals&deal='+id);
    await p.click('#crmMailLinks');
    const href=subject=>p.locator('#summary .event').filter({hasText:subject}).locator('a.link').getAttribute('href');
    const paths=[await href('Same subject inbox'),await href('Same subject sent'),await href('Outgoing only')];
    assert.equal(new Set(paths).size,3);
    for(const path of paths)assert.doesNotMatch(decodeURIComponent(path),/@|example|Same subject/);
    for(const [index,folder] of ['inbox','sent'].entries()){
      await open(paths[index]);
      await p.waitForSelector('#letters details[open] .mailText');
      assert.deepEqual(reads.at(-1),{site,box,folder,uid:7,mid:'<old-'+folder+'@example.invalid>'});
      assert.equal(await p.locator('#letters details').count(),1);
      assert.equal(await p.getAttribute('#'+folder,'aria-pressed'),'true');
      await p.click('#inbox');await p.waitForSelector('#letters details:nth-child(30)');
    }
    await open(paths[2]);await p.waitForSelector('.mc-summary');
    assert.match(await p.innerText('.mc-summary'),/Sent via composer/);
    const query=new URL(paths[0],origin);
    const status=async q=>(await mf.dispatchFetch(origin+'/api/cloud-mail?'+q,{headers:auth})).status;
    const params=query.searchParams;
    assert.equal(await status(params),200);
    assert.notEqual(await status(new URLSearchParams({...Object.fromEntries(params),site:site==='orbit'?'meadow':'orbit'})),200);
    assert.notEqual(await status(new URLSearchParams({...Object.fromEntries(params),folder:'sent'})),200);
    await run(mail,"UPDATE mail_headers SET mid='<replaced@example.invalid>' WHERE box=? AND folder='inbox' AND uid=7",box);
    assert.notEqual(await status(params),200);
    assert.equal(reads.length,id*2);
  }
  assert.deepEqual(errors,[]);
  console.log('PASS exact inbox/sent/outbox, old pages, private links, brand and UID reuse guards');
};
