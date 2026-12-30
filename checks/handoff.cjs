'use strict';
module.exports=async({p,mf,png,open,settle,resize,errors,assert,origin,ctx})=>{
  const crm=await mf.getD1Database('CRM'),sql=(s,...v)=>crm.prepare(s).bind(...v).run();
  for(const [site,id,email] of [['orbit',1,'tc'],['meadow',2,'al'],['meadow',3,'second']]){
    await sql("INSERT INTO crm_customers(id,site,created,name,company,email,phone,country,note) VALUES(?,?,'2026-12-29','Chris Li',?,?,?,'Test','CONFIDENTIAL')",id,site,'Example '+email,email+'@example.invalid','1234000'+id);
    await sql("INSERT INTO crm_deals (id,site,created,customer_id,title,stage,stage_since,source,next_step,due,note,specs) VALUES(?,?,'2026-12-29',?,?,'review','2026-12-29','manual','','','CONFIDENTIAL','{}')",id,site,id,'Frame '+email);
    await sql("INSERT INTO crm_quotes(id,site,created,deal_id,number,revision,currency,valid_until,terms,note,status,items,total,net,tax_amount) VALUES(?,?,'2026-12-29',?, ?,1,'USD','2030-12-29','','CONFIDENTIAL','draft',?,'10.00','10.00','0.00')",id,site,id,'AL-Q-'+id,JSON.stringify([{name:'Frame',qty:'1',unit_price:'10',tax:'0',discount:'0',total:'10.00'}]));
  }
  await sql("INSERT INTO crm_deal_contacts VALUES ('meadow',2,3,'technical')");
  await sql("INSERT INTO crm_deal_mail_refs VALUES ('meadow',2,'al@example.invalid','mock','PO-070')");
  const wait=()=>p.waitForLoadState('networkidle',{timeout:5000});

  const db=await mf.getD1Database('MAIL_DB'),crypto=require('crypto'),boxes=[];
  for (const site of ['meadow','orbit']){
    const id=crypto.randomUUID();boxes.push(id);
    await db.prepare("INSERT INTO mail_accounts(id,site,account,provider,purpose,sealed,started,updated) VALUES(?,?,?,'tencent','customer','dummy',1,'v1')").bind(id,site,site+'@sample.invalid').run();
  }
  p.setDefaultTimeout(6800);
  const requests=[];
  p.on('request',r=>requests.push(new URL(r.url()).pathname));
  try{
    await open('/crm?site=meadow&view=quotes&quote=2');await wait();
    await p.click('#exportQuote');
    await p.waitForSelector('#emailPDF:enabled');
    assert.ok(!requests.some(r=>r.endsWith('compose.js')));
    await p.click('#emailPDF');
    await p.waitForSelector('#qeSender:enabled');
    assert.equal(await p.locator('#qeSender option').count(),2);
    await p.selectOption('#qeSender',boxes[0]);await p.check('#qeMail input');
    await png('sender');
    await p.click('#qeMail .primary');await p.waitForSelector('#mc-to');
    assert.equal(await p.inputValue('#mc-to'),'al@example.invalid');
    const fileLabel=await p.innerText('.mc-files');
    assert.match(fileLabel,/AL-Q-2/);
    await p.fill('#mc-body','Sample only. Do not email.');
    await p.check('.mc-timing input[type=checkbox]');
    const when=await p.inputValue('#tdCompose input[type=datetime-local]');
    await png('composer');
    assert.equal(await db.prepare("SELECT COUNT(*) n FROM mail_outbox").first('n'),0);
    await p.click('#mc-save');await p.getByText(/已保存文字草稿及 1/).waitFor();
    const rows=await db.prepare('SELECT * FROM mail_outbox').all();
    assert.equal(rows.results.length,1);
    const draft=rows.results[0];assert.equal(draft.site,'meadow');assert.equal(draft.status,'draft');assert.equal(draft.due,0);
    const bucket=await mf.getR2Bucket('BACKUPS');
    const stored=Buffer.from(await (await bucket.get('mail-out/v1/'+draft.id)).arrayBuffer());
    assert.ok(stored.length>1500&&!stored.includes('%PDF-'));
    const q=await ctx.newPage();await q.setViewportSize({width:390,height:844});q.setDefaultTimeout(5500);
    await q.goto(origin+'/cloud-mail?site=meadow&id='+boxes[0]);await q.getByText('草稿箱',{exact:true}).first().click();
    const attachment=q.waitForResponse(r=>r.request().method()==='POST'&&r.request().postData()?.includes('draft-files'));
    await q.locator('#tdCompose').getByText('编辑',{exact:true}).first().click();
    await q.waitForSelector('#mc-body');const bytes=await(await attachment).body();assert.equal(bytes.subarray(0,5).toString(),'%PDF-');
    assert.equal(bytes.length,JSON.parse(draft.content).files[0].size);
    assert.ok(bytes.toString().includes(Buffer.from('Frame').toString('hex')));
    assert.equal(await q.inputValue('#mc-body'),'Sample only. Do not email.');
    assert.equal(await q.inputValue('#tdCompose input[type=datetime-local]'),when);
    assert.equal(await q.innerText('.mc-files'),fileLabel);
    await q.screenshot({path:__dirname+'/restored.png'});
    await q.close();assert.equal(await db.prepare("SELECT COUNT(*) n FROM mail_outbox WHERE status!='draft'").first('n'),0);
    assert.deepEqual(errors,[]);console.log('PASS real built private Worker: exact signed in brand, quote to email, recovered encrypted PDF from R2, schedule restored, zero queue entries',bytes.length);
  }catch(e){console.log('visible', (await p.locator('body').innerText()).slice(-380),requests.slice(-9));await png('handoff-error');throw e}
}
