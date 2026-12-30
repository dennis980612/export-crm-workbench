'use strict';
// Only the packaged private worker and throwaway CRM records.
module.exports=async({p,mf,open,resize,assert,errors})=>{
  const db=await mf.getD1Database('CRM'),day='2026-12-30';
  const sql=(query,...args)=>db.prepare(query).bind(...args).run();
  for(const [site,n] of [['orbit',12],['meadow',34]]){
    for(const [id,title] of [[n,'First project'],[n*10+3,'Second project']]){
      await sql("INSERT INTO crm_customers(id,site,created,name,company,email,phone,country,note) VALUES(?,?,?,?,'Sample Co.',?,'','','')",id,site,day,'Contact '+id,'peer'+id+'@example.invalid');
      await sql("INSERT INTO crm_deals VALUES(?,?,?, ?,?,'quoted',?,'mail','Follow up','2030-01-02','','{}')",id,site,day,id,title,day);
      await sql("INSERT INTO crm_quotes(id,site,created,deal_id,number,revision,currency,valid_until,terms,note,status,items,total,net,tax_amount) VALUES(?,?,?,?,?,1,'USD','2030-12-20','','','draft','[]','100','100','0')",id,site,day,id,'Q'+id);
    }
    await sql("INSERT INTO crm_customer_reminders(site,customer_id,due,next_step) VALUES(?,?,'2030-01-01','Contact follow-up')",site,n);
  }
  const failures=[];
  for(const [site,n,other,width] of [['orbit',12,34,1280],['meadow',34,12,390]]){
    const base='/crm?site='+site+'&view=',second=n*10+3;
    await resize(width,750);
    for(const [view,field] of [['deals','deal'],['customers','customer'],['quotes','quote']]){
      await open(base+view+'&'+field+'='+n);
      await p.click('#rows tr[data-id="'+second+'"] button');
      const title=await p.innerText('#summary h3'),where=new URL(p.url());
      if(where.searchParams.get(field)!==String(second)||where.searchParams.get('site')!==site||where.href.includes('peer'))failures.push([site,view,'stale selection']);
      await p.reload();await p.waitForSelector('#summary h3');
      if(await p.innerText('#summary h3')!==title)failures.push([site,view,'wrong record on reload']);
      await p.fill('#search','no-such-record');
      // Read history.replaceState and the detail pane from the same browser turn.
      const empty=await p.evaluate(field=>({
        url:new URL(location.href).searchParams.has(field),hidden:document.getElementById('summary').hidden,
        active:document.querySelectorAll('#rows tr.active').length,search:document.getElementById('search').value
      }),field);
      if(empty.url||!empty.hidden||empty.active||empty.search!=='no-such-record'||await p.isVisible('#summary'))
        failures.push([site,view,'empty search retains old record',empty]);
      await open(base+view+'&'+field+'='+other);
      await p.waitForSelector('#notice.error');
      if(await p.isVisible('#summary')||await p.locator('#rows tr.active').count())failures.push([site,view,'invalid target selects unrelated record']);
    }
    for(const view of ['deals','due','kanban']){
      await open(base+view);await p.waitForSelector(view==='kanban'?'.deal-card':'#rows tr');
      await p.fill('#search','#'+n);
      const ids=await p.locator(view==='kanban'?'.deal-card':'#rows tr').evaluateAll(nodes=>nodes.map(e=>e.dataset.id));
      if(ids.join(',')!==String(n))failures.push([site,view,'inquiry number',ids]);
    }
    // Simulate a second tab recycling this inquiry while its detail is open.
    await open(base+'deals&deal='+second);
    await p.waitForSelector('#rows tr.active[data-id="'+second+'"]');
    await sql('INSERT INTO crm_deal_trash(site,deal_id,removed) VALUES(?,?,?)',site,second,day);
    await p.click('#reload');
    await p.locator('#rows tr[data-id="'+second+'"]').waitFor({state:'detached'});
    if(await p.isVisible('#summary')||await p.locator('#rows tr.active').count())failures.push([site,'refresh changed order']);
    await p.click('#rows tr[data-id="'+n+'"] button');
    assert.equal(new URL(p.url()).searchParams.get('deal'),String(n));
    assert.equal(await p.innerText('#summary h3'),'First project');
  }
  console.log('CRM navigation and search failures',JSON.stringify(failures));
  assert.deepEqual(errors,[]);assert.deepEqual(failures,[]);
};
