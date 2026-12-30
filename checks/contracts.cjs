'use strict';
module.exports=async({mf,p,open,resize,assert,origin,auth,errors})=>{
  const crm=await mf.getD1Database('CRM'),db=await mf.getD1Database('DB'),bucket=await mf.getR2Bucket('BACKUPS');
  const date='2026-12-12',run=(d,s,...a)=>d.prepare(s).bind(...a).run();
  const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aXsAAAAASUVORK5CYII=','base64');
  const ids=[];
  for(const [site,id] of [['orbit',1],['meadow',2],['orbit',3]]){
    await run(crm,"INSERT INTO crm_customers(id,site,name,company,email,phone,country,note,created) VALUES(?,?,'Alex','Sample',?,'','','',?)",id,site,id+'@example.invalid',date);
    await run(crm,"INSERT INTO crm_deals VALUES(?,?,?,?,'Order','won',?,'mail','','','','{}')",id,site,date,id,date);
    await run(crm,"INSERT INTO crm_orders VALUES(?,?,?,?,?,'USD','7.25','mail',0,'')",site,id,'A'+id,date,'100.00');
    const file=crypto.randomUUID(),name='合同'+id+'.png';
    ids.push(file);
    await run(db,"INSERT INTO desk_files VALUES(?,?,?,?,?,?,?,'','ready')",file,site,file,name,bytes.length,id===3?'询盘原图':'采购合同',date);
    await run(db,"INSERT INTO desk_quote_images VALUES(?,'deal',?,?,?,'image/png',?)",site,id,file,name,date);
    await bucket.put('attachments/v1/'+site+'/'+file,bytes);
  }
  const grab=async path=>mf.dispatchFetch(origin+path,{headers:auth});
  for(const [site,id,width] of [['orbit',1,1440],['meadow',2,390]]){
    await resize(width,850);await open('/operations?site='+site+'&view=orders&deal='+id);
    const item=p.locator('.op-contract');
    await item.locator('summary').click();
    await p.waitForFunction(()=>document.querySelector('.op-contract img')?.naturalWidth===1);
    assert.equal(await item.count(),1);assert.ok((await item.innerText()).includes('合同'+id+'.png'));
    const src=await item.locator('img').getAttribute('src');
    assert.ok(src.includes('file='+ids[id-1]));
    const picture=await grab(src);assert.equal(picture.status,200);assert.match(picture.headers.get('Cache-Control'),/no-store/);
    assert.deepEqual(Buffer.from(await picture.arrayBuffer()),bytes);
    assert.notEqual((await grab(src.replace(ids[id-1],ids[2-id]))).status,200);
    assert.notEqual((await grab(src.replace('site='+site,'site=beacon'))).status,200);
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    const totals=await (await grab('/api/operations?site='+site+'&summary=1')).text();
    assert.ok(!totals.includes('contracts')&&!totals.includes(ids[id-1]));
  }
  await open('/operations?site=orbit&view=orders&deal=3');
  assert.equal(await p.locator('.op-contract').count(),0);
  const shared=crypto.randomUUID();
  await run(db,"INSERT INTO desk_files VALUES(?,'orbit',?,'供应商报价.png',?,'采购报价',?,'','ready')",shared,shared,bytes.length,date);
  await bucket.put('attachments/v1/orbit/'+shared,bytes);
  for(const id of [1,3]){
    await run(db,"INSERT INTO desk_quote_images VALUES('orbit','deal',?,?,'供应商报价.png','image/png',?)",id,shared,date);
    await open('/operations?site=orbit&view=orders&deal='+id);
    const item=p.locator('.op-contract').filter({hasText:'查看采购报价截图'});
    await item.locator('summary').click();
    const src=await item.locator('img').getAttribute('src');
    assert.ok(src.includes('file='+shared)&&src.includes('id='+id+'&'));
    assert.equal((await grab(src)).status,200);
  }
  assert.ok(!(await (await grab('/api/operations?site=meadow')).text()).includes(shared));
  await run(crm,"INSERT INTO crm_deal_trash(site,deal_id,removed) VALUES('orbit',1,?)",date);
  const result=await (await grab('/api/operations?site=orbit')).text();
  assert.ok(!result.includes(ids[0]));
  assert.equal(result.split(shared).length-1,1);
  assert.equal((await grab('/api/storage/quote-images?site=orbit&kind=deal&id=1&file='+ids[0])).status,400);
  // A shared image can have both a recycled and an active order. Only the file goes away.
  await run(crm,"INSERT INTO crm_entries(site,deal_id,kind,date,amount,currency,rate,note,removed) VALUES('orbit',3,'purchase',?,'215.00','CNY','1','cost','')",date);
  const snapshot=async()=>Promise.all(['crm_customers','crm_deals','crm_deal_trash','crm_orders','crm_entries'].map(
    async name=>(await crm.prepare('SELECT * FROM '+name).all()).results));
  const before=await snapshot();
  for(const [site,file,width] of [['orbit',shared,320],['meadow',ids[1],1440]]){
    await resize(width,width===320?568:900);
    await open('/storage?site='+site);
    const row=p.locator('#rows tr').filter({has:p.locator('a[href*="'+file+'"]')});
    await row.locator('button.danger').click();
    assert.ok(await p.isDisabled('#confirmRemove'));
    if(file===shared)assert.match(await p.innerText('#deleteList'),/2 处共用/);
    await p.check('#ackLinks');await p.click('#confirmRemove');
    await p.waitForFunction(()=>document.querySelector('#notice').textContent.includes('已删除工作台副本'));
    assert.equal(await bucket.head('attachments/v1/'+site+'/'+file),null);
    assert.equal((await db.prepare('SELECT count(*) AS n FROM desk_quote_images WHERE file_id=?').bind(file).first()).n,0);
    assert.ok(!(await (await grab('/api/operations?site='+site)).text()).includes(file));
    assert.deepEqual(await snapshot(),before);
    if(file===shared)assert.ok(await bucket.head('attachments/v1/meadow/'+ids[1]));
  }
  for(const id of [ids[0],ids[2]])assert.ok(await bucket.head('attachments/v1/orbit/'+id));
  assert.deepEqual(errors,[]);
  console.log('PASS purchase screenshots, brand isolation, shared image deletion, archived orders, retained financial records and no summary leakage');
};
