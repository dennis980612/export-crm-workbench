'use strict';
// Two brands deliberately share the same company, email and quote number.
module.exports=async({p,mf,origin,auth,open,png,resize,settle,assert,errors})=>{
  const db=await mf.getD1Database('CRM'),day='2026-11-01',peer='buyer@sample.invalid';
  const sql=(q,...args)=>db.prepare(q).bind(...args).run();
  const request=(path,body,version=0)=>mf.dispatchFetch(origin+'/api/crm'+path,body?{
    method:'POST',body:JSON.stringify(body),headers:{...auth,Origin:origin,'Content-Type':'application/json',
      'X-ExportCRM':'1','X-CRM-Revision':String(version)}
  }:{headers:auth});
  async function read(path,body){
    const res=await request(path,body);
    assert.equal(res.status,200,path);
    return res.json();
  }
  const state=site=>read('?site='+site);
  const fixtures=[['orbit',11,1440],['meadow',21,390]];
  for(const [site,id] of fixtures){
    for(const [person,name,email] of [[id,'Alex',peer],[id+1,'Jordan','tech@sample.invalid']]){
      await sql("INSERT INTO crm_customers(id,site,name,company,email,phone,country,note,created) VALUES(?,?,?,'Factory',?,'','','',?)",person,site,name,email,day);
      await sql("INSERT INTO crm_customer_reminders VALUES(?,?,?,'Call','')",site,person,day);
    }
    for(const [deal,owner,title] of [[id,id,'Misclassified'],[id+1,id,'Shared order'],[id+2,id+1,'Another order']]){
      await sql("INSERT INTO crm_deals VALUES(?,?,?,?,?,'quoted',?,'mail','Review',?,'','{}')",deal,site,day,owner,title,day,day);
      await sql("INSERT INTO crm_deal_contacts VALUES(?,?,?,'procurement')",site,deal,owner);
      await sql("INSERT INTO crm_logs VALUES(?,?,?,?,?,'note','Review',?)",deal,site,day,deal,'Note '+title,day);
    }
    await sql("INSERT INTO crm_deal_contacts VALUES(?,?,?,'technical')",site,id+1,id+1);
    for(const v of [1,2]){
      const items=JSON.stringify([{name:'Housing',qty:'1',unit_price:'10',tax:'0',discount:'0'}]);
      await sql("INSERT INTO crm_quotes(id,site,created,deal_id,number,revision,currency,valid_until,terms,note,status,items,total,net,tax_amount) VALUES(?,?,?,?,'Q1001',?,'USD','2099-01-01','','','sent',?,'10','10','0')",id+v,site,day,id+1,v,items);
      await sql("INSERT INTO crm_costs(site,quote_id,line_index,unit_cost,extra_cost,target_margin) VALUES(?,?,0,'5','0','20')",site,id+v);
    }
  }
  const modal=p.locator('#dealRecycle');
  const confirm=async()=>{
    await p.click('#confirmDeleteDeal');
    await modal.waitFor({state:'hidden'});
    await settle();
  };
  const fit=async()=>assert.ok(await p.evaluate(()=>[document.documentElement,...document.querySelectorAll('dialog[open]')]
    .every(n=>n.scrollWidth<=n.clientWidth+1)),'horizontal overflow');
  for(const [site,id,width] of fixtures){
    const sibling=site==='orbit'?'meadow':'orbit',initial=await state(site),unchanged=await state(sibling);
    const url='/crm?site='+site;
    const reject=async(data,revision)=>{
      const res=await request('/record-trash',data,revision);
      assert.ok([400,409].includes(res.status),'rejected '+data.kind+' '+res.status);
    };
    const restore=async(kind,target)=>{
      await open(url+'&view=customers');
      await p.click('#openDealTrash');
      await settle();await fit();
      if(kind==='customer')await png('archive-'+width);
      await modal.locator('[data-restore-'+kind+'="'+target+'"]').click();
      await modal.waitFor({state:'hidden'});
      await settle();
      return state(site);
    };
    const remove={site,kind:'customer',id,action:'trash',deal_ids:[id]};
    await reject({...remove,site:sibling},unchanged.revision);
    await reject({...remove,deal_ids:[id+2]},initial.revision);
    await reject({site,kind:'customer',id,action:'trash'},initial.revision);
    await resize(width,830);await open(url+'&customer='+id);
    await p.click('#deleteCustomer');
    const boxes=modal.locator('input[type=checkbox]');
    assert.equal(await boxes.count(),2);
    assert.equal(await modal.locator('input:checked').count(),0);
    await p.click('#closeDealRecycle');
    assert.deepEqual(await state(site),initial);
    await p.click('#deleteCustomer');
    await modal.locator('input[value="'+id+'"]').check();
    await settle();await fit();await png('remove-contact-'+width);
    await confirm();
    const hidden=await state(site);
    assert.deepEqual(hidden.recordTrash.customer.map(c=>c.id),[id]);
    assert.deepEqual(hidden.customers.map(c=>c.id),[id+1]);
    assert.deepEqual(hidden.trash.map(d=>d.id),[id]);
    assert.deepEqual(hidden.deals.map(d=>d.id),[id+2,id+1]);
    assert.deepEqual(hidden.deals.find(d=>d.id===id+1).contacts.map(c=>c.customer_id),[id,id+1]);
    const due=(await read('/followups?site='+site)).items;
    assert.equal(due.filter(d=>d.target==='customer'&&d.id===id||d.target==='deal'&&d.id===id).length,0);
    assert.ok(due.some(d=>d.target==='deal'&&d.id===id+1));
    assert.equal((await read('/search?site='+site,{query:peer})).customers.length,0);
    assert.ok(!(await (await request('/export/customers?site='+site)).text()).includes(peer));
    for(const kind of ['contacts','deals','due','quotes','logs']){
      const csv=await request('/export/'+kind+'?site='+site);
      assert.equal(csv.status,200,kind);
      const text=await csv.text();
      assert.ok(text.includes('Shared order')&&!text.includes('Misclassified'),kind);
    }
    await reject(remove,hidden.revision);
    await reject({site,kind:'customer',action:'restore',id},initial.revision);
    assert.deepEqual(await state(sibling),unchanged);
    await open(url+'&deal='+(id+1));
    await p.locator('#summary h3').filter({hasText:'Shared order'}).waitFor();
    assert.ok((await p.innerText('#summary')).includes('Jordan'));
    const recovered=await restore('customer',id);
    assert.deepEqual(recovered.customers,initial.customers);
    assert.deepEqual(recovered.trash.map(d=>d.id),[id]);
    const full=await restore('deal',id);
    assert.deepEqual(full,{...initial,revision:initial.revision+3});
    console.log('PASS',site,width,'customer, selective inquiry removal, shared primary, contact reminders, independent restore');

    await open(url+'&quote='+(id+2));
    await p.click('#deleteQuote');await confirm();
    const withoutQuote=await state(site);
    assert.deepEqual(withoutQuote.recordTrash.quote.map(q=>q.id),[id+2]);
    assert.deepEqual(withoutQuote.quotes.map(q=>q.id),[id+1]);
    assert.equal(withoutQuote.quotes[0].is_latest,false);
    assert.deepEqual(withoutQuote.costs.map(c=>c.quote_id),[id+1]);
    const reminders=s=>s.deals.map(d=>[d.id,d.customer_id,d.due,d.next_step]);
    assert.deepEqual(reminders(withoutQuote),reminders(initial));
    await reject({site:sibling,kind:'quote',id:id+2,action:'restore'},unchanged.revision);
    const quotes=await restore('quote',id+2);
    assert.deepEqual(quotes,{...initial,revision:full.revision+2});
    await open(url+'&deal='+(id+1));
    await p.locator('[data-delete-log="'+(id+1)+'"]').click();
    await confirm();
    const withoutLog=await state(site);
    assert.deepEqual(withoutLog.logs,initial.logs.filter(l=>l.id!==id+1));
    assert.deepEqual(withoutLog.recordTrash.log.map(l=>l.id),[id+1]);
    assert.deepEqual(withoutLog.deals,initial.deals);
    assert.deepEqual(withoutLog.customers,initial.customers);
    assert.ok(!(await (await request('/export/logs?site='+site)).text()).includes('Note Shared order'));
    await reject({site:sibling,kind:'log',id:id+1,action:'restore'},unchanged.revision);
    const logs=await restore('log',id+1);
    assert.deepEqual(logs,{...initial,revision:quotes.revision+2});
    assert.deepEqual(await state(sibling),unchanged);
    console.log('PASS',site,width,'single quote revision with costs, log removal without reminder changes, tenant guards and full recovery');
  }
  // All contacts may be archived while the company still has active inquiries.
  const site='orbit',before=await state(site);
  let revision=before.revision;
  for(const c of before.customers){
    const result=await request('/record-trash',{site,kind:'customer',id:c.id,action:'trash',deal_ids:[]},revision++);
    assert.equal(result.status,200);
  }
  await resize(320,830);await open('/crm?site=orbit&view=kanban');
  assert.ok((await p.innerText('#lanes')).includes('Shared order'),await p.innerText('#notice'));
  assert.equal((await state(site)).customers.length,0);
  for(const c of before.customers){
    const result=await request('/record-trash',{site,kind:'customer',id:c.id,action:'restore'},revision++);
    assert.equal(result.status,200);
  }
  assert.deepEqual(await state(site),{...before,revision});
  console.log('PASS retained opportunities on mobile with every customer in the recycle bin');
  assert.deepEqual(errors,[]);
};
