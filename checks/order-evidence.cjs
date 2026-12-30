'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {Miniflare}=require('miniflare');
const {build}=require('esbuild');
const root=path.resolve(__dirname,'..');
(async()=>{
  const result=await build({entryPoints:[path.join(root,'operations/evidence.mjs')],platform:'node',format:'cjs',bundle:true,write:false,
    plugins:[{name:'offline',setup(b){
      b.onLoad({filter:/cloudmail[\\/]files\.mjs$/},()=>({contents:'export const mailFiles=()=>{throw Error("offline")}'}));
    }}]});
  const instance={exports:{}};
  new Function('module',result.outputFiles[0].text)(instance);
  const {reviewOrder,dispatchScans,processScan}=instance.exports;
  const mf=new Miniflare({host:'127.0.0.1',port:0,cf:false,script:'export default {fetch(){throw Error()}}',modules:true,
    compatibilityDate:'2026-01-10',d1Databases:['CRM','MAIL_DB'],outboundService:()=>{throw Error('no net')}});
  try{
    const crm=await mf.getD1Database('CRM'),mail=await mf.getD1Database('MAIL_DB');
    for(const [db,folder] of [[crm,'crm'],[mail,'cloudmail'],[mail,'register']])await db.exec(fs.readFileSync(path.join(root,folder,'schema.sql'),'utf8').trim().replace(/\s+/g,' ').replaceAll(/; (?=CREATE|INSERT)/g,';\n'));
    const queue=[],env={CRM:crm,MAIL_DB:mail,MAIL_ANALYSIS:{sendBatch:async list=>queue.push(...list)}};
    const site='orbit',peer='buyer@example.invalid',box=crypto.randomUUID(),date=new Date().toISOString();
    const run=(db,q,...args)=>db.prepare(q).bind(...args).run();
    await run(crm,"INSERT INTO crm_customers VALUES(1,?,?,'Staff','Example',?,'','','','')",site,date,peer);
    for(const id of [1,2])await run(crm,"INSERT INTO crm_deals VALUES(?,?,?,1,?,'won',?,'mail','','','','{}')",id,site,date,'PO AB123'+id,date);
    await run(mail,"INSERT INTO mail_accounts(id,site,account,provider,purpose,sealed,started,updated) VALUES(?,?,'sales@orbit.example.invalid','tencent','customer','mock',1,?)",box,site,date);
    for(const uid of [1,2,3,4,5]){
      const folder=uid===2?'sent':'inbox',mid='<'+uid+'@sample.invalid>';
      await run(mail,"INSERT INTO mail_headers VALUES(?,?,?,?,?,?,?,?,1)",box,folder,uid,date,'Re: purchase',peer,'sales@orbit.example.invalid',mid);
      await run(mail,"INSERT INTO mail_facts VALUES(?,?,?,?,?,?,'',?)",box,folder,uid,site,'b'.repeat(64),JSON.stringify({email:peer,stage:'order'}),Date.now());
      const id=uid===3?2:1;
      if(uid!==4)await run(crm,"INSERT INTO crm_deal_mail_refs VALUES(?,?,?,?,?)",site,id,peer,mid,'AB123'+id);
      if(uid===5)await run(mail,"INSERT INTO mail_trash VALUES(?,?,?,?,'removed','thread',?)",site,box,folder,uid,date);
    }
    const read=scan=>reviewOrder(env,site,1,scan,0);
    await assert.rejects(reviewOrder(env,'meadow',1,true,0));
    await assert.rejects(reviewOrder(env,site,1,true,1));
    assert.equal((await read(false)).total,2);assert.equal(queue.length,0);
    assert.equal((await read(true)).queued,2);await dispatchScans(env);assert.equal(queue.length,2);
    let reads=0;
    const lookup=async(env,s,b,folder,uid,mid)=>{
      assert.equal(s,site);assert.equal(b,box);assert.equal(mid,'<'+uid+'@sample.invalid>');reads++;
      return {detail:{text:uid===1?'We have paid USD 120.00.':'We have received your payment of USD 120.00.'},
        files:uid===1?[{name:'Proforma_Invoice_AB1231.csv',bytes:new TextEncoder().encode('PROFORMA INVOICE\nInvoice Date: 2 December 2026\nTotal amount payable USD 120.00') }]:[],warning:''};
    };
    for(const job of queue){
      assert.deepEqual(Object.keys(job.body).sort(),['task','token']);
      await processScan(env,job.body.token,lookup);await processScan(env,job.body.token,lookup);
    }
    assert.equal(reads,2);
    const review=await read(false);assert.equal(review.done,2);assert.equal(review.number,'AB1231');
    assert.ok(review.suggestions.some(r=>r.signal==='receipt'),JSON.stringify(review));
    assert.ok(review.suggestions.some(r=>r.source==='file'&&r.kind==='pi'&&r.amount==='120.00'),JSON.stringify(review));
    assert.equal(await crm.prepare('SELECT count(*) AS n FROM crm_orders').first('n'),0);
    assert.equal(await crm.prepare('SELECT count(*) AS n FROM crm_entries').first('n'),0);
    await run(crm,"INSERT INTO crm_record_trash VALUES(?, 'customer', 1,?)",site,date);
    assert.equal((await read(false)).total,0);
    console.log('PASS evidence dispatcher, private opaque queue, idempotency, extracted sources, archived contacts and no writes to business records');
  }finally{await mf.dispose();}
})().catch(e=>{console.error(e);process.exitCode=1});
