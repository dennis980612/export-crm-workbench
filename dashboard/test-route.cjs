// Real dashboard entry point, isolated Miniflare databases. Nothing leaves the fixture.
const assert=require('node:assert/strict'),path=require('node:path'),fs=require('node:fs');
const {build}=require('esbuild'),{Miniflare}=require('miniflare');
const read=f=>fs.readFileSync(path.join(__dirname,f),'utf8');
const host='https://desk.invalid',sites=['orbit','meadow','beacon'];
(async()=>{
  const code=await build({stdin:{resolveDir:__dirname,contents:[
    "import {dashboard} from './route.mjs';",
    'const bounded=async(r,n)=>{const b=await r.arrayBuffer();if(b.byteLength>n)throw RangeError();return b};',
    "export default {async fetch(r,e,c){return await dashboard(r,new URL(r.url),e,{'Cache-Control':'no-store'},bounded,c)||new Response(null,{status:404})}}"
  ].join('\n')},bundle:true,format:'esm',write:false,loader:{'.html':'text','.js':'text','.css':'text'}});
  let outbound=0;
  const mf=new Miniflare({host:'127.0.0.1',port:0,modules:true,script:code.outputFiles[0].text,compatibilityDate:'2026-01-10',
    d1Databases:['DB','CRM','MAIL_DB'],outboundService:()=>{outbound++;throw Error('network blocked');}});
  try{
    const db=await mf.getD1Database('DB'),crm=await mf.getD1Database('CRM'),mail=await mf.getD1Database('MAIL_DB');
    const schema=(target,sql)=>target.exec(sql.trim().replace(/\s+/g,' ').replace(/; /g,';\n'));
    for(const f of ['core/cloud-schema.sql','gsc/schema.sql','business/schema.sql','development/schema.sql'])await schema(db,read('../'+f));
    await schema(mail,read('../cloudmail/schema.sql')+' '+read('../register/schema.sql').replace(/CREATE TRIGGER[^]*?END;/,''));
    await schema(crm,read('../crm/schema.sql'));
    const insert=(sql,...values)=>db.prepare(sql).bind(...values).run();
    const get=async(k,expected=200,opts={})=>{
      const r=await mf.dispatchFetch(host+k,opts);
      if(r.status!==expected)throw Error(k+' HTTP '+r.status+' expected '+expected+' '+(await r.text()).slice(0,100));
      if(expected===200)assert.equal(r.headers.get('cache-control'),'no-store');
      return r;
    };
    const readJSON=async k=>(await get('/api/'+k)).json();
    const send=async(k,body,expected=200)=>{
      const headers={'Origin':host,'X-ExportCRM':'1'};
      if(body instanceof FormData){
        const request=new Request(host,{method:'POST',body});
        headers['Content-Type']=request.headers.get('content-type');body=await request.arrayBuffer();
      }else{headers['Content-Type']='application/json';body=JSON.stringify(body);}
      return (await get('/api/'+k,expected,{method:'POST',body,headers})).json();
    };
    for(const p of ['/','/seo','/static/app.css','/static/seo.css','/static/app.js','/static/seo.js']){
      const content=await (await get(p)).text();
      assert.ok(content.length>90,p);
      if(p==='/'||p==='/seo'){
        assert.doesNotMatch(content,/\/static\/shell\.js|class="masthead"|id="(?:sidebar|growth|shade|jump|quickOpen)"/);
        assert.equal(content.split('id="sync"').length-1,p==='/'?1:0);
      }
      assert.equal((await (await get(p,200,{method:'HEAD'})).text()).length,0);
    }
    await get('/static/shell.js',404);
    await get('/api/nonexistent',404);
    await get('/api/task',403,{method:'POST',body:'{}'});
    await get('/api/import',403,{method:'POST',body:'{}',headers:{Origin:'https://outside.invalid','X-ExportCRM':'1'}});
    for(const site of sites){
      await insert("INSERT INTO desk_sync(site,last_success) VALUES(?,'2027-01-01')",site);
      await insert("INSERT INTO desk_daily(site,date,impressions,clicks,source) VALUES(?,'2027-01-01',100,5,'GSC')",site);
    }
    await db.prepare("UPDATE desk_archives SET due=9999999999999").run();
    const initial=await readJSON('state');
    assert.equal(initial.daily.length,3);assert.deepEqual(Object.keys(initial.sync).sort(),[...sites].sort());
    assert.equal(initial.authorized,false);
    assert.equal(initial.busy,false);
    await send('sync',{});await send('backup',{});
    assert.equal((await db.prepare('SELECT COUNT(*) AS n FROM desk_archives WHERE due=0').first()).n,4);
    const task={site:'orbit',title:'=example',note:'"first", second',due:'2027-01-02',status:'todo',revision:0};
    const {id}=await send('task',task);assert.ok(id);
    await send('task',{...task,due:'2027-02-30'},400);
    const update={...task,id,original_site:task.site,status:'done',revision:1};
    await send('task',{...update,original_site:'meadow'},409);
    await send('task',update);
    await send('task',update,409);
    const latest=(await readJSON('state')).tasks[0];
    assert.equal(latest.revision,2);assert.equal(latest.status,'done');
    assert.match(await (await get('/api/brief/'+id)).text(),/Orbit.*example/);
    await get('/api/brief/9999',404);
    const tasks=await (await get('/api/tasks.csv')).text();
    assert.match(tasks,/"'=example"/);assert.match(tasks,/""first"", second/);
    const days=await (await get('/api/export.csv?site=meadow')).text();
    assert.match(days,/meadow/);assert.doesNotMatch(days,/orbit|beacon/);
    assert.match(await (await get('/api/site-brief?site=meadow&start=2027-01-01&end=2027-01-01')).text(),/5\.00%/);
    await get('/api/export.csv?site=meadow&start=2027-02-30',400);
    await get('/api/export.csv?site=invalid',400);
    const all=await (await get('/api/export-all.csv')).text();
    for(const site of sites)assert.ok(all.includes(site));
    async function upload(csv,site='meadow',token=null,status=200){
      const form=new FormData();form.set('site',site);
      form.set('file',new Blob([csv],{type:'text/csv'}),'fixture.csv');
      if(token!==null)form.set('token',token);
      return send('import'+(token===null?'?preview=1':''),form,status);
    }
    assert.equal((await upload(days)).unchanged,1);
    await upload(days,'orbit',null,400);
    const csv='站点,日期,曝光,点击\nmeadow,2027-01-01,120,6\nmeadow,2027-01-02,120,4';
    await upload(csv+'\nmeadow,2027-01-02,1,1','meadow',null,400);
    await upload(csv+'\nmeadow,2027-01-03,1,2','meadow',null,400);
    const preview=await upload(csv);assert.deepEqual(preview.sites,['meadow']);
    assert.equal(preview.added,1);assert.equal(preview.replaced,1);
    await upload(csv,'meadow','',409);await upload(csv.replace('120','121'),'meadow',preview.token,409);
    assert.equal((await readJSON('state')).daily.length,3);
    await upload(csv,'meadow',preview.token);await upload(csv,'meadow',preview.token,409);
    const merged=(await readJSON('state')).daily;
    assert.equal(merged.length,4);
    assert.ok(merged.every(r=>r.site==='meadow'?r.source==='CSV':r.source==='GSC'));
    const seo=await readJSON('seo?site=orbit');assert.equal(seo.site,'orbit');assert.equal(seo.status.serp.ready,false);
    await send('seo',{site:'orbit',tool:'metrics',keyword:'test'},400);
    await send('serp-key',{key:'invalid',confirmed:false},400);
    await send('serp-balance',{},400);await send('ga-property',{site:'meadow',property:'X'},400);
    for(const [id,site,stage] of [[1,'orbit','new'],[2,'meadow','won']]){
      await crm.prepare("INSERT INTO crm_customers(id,site,created,name,company,email,phone,country,note) VALUES(?,?,'2020-01-01','Buyer','','','','','')").bind(id,site).run();
      await crm.prepare("INSERT INTO crm_deals(id,site,customer_id,created,title,stage,stage_since,source,due,next_step,note,specs) VALUES(?,?,?,'2020-01-01','Test',?,'2020-01-01','mail','2020-01-01','Confirm','','{}')").bind(id,site,id,stage).run();
    }
    await insert("INSERT INTO dev_prospect_book(site,email,name,company,created) VALUES('meadow','test@example.invalid','Buyer','Example','')");
    await insert("INSERT INTO biz_mailboxes(site,account,purpose,last_success) VALUES('orbit','outreach@example.invalid','editor','2027-01-01')");
    await insert("INSERT INTO biz_letters VALUES(1,'orbit','outreach@example.invalid','sent','1',1,'<id>','thread','2020-01-01 10:00:00','Title','editor@sample.invalid','','outreach@example.invalid','editor@sample.invalid',0,10,'outreach',0)");
    const summary=await readJSON('sales-overview');
    assert.equal(summary.orbit.active,1);assert.equal(summary.orbit.due,1);assert.equal(summary.orbit.followup_split.late.editor,1);
    assert.equal(summary.meadow.due,0);assert.equal(summary.meadow.prospect_count,1);assert.equal(summary.orbit.prospect_count,0);
    assert.deepEqual(await readJSON('sales-overview?focus=meadow'),{meadow:summary.meadow});
    assert.deepEqual(await readJSON('sales-overview?focus=beacon'),{});
    await get('/api/sales-overview?focus=other',400);
    assert.equal(outbound,0);
    console.log('PASS dashboard assets, state, task CAS, briefs, exports, preview and confirmed imports, sync, backup, search and sales');
  }finally{await mf.dispose();}
})().catch(e=>{console.error(e.stack.slice(0,800));process.exitCode=1;});
