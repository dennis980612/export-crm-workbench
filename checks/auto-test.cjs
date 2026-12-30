'use strict';
// Synthetic mail only. Miniflare holds temporary databases and has no network.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {Miniflare}=require('miniflare');

(async()=>{
  const {syncMailActivity}=await import('../crm/auto-mail.mjs');
  const {analyze}=await import('../cloudmail/signals.mjs');
  const {parseMime}=await import('../cloudmail/mime.mjs');
  const {decodeWords}=await import('../cloudmail/words.mjs');
  const {mailThreads}=await import('../register/threads.mjs');
  const schemas={CRM:['crm'],MAIL_DB:['cloudmail','register']};
  const mf=new Miniflare({host:'127.0.0.1',port:0,cf:false,script:'export default {fetch(){throw Error()}}',
    modules:true,compatibilityDate:'2026-01-10',d1Databases:Object.keys(schemas),d1Persist:false,
    outboundService:()=>{throw Error('External access disabled')}});
  try{
    const env={};
    for(const [binding,files] of Object.entries(schemas)){
      const db=env[binding]=await mf.getD1Database(binding);
      for(const dir of files)await db.exec(fs.readFileSync(path.resolve(__dirname,'..',dir,'schema.sql'),'utf8')
        .trim().replace(/\s+/g,' ').replaceAll(/; (?=CREATE|INSERT)/g,';\n'));
    }
    const run=db=>(sql,...args)=>db.prepare(sql).bind(...args).run();
    const crm=run(env.CRM),mail=run(env.MAIL_DB),rows=async sql=>(await env.CRM.prepare(sql).all()).results;
    const a='orbit',b='meadow',peer='buyer@sample.invalid',tech='tech@sample.invalid',since=Date.now()-60000;
    const date=t=>new Date(t).toISOString(),mid=id=>'<'+id+'@sample.invalid>',account=box=>box+'@'+(box===b?b:a)+'.example.invalid';
    const sync=(site=a)=>syncMailActivity(env,site,since);
    for(const [box,site,purpose,enabled] of [[a,a,'customer',1],[b,b,'customer',1],['paused',a,'customer',0],['editor',a,'editor',1]])
      await mail("INSERT INTO mail_accounts(id,site,account,provider,purpose,sealed,enabled,started,updated,last_sync) VALUES(?,?,?,'tencent',?,'fixture',?,1,?,?)",
        box,site,account(box),purpose,enabled,date(since),date(since));
    for(const [id,site,email] of [[1,a,peer],[2,b,peer],[3,a,tech]])
      await crm("INSERT INTO crm_customers(id,site,created,name,company,email,phone,country,note) VALUES(?,?,?,'Buyer','Sample',?,'','','')",id,site,date(since),email);
    for(const [deal,site,customer,title] of [[11,a,1,'M12'],[12,a,1,'M16'],[21,b,2,'6063']]){
      await crm("INSERT INTO crm_deals VALUES(?,?,?,?,?,'quoted',?,'mail','Call','2030-01-01','','{}')",deal,site,date(since),customer,title,date(since));
      await crm("INSERT INTO crm_deal_contacts VALUES(?,?,?,'procurement')",site,deal,customer);
    }
    await crm("INSERT INTO crm_deal_contacts VALUES(?,11,3,'technical')",a);
    await crm("INSERT INTO crm_logs VALUES(1,?,?,11,'Manual','note','Call','2030-01-01')",a,date(since));
    for(const [id,status] of [[1,'sent'],[2,'draft']])
      await crm("INSERT INTO crm_quotes(id,site,created,deal_id,number,revision,currency,valid_until,terms,note,status,items,total,net,tax_amount) VALUES(?,?,?,12,?,1,'USD','2030-01-01','','',?,'[]','12.00','12.00','0.00')",
        id,a,date(since),'QA-202612-000'+id,status);
    const original=await rows('SELECT * FROM crm_deals ORDER BY id'),manual=await rows('SELECT * FROM crm_logs');
    const quotes=await rows('SELECT * FROM crm_quotes ORDER BY id');
    let uid=0;
    async function message(id,parent,{box=a,folder='inbox',subject='Re: M12 drawing',body='Please confirm delivery.',address=peer,
      time=since+1000*(uid+1),refs=parent?[parent]:[],facts={},trash=false}={}){
      const site=box===b?b:a,own=account(box),sent=folder==='sent',from=sent?own:address,to=sent?address:own;
      const raw=['Message-ID: '+mid(id),'From: '+from,'To: '+to,'Subject: '+subject];
      if(parent)raw.push('In-Reply-To: '+mid(parent));
      if(refs.length)raw.push('References: '+refs.map(mid).join(' '));
      raw.push('Content-Type: text/plain;charset=UTF-8','',body);
      const source=parseMime(Buffer.from(raw.join('\r\n')),mid(id),decodeWords);
      const input={site,account:own,folder,subject,from,to,text:source.text,date:date(time),mid:mid(id)};
      const data={...analyze(input),parent:source.parent,ambiguousRefs:source.ambiguousRefs,
        refs:source.refs||[],cc:[],readStatus:'ok',readVersion:2,...facts};
      await mail('INSERT INTO mail_headers VALUES(?,?,?,?,?,?,?,?,?)',box,folder,++uid,input.date,subject,from,to,input.mid,+!sent);
      await mail("INSERT INTO mail_facts VALUES(?,?,?,?,?,?,'',?)",box,folder,uid,site,'f'.repeat(64),JSON.stringify(data),since+uid*1000);
      if(trash)await mail("INSERT INTO mail_trash VALUES(?,?,?,?,'removed','thread',?)",site,box,folder,uid,date(time));
      return {...data,box,uid,site,folder,subject,account:own,date:input.date,mid:input.mid};
    }
    for(const [id,deal,model,order] of [['a12',11,'M12','AX1234'],['a16',12,'M16','BX1234']]){
      await message(id,'',{subject:model+' drawing',body:'Please quote '+model,time:since-60000});
      await crm('INSERT INTO crm_deal_mail_refs VALUES(?,?,?,?,?)',a,deal,peer,mid(id),order);
    }
    const root=await message('alu','',{box:b,subject:'6063 drawing',body:'Please quote 6063',time:since-60000});
    const [thread]=await mailThreads(b,[{key:'k',email:peer}],new Map([['k',[root]]]),await rows('SELECT * FROM crm_customers'));
    await crm('INSERT INTO crm_deal_threads VALUES(?,?,?)',b,21,thread.id);
    for(const [deal,topic] of [[11,'M12'],[12,'M16']]){
      const history={subject:'Re: '+topic+' prior',body:'Please quote '+topic,time:Date.parse('1999-11-20T12:00:00Z')};
      const first=await message('old-'+topic,'absent-'+topic,history);
      const [saved]=await mailThreads(a,[{key:'k',email:peer}],new Map([['k',[first]]]),await rows('SELECT * FROM crm_customers'));
      await crm('INSERT INTO crm_deal_threads VALUES(?,?,?)',a,deal,saved.id);
      if(deal===12)await message('sibling','absent-'+topic,history);
    }
    const refs=async()=>rows('SELECT site,mid,deal_id FROM crm_deal_mail_refs ORDER BY site,mid');
    const initial=await refs();
    // All these messages must be left for review or skipped, despite a known address.
    await message('old','a12',{time:since-1000});
    await message('unclear','old-M16',{subject:'Re: M16 prior'});
    await message('topic-only','');
    await message('refs-only','',{refs:['a12']});
    await message('mixed','a12',{refs:['a16','a12']});
    await message('malformed','a12',{subject:'PO AX1234',refs:['unknown']});
    await message('conflict','a12');
    await message('conflict','a12',{body:'Please quote M16 connectors.'});
    await message('changed','a12',{body:'Please quote M16 connectors.'});
    await message('changed-alu','alu',{box:b,subject:'Re: 6063 drawing',body:'Please quote 6082-T6.'});
    await message('after-change','changed',{refs:['a12','changed']});
    await message('repeat','a12',{body:'This is a new inquiry for M12 connectors.'});
    await message('wrong-po','a12',{subject:'Re: PO BX1234'});
    await message('wrong-quote','a12',{body:'Thank you for quote QA-202612-0001.'});
    await message('draft','',{subject:'Quote QA-202612-0002'});
    await message('multi-po','a12',{facts:{orderConflict:true}});
    await message('unknown-peer','a12',{address:'another@sample.invalid'});
    await message('wrong-team','a16',{address:tech,subject:'Re: M16 drawing'});
    await message('wrong-site','a12',{box:b});
    await message('spam','a12',{facts:{stage:'spam'}});
    await message('failed','a12',{facts:{readStatus:'failed'}});
    await message('trash','a12',{trash:true});
    await message('inactive','a12',{box:'paused'});
    await message('other','a12',{box:'editor'});
    async function out(id,status){
      const content={to:[peer],cc:[],bcc:[],subject:'Re: M12 confirmation',body:'Please confirm receipt.',parent:mid('a12')};
      await mail("INSERT INTO mail_outbox(id,box,site,version,mid,content,created,changed,status) VALUES(?,?,?,'v1',?,?,?,?,?)",
        id,a,a,mid(id),JSON.stringify(content),since+1000,since+2000,status);
    }
    for(const status of ['draft','scheduled','failed','unknown'])await out('out-'+status,status);
    await sync();await sync(b);
    assert.deepEqual(await refs(),initial);
    assert.deepEqual(await rows('SELECT * FROM crm_logs'),manual);
    // Simultaneous inquiries for one buyer, including a cross-brand duplicate MID.
    await message('incoming','a12');
    await message('legacy','old-M12',{subject:'Re: M12 prior'});
    await message('technician','a12',{address:tech,subject:'Re: M12 specifications'});
    await message('incoming','alu',{box:b,subject:'Re: 6063 drawing'});
    await message('sent','a16',{folder:'sent',subject:'Re: M16 drawing'});
    await message('order','',{subject:'PO BX1234',body:'We have paid for PO BX1234.'});
    await message('quote','',{subject:'Quote QA-202612-0001'});
    await out('accepted','accepted');
    await sync();await sync(b);
    const expected=[[a,'incoming',11,'收件','M12 drawing'],[a,'sent',12,'发件','M16 drawing'],[a,'order',12,'收件','BX1234'],[a,'quote',12,'收件','QA-202612-0001'],
      [a,'accepted',11,'发件','M12 confirmation'],[a,'technician',11,'收件','M12 specifications'],[b,'incoming',21,'收件','6063 drawing'],
      [a,'legacy',11,'收件','M12 prior']];
    async function verify(){
      const linked=await refs(),logs=await rows('SELECT * FROM crm_logs ORDER BY id');
      assert.deepEqual(logs.slice(0,1),manual);
      for(const [site,id,deal,direction,subject] of expected){
        assert.ok(linked.some(r=>r.site===site&&r.mid===mid(id)&&r.deal_id===deal),id+' missing in '+site);
        assert.equal(logs.filter(r=>r.site===site&&r.deal_id===deal&&r.channel==='email'&&
          ['自动',direction,subject].every(s=>r.text.includes(s))).length,1,id+' log in '+site);
      }
      assert.equal(linked.length,initial.length+expected.length);
      assert.equal(logs.length,manual.length+expected.length);
      assert.deepEqual(await rows('SELECT * FROM crm_deals ORDER BY id'),original);
      assert.deepEqual(await rows('SELECT * FROM crm_quotes ORDER BY id'),quotes);
      assert.equal((await rows('SELECT id FROM crm_customers')).length,3);
    }
    await verify();
    await message('accepted','a12',{folder:'sent',subject:'Re: M12 confirmation'});
    await message('nested','incoming',{subject:'Re: M12 delivery',refs:['a12','incoming']});
    expected.push([a,'nested',11,'收件','M12 delivery']);
    await Promise.all([sync(),sync()]);await sync(b);await sync();
    await verify();
    console.log('PASS automatic mail follow-up: scoped threads, PO, conflicts, IMAP, accepted outbox, concurrent retries, manual data preserved');
  }finally{await mf.dispose()}
})().catch(e=>{console.error(e);process.exitCode=1});
