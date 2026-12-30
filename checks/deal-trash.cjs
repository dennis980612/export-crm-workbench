'use strict';
// Local Worker with synthetic, in-memory data. One buyer has two different inquiries per brand.
module.exports=async({p,mf,origin,auth,open,png,resize,settle,assert,errors})=>{
  const db=await mf.getD1Database('CRM'),day='2026-11-01',peer='buyer@sample.invalid';
  const sql=(q,...args)=>db.prepare(q).bind(...args).run();
  const request=(path,data,revision=0)=>mf.dispatchFetch(origin+'/api/crm'+path,data?{
    method:'POST',body:JSON.stringify(data),headers:{...auth,Origin:origin,'Content-Type':'application/json',
      'X-ExportCRM':'1','X-CRM-Revision':String(revision)}
  }:{headers:auth});
  const read=async(path,data)=>{
    const r=await request(path,data);
    assert.equal(r.status,200,path);
    return r.json();
  };
  const state=site=>read('?site='+site);
  const fixtures=[['orbit',11,'M12 drawing','M16 drawing','due',1440],['meadow',21,'6063 profile','6082 profile','deals',390]];
  for(const [site,id,title,other] of fixtures){
    await sql("INSERT INTO crm_customers(id,site,name,company,email,phone,country,note,created) VALUES(?,?,'Alex','Example',?,'','','',?)",id,site,peer,day);
    for(const [deal,name,due] of [[id,title,day],[id+1,other,'2026-11-02']]){
      await sql("INSERT INTO crm_deals(id,site,customer_id,title,stage,source,created,stage_since,next_step,due,note,specs) VALUES(?,?,?,?,'quoted','mail',?,?,'Call',?,'','{}')",
        deal,site,id,name,day,day,due);
      await sql("INSERT INTO crm_deal_contacts VALUES(?,?,?,'procurement')",site,deal,id);
      await sql("INSERT INTO crm_logs(site,created,deal_id,text,channel,next_step,due) VALUES(?,?,?,?,'note','Call',?)",site,day,deal,'Note '+name,due);
    }
    await sql('INSERT INTO crm_deal_threads VALUES(?,?,?)',site,id,String(id).repeat(32));
    await sql("INSERT INTO crm_deal_mail_refs VALUES(?,?,?,'<one@sample.invalid>','AX1234')",site,id,peer);
    const items=JSON.stringify([{name:title,qty:'1',unit_price:'10',tax:'0',discount:'0'}]);
    await sql("INSERT INTO crm_quotes(id,site,created,deal_id,number,revision,currency,valid_until,terms,note,status,items,total,net,tax_amount) VALUES(?,?,?,?,'Q1001',1,'USD','2099-01-01','','','sent',?,'10','10','0')",id,site,day,id,items);
    await sql("INSERT INTO crm_costs(site,quote_id,line_index,unit_cost,extra_cost,target_margin) VALUES(?,?,0,'5','0','20')",site,id);
  }
  const modal=p.locator('#dealRecycle');
  async function fit(){
    assert.ok(await p.evaluate(()=>[document.documentElement,...document.querySelectorAll('dialog[open]')]
      .every(n=>n.scrollWidth<=n.clientWidth+1)),'horizontal overflow');
  }
  for(const [site,id,title,other,view,width] of fixtures){
    const sibling=site==='orbit'?'meadow':'orbit',before=await state(site),unchanged=await state(sibling);
    const url='/crm?site='+site+'&view='+view;
    const remove={site,id,action:'trash'},restore={site,id,action:'restore'};
    const blocked=async(body,revision)=>{
      const res=await request('/deal-trash',body,revision);
      assert.ok([400,404,409].includes(res.status),'unsafe or failed write '+res.status);
    };
    await blocked({...remove,site:sibling},unchanged.revision);
    await resize(width,830);
    await open(url);
    const row=p.locator('#rows tr').filter({hasText:title});
    await row.click();
    await p.click('#deleteDeal');
    await modal.getByText(title,{exact:false}).first().waitFor();
    await settle();await fit();await png('delete-deal-'+width);
    await p.click('#closeDealRecycle');
    await modal.waitFor({state:'hidden'});
    assert.deepEqual(await state(site),before);
    await p.click('#deleteDeal');await p.click('#confirmDeleteDeal');
    await modal.waitFor({state:'hidden'});
    await row.waitFor({state:'detached'});
    assert.ok((await p.innerText('#rows')).includes(other));
    const hidden=await state(site);
    assert.equal(hidden.revision,before.revision+1);
    assert.deepEqual(hidden.trash.map(d=>d.id),[id]);
    assert.deepEqual(hidden.customers,before.customers);
    assert.deepEqual(hidden.deals,before.deals.filter(d=>d.id!==id));
    assert.deepEqual(hidden.logs,before.logs.filter(l=>l.deal_id!==id));
    assert.equal(hidden.quotes.length+hidden.costs.length,0);
    const due=await read('/followups?site='+site);
    assert.deepEqual(due.items.map(x=>x.id),[id+1]);
    const search=await read('/search?site='+site,{query:title});
    assert.equal(search.deals.length+search.quotes.length,0);
    const csv=await (await request('/export/deals?site='+site)).text();
    assert.ok(csv.includes(other)&&!csv.includes(title));
    assert.equal((await request('/deal-trash',restore,before.revision)).status,409);
    await blocked(remove,hidden.revision);
    await blocked({...restore,site:sibling},unchanged.revision);
    const note=await request('/log',{site,deal_id:id,channel:'note',text:'Blocked note'},hidden.revision);
    assert.ok([400,404,409].includes(note.status));
    assert.deepEqual(await state(site),hidden);
    assert.deepEqual(await state(sibling),unchanged);
    assert.equal(await db.prepare("SELECT count(*) n FROM crm_deal_mail_refs WHERE site=? AND deal_id=?").bind(site,id).first('n'),1);
    await open(url);
    await p.click('#openDealTrash');
    const button=modal.locator('[data-restore-deal="'+id+'"]');
    await button.waitFor();
    assert.ok((await modal.innerText()).includes(title));
    await settle();await fit();await png('restore-deal-'+width);
    await button.click();await modal.waitFor({state:'hidden'});
    await p.locator('#summary h3').filter({hasText:title}).waitFor();
    await fit();
    assert.deepEqual(await state(site),{...before,revision:hidden.revision+1});
    assert.deepEqual(await state(sibling),unchanged);
    console.log('PASS '+site+' '+width+' '+view+' cancel, recycle, stale writes, tenant, reminders, search, export, sibling inquiry and full recovery');
  }
  // After the very last inquiry goes to the bin there must still be a way to restore it.
  const site='orbit',before=await state(site);
  await resize(320,810);
  for(const d of before.deals){
    await open('/crm?site='+site+'&deal='+d.id);
    await p.click('#deleteDeal');await p.click('#confirmDeleteDeal');
    await modal.waitFor({state:'hidden'});
    await p.locator('#rows tr').filter({hasText:d.title}).waitFor({state:'detached'});
  }
  await p.locator('#blank').waitFor();
  assert.equal(await p.locator('#deleteDeal').count(),0);
  await p.click('#openDealTrash');
  await fit();
  assert.equal(await modal.locator('[data-restore-deal]').count(),2);
  await modal.locator('[data-restore-deal="11"]').click();
  await p.locator('#summary h3').filter({hasText:'M12 drawing'}).waitFor();
  const recovered=await state(site);
  assert.deepEqual(recovered.deals,before.deals.filter(d=>d.id===11));
  assert.deepEqual(recovered.trash.map(d=>d.id),[12]);
  console.log('PASS 320 last inquiry, no stale summary, scoped restore');
  assert.deepEqual(errors,[]);
};
