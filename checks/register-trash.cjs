'use strict';
module.exports=async({mf,p,assert,origin,auth,open,errors})=>{
  const db=await mf.getD1Database('MAIL_DB'),crm=await mf.getD1Database('CRM');
  const site='orbit',email='buyer@sample.invalid',team='team@sample.invalid';
  const run=(db,sql,...args)=>db.prepare(sql).bind(...args).run();
  const read=async(body,status=200,query='?site='+site)=>{
    const res=await mf.dispatchFetch(origin+'/api/register'+(body?'':query),body?{method:'POST',
      headers:{...auth,Origin:origin,'Content-Type':'application/json','X-ExportCRM':'1'},body:JSON.stringify({site,...body})}:{headers:auth});
    const data=await res.json();assert.equal(res.status,status,data.error);return data;
  };
  await run(db,"INSERT INTO mail_accounts(id,site,account,provider,purpose,sealed,started,updated) VALUES('box',?,'info@orbit.example.invalid','tencent','customer','fixture',1,'now')",site);
  await run(crm,"INSERT INTO crm_customers(id,site,created,name,company,email,phone,country,note) VALUES(1,?,'now','A','Sample',?,'','','')",site,email);
  async function add(uid,from,model){
    const facts={email:from,company:'Sample',product:model,stage:'inquiry',summary:'quote',refs:[],cc:[email],readStatus:'ok'};
    await run(db,"INSERT INTO mail_headers VALUES('box','inbox',?,?,?,?,?,?,1)",uid,'2026-12-01T00:00:00Z','RFQ '+model,from,'info@orbit.example.invalid','<'+uid+'@sample.invalid>');
    await run(db,"INSERT INTO mail_facts VALUES('box','inbox',?,?,?,?,'',?)",uid,site,(from===email?'a':'b').repeat(64),JSON.stringify(facts),uid);
  }
  await add(1,email,'M12');
  const initial=await read(),id=initial.threads[0].id,key=initial.rows[0].key;
  await run(crm,"INSERT INTO crm_deals VALUES(11,?,'now',1,'M12','quoted','today','mail','Review','2030-01-01','','{}')",site);
  await run(crm,"INSERT INTO crm_deal_threads VALUES(?,11,?)",site,id);
  const before=await read(),move={scope:'lead',key,version:before.rows[0].version};
  await read({...move,op:'trash'},409);
  await read({...move,op:'hideLinked',version:'outdated'},409);
  await open('/crm?site=orbit&view=register');
  const pane=p.locator('#registerPane');
  await pane.locator('.trash-lead').first().click();
  assert.match(await pane.locator('#trashInfo').innerText(),/正式询盘/);
  await pane.locator('#trashSubmit').click();
  await pane.locator('#trashConfirm').waitFor({state:'hidden'});
  const hidden=await read();
  assert.equal(hidden.rows.length+hidden.threads.length,0);
  assert.equal(hidden.trash[0].linked,true);
  assert.equal(hidden.retained[0].id,id);
  assert.equal(await db.prepare('SELECT COUNT(*) n FROM mail_trash').first('n'),0);
  await read({op:'restore',id:hidden.trash[0].id,linked:true,site:'meadow'},409);
  await pane.locator('#trashToggle').click();await pane.locator('.restore-lead').click();
  await pane.locator('.restore-lead').waitFor({state:'detached'});
  assert.deepEqual((await read()).rows,before.rows);
  await add(2,email,'M16');
  const part=(await read()).threads.find(t=>t.id===id);
  await read({scope:'thread',op:'hideLinked',key:id,version:part.version});
  const rest=await read();
  assert.deepEqual(rest.threads.map(t=>t.title),['RFQ M16']);
  assert.equal(rest.rows[0].count,1);
  await read({op:'restore',id:rest.trash[0].id,linked:true});
  await run(crm,"INSERT INTO crm_record_trash(site,kind,record_id,removed) VALUES(?,'customer',1,'now')",site);
  await add(3,email,'M23');await add(4,team,'M8');
  const later=await read();
  assert.deepEqual(later.rows.map(r=>r.email),[team]);
  assert.ok(later.threads.every(t=>!t.people.some(c=>c.email===email)));
  const detail=await read(null,200,'?site='+site+'&key='+later.rows[0].key);
  assert.deepEqual(detail.events[0].cc,[]);
  await read(null,404,'?site='+site+'&key='+key);
  assert.equal(await crm.prepare('SELECT thread_id FROM crm_deal_threads').first('thread_id'),id);
  assert.equal(await db.prepare('SELECT count(*) n FROM mail_facts').first('n'),4);
  assert.deepEqual(errors,[]);
  console.log('PASS linked register recycle, restore, identity, distinct demand, stale and tenant guards, archived customer and CC suppression');
};
