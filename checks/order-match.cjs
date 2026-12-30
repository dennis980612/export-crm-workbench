'use strict';
module.exports=async({mf,p,open,resize,png,assert,errors})=>{
  const crm=await mf.getD1Database('CRM'),mail=await mf.getD1Database('MAIL_DB'),worker=await mf.getWorker();
  const run=(db,sql,...args)=>db.prepare(sql).bind(...args).run();
  const now=Date.now(),date=new Date(now).toISOString(),peer='buyer@example.invalid';
  const title='Industrial cable assemblies for engineering and purchasing – '+'M12-'.repeat(30)+'XXL';
  for(const [site,id,minute] of [['orbit',121,2],['meadow',131,4]]){
    const own='sales@'+site+'.example.invalid',box=crypto.randomUUID();
    for(const n of [id,id+1])await run(crm,"INSERT INTO crm_customers VALUES(?,?,?,'Alex','West',?,'','','','')",n,site,date,n===id?peer:'tech@example.invalid');
    for(const [n,number] of [[id,'PO-778899'],[id+1,'SMP910'],[id+2,'99001001']]){
      await run(crm,"INSERT INTO crm_deals VALUES(?,?,?,?,?,'won',?,'mail','','','','{}')",n,site,date,id,title,date);
      await run(crm,"INSERT INTO crm_orders VALUES(?,?,?,?,'100.00','USD','7','mail',0,'')",site,n,number,date);
    }
    await run(crm,"INSERT INTO crm_deal_mail_refs VALUES(?,?,?,'<other@sample.invalid>','99001001')",site,id+1,peer);
    await run(mail,"INSERT INTO mail_accounts(id,site,account,purpose,provider,sealed,updated,last_sync,started,next_at) VALUES(?,?,?,'customer','tencent','mock',?,?,1,?)",box,site,own,date,date,now+3600000);
    for(const [i,subject] of ['Payment PO-778899','Delivery SMP910','PO 99001001','PO 778899 and PO SMP910','PO 778899 M16','PO 778899','SMP9100'].entries()){
      const from=i===5?'other@example.invalid':peer;
      await run(mail,"INSERT INTO mail_headers VALUES(?,'inbox',?,?,?,?,?,?,1)",box,i+1,date,subject,from,own,'<msg'+i+'@example.invalid>');
      await run(mail,"INSERT INTO mail_facts VALUES(?,'inbox',?,?,?,?,'',?)",box,i+1,site,'a'.repeat(64),JSON.stringify({email:from,stage:'order',readStatus:'ok',refs:[]}),now);
    }
    for(const offset of [0,5])await worker.scheduled({scheduledTime:Date.UTC(2026,11,29,10,minute+offset),cron:'* * * * *'});
    const linked=await crm.prepare("SELECT deal_id,mid FROM crm_deal_mail_refs WHERE site=? AND mid LIKE '<msg%' ORDER BY deal_id").bind(site).all();
    assert.deepEqual(linked.results,[{deal_id:id,mid:'<msg0@example.invalid>'},{deal_id:id+1,mid:'<msg1@example.invalid>'}],site+' exact match only');
    await open('/crm?site='+site+'&view=customers&customer='+(id+1));
    await p.keyboard.press('Control+k');await p.click('#tdRecords');
    for(const query of ['po-778899','#'+id]){
      await p.fill('#tdAllSearch',query);
      await p.waitForFunction(()=>/匹配|最多/.test(document.getElementById('tdAllHelp').innerText));
      assert.equal(await p.locator('#tdAllLinks a:visible').count(),1);
      assert.equal(await p.locator('#tdAllLinks a:visible').getAttribute('href'),'/crm?site='+site+'&view=deals&deal='+id);
    }
    await p.keyboard.press('Escape');await p.click('#joinProject');
    for(const width of [1440,390,320]){
      await resize(width,width===320?568:850);
      for(const query of ['#'+id,String(id),'PO-778899']){
        await p.fill('#joinDeal input[type=search]',query);
        const choice=p.locator('#joinChoice input');
        assert.equal(await choice.count(),1);assert.equal(await choice.getAttribute('value'),String(id));
        assert.equal(await choice.isChecked(),false);await choice.check();
        assert.ok(await p.isDisabled('#joinConfirm'));
      }
      assert.match(await p.innerText('#joinChoice'),/XXL/);
      assert.equal(await p.evaluate(()=>[...document.querySelectorAll('#joinDeal,#joinChoice,#joinChoice label')].some(el=>el.scrollWidth>el.clientWidth+1)),false);
      assert.ok(await p.evaluate(()=>document.querySelector('#joinConfirm').getBoundingClientRect().bottom<=document.querySelector('#joinDeal').getBoundingClientRect().bottom));
      if(site==='orbit')await png('join-'+width);
    }
    await p.click('#joinCancel');
  }
  assert.deepEqual(errors,[]);
  console.log('PASS formal order association, mismatches, Ctrl+K, inquiry id and PO search, wrapped project choices for both sites');
};
