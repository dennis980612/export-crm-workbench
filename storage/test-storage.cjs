// Ephemeral D1/R2 only. No account credentials, outbound network or actual mailbox.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {build}=require('esbuild');
const {Miniflare}=require('miniflare');

(async()=>{
  const source=file=>fs.readFileSync(path.join(__dirname,file),'utf8');
  const edge=source('../core/private.mjs');
  const bounded=edge.slice(edge.indexOf('async function bounded('),edge.indexOf('const redirect='));
  const mock=`export async function mailFiles(env,site,id,folder,uid){
    if(site!=='orbit'||id!=='test-mailbox'||folder!=='inbox'||uid!==42)return {files:[],warning:'附件不可用'};
    return {files:[{name:'客户报价单.xlsx',bytes:new Uint8Array([0,1,42,255])}],warning:'仅模拟附件'};
  }`;
  const {outputFiles}=await build({
    stdin:{resolveDir:__dirname,contents:bounded+`
      import {storage,expireFiles} from './route.mjs';
      export default {async fetch(req,env){
        const url=new URL(req.url);
        if(url.pathname==='/test-expire'){await expireFiles(env);return Response.json({ok:true});}
        // Simulate an almost-full bucket without allocating gigabytes.
        const size=Number(req.headers.get('x-test-usage'));
        if(size)env={...env,BACKUPS:{list:async()=>({objects:[{size}]})}};
        if(req.headers.has('x-test-total'))env={...env,ANALYTICS_SQL:{query:async()=>({data:[
          {bucket:'community-files',bytes:24,metadata:6},{bucket:'unrelated',bytes:9499999970,metadata:1}
        ]})}};
        return storage(req,url,env,{'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'},bounded);
      }};`},
    bundle:true,write:false,format:'esm',
    plugins:[{name:'offline',setup(api){
      api.onResolve({filter:/cloudmail\/files\.mjs$/},()=>({path:'mail',namespace:'stub'}));
      api.onResolve({filter:/\.(?:css|html|js)$/},()=>({path:'asset',namespace:'stub'}));
      api.onLoad({filter:/.*/,namespace:'stub'},({path})=>({contents:path==='mail'?mock:'export default "";'}));
    }}]
  });
  const mf=new Miniflare({host:'127.0.0.1',port:0,script:outputFiles[0].text,modules:true,compatibilityDate:'2026-01-10',
    d1Persist:false,d1Databases:['DB','MAIL_DB','CRM','CMS'],r2Buckets:['BACKUPS'],r2Persist:false,
    outboundService:()=>{throw Error('Network disabled');}});
  const base='https://desk.example.invalid',url='/api/storage',tc='orbit',ta='meadow',solo='beacon';
  const headers={origin:base,'x-exportcrm':'1'};
  async function request(route,options={},status=200){
    const response=await mf.dispatchFetch(base+route,options);
    if(response.status!==status)assert.fail(route+' expected '+status+', got '+response.status+' '+(await response.text()).slice(0,180));
    if(route.startsWith(url))assert.match(response.headers.get('cache-control'),/no-store/);
    return response;
  }
  const post=(data,status=200,changes={},suffix='')=>request(url+suffix,{method:'POST',
    headers:{...headers,'content-type':'application/json',...changes},body:JSON.stringify(data)},status);
  const change=(site,op,ids,status)=>post({site,op,ids},status);
  const list=async site=>(await request(url+'?site='+site)).json();
  const get=(site,id,status)=>request(url+'/file?site='+site+'&id='+encodeURIComponent(id),{},status);
  async function upload(site,name,contents,retention='keep',status=200,box,usage=0){
    const form=new FormData();
    form.set('site',site);form.set('retention',retention);form.set('file',new Blob([contents]),name);
    if(box)form.set('box',box);
    const encoded=new Response(form);
    const response=await request(url+'/upload',{method:'POST',
      headers:{...headers,'x-test-usage':String(usage),'content-type':encoded.headers.get('content-type')},body:await encoded.arrayBuffer()},status);
    return response.json();
  }
  try{
    const db=await mf.getD1Database('DB'),mail=await mf.getD1Database('MAIL_DB'),bucket=await mf.getR2Bucket('BACKUPS');
    for(const [binding,file] of [[db,'../core/cloud-schema.sql'],[mail,'../cloudmail/schema.sql']]){
      await binding.exec(source(file).trim().replace(/\s+/g,' ').replaceAll('; ',';\n'));
    }
    await mail.exec("INSERT INTO mail_accounts(id,site,provider,purpose,account,sealed,updated) VALUES('test-mailbox','orbit','tencent','customer','demo@example.invalid','stub','now')");
    const protectedKeys=['cloud/daily/DB-2026-01-01.tdc','reader/reader.mjs','history/desktop-50.zip'];
    for(const key of protectedKeys)await bucket.put(key,'reserved');
    const keys=async()=> (await bucket.list()).objects.map(o=>o.key).sort();
    const overview=await list(tc);
    assert.equal(overview.dbs.length,4);
    assert.equal(overview.brands.length,3);
    assert.equal(overview.bytes,24);
    assert.equal(overview.other,24);
    assert.deepEqual(overview.files,[]);
    const full=await request(url+'?site='+tc,{headers:{'x-test-total':'1'}});
    const estimate=await full.json();
    assert.equal(estimate.estimate,9500000001);
    assert.equal(estimate.bytes,24);
    assert(!JSON.stringify(estimate).includes('unrelated'));
    const uploadTooMuch=new FormData();
    uploadTooMuch.set('site',tc);uploadTooMuch.set('retention','keep');uploadTooMuch.set('file',new Blob(['sample']),'test.png');
    const largeForm=new Response(uploadTooMuch);
    const denied=await request(url+'/upload',{method:'POST',headers:{...headers,'x-test-total':'1','content-type':largeForm.headers.get('content-type')},body:await largeForm.arrayBuffer()},400);
    assert.match((await denied.json()).error,/95%/);
    await request(url+'?site='+tc+'&site='+ta,{},400);
    await request(url+'?site=other',{},400);
    await upload(tc,'empty.pdf','','temp',400);
    await upload(tc,'bad.pdf','test','unknown',400);
    await upload(tc,'large.pdf',new Uint8Array(10*1024*1024+1),'keep',400);
    assert.match((await upload(tc,'full.pdf','a','temp',400,null,8_499_999_999)).error,/85%/);
    assert.match((await upload(tc,'full.pdf','a','keep',400,null,9_499_999_999)).error,/95%/);

    const mailResponse=await post({site:tc,box:'test-mailbox',folder:'inbox',uid:42},200,{},'/mail');
    const parts=await mailResponse.formData(),file=parts.get('file');
    assert.equal(parts.get('warning'),'仅模拟附件');
    assert.equal(file.name,'客户报价单.xlsx');
    const bytes=new Uint8Array(await file.arrayBuffer());
    assert.deepEqual([...bytes],[0,1,42,255]);
    assert.deepEqual(await keys(),[...protectedKeys].sort());
    await upload(ta,file.name,bytes,'keep',400,'test-mailbox');
    await upload(tc,file.name,bytes,'temp',200,'test-mailbox');
    await upload(tc,'重复.xlsx',bytes,'temp');
    const view=await list(tc);
    assert.equal(view.files.length,1);
    const [first]=view.files;
    assert.equal(first.name,file.name);
    assert.equal(first.source,'邮件 · demo@example.invalid');
    assert.ok(first.expires&&Date.parse(first.expires)-Date.parse(first.created)===7*86400000);
    const download=await get(tc,first.id);
    assert.equal(download.headers.get('content-type'),'application/octet-stream');
    assert.equal(download.headers.get('content-disposition'),"attachment; filename*=UTF-8''"+encodeURIComponent(file.name));
    assert.equal(download.headers.get('x-content-type-options'),'nosniff');
    assert.deepEqual(new Uint8Array(await download.arrayBuffer()),bytes);
    await upload(ta,'图纸.step',bytes);
    const [other]=(await list(ta)).files;
    assert.notEqual(other.id,first.id);
    assert.deepEqual((await list(solo)).files,[]);
    assert.equal((await list(tc)).bytes,32);
    await get(ta,first.id,400);
    await get(tc,protectedKeys[0],400);

    const before=await keys(),op={site:tc,op:'remove',ids:[first.id]};
    await post(op,403,{origin:'https://other.example.invalid'});
    await post(op,403,{'x-exportcrm':'0'});
    await post(op,403,{},'?extra=yes');
    await post(op,400,{'content-type':'text/plain'});
    await request(url+'/file',{method:'POST',headers},405);
    await change(tc,'unknown',[first.id],400);
    for(const ids of [[],[first.id,first.id],[first.id,other.id],[first.id,protectedKeys[1]],Array.from({length:51},()=>crypto.randomUUID())]){
      await change(tc,'remove',ids,400);
    }
    await change(tc,'keep',[first.id,other.id],400);
    assert.deepEqual(await keys(),before);
    assert.deepEqual((await list(tc)).files,[first]);
    assert.deepEqual((await list(ta)).files,[other]);
    await change(tc,'keep',[first.id]);
    assert.equal((await list(tc)).files[0].expires,'');
    await upload(tc,'second.pdf','second','temp');
    await upload(tc,'duplicate.pdf','second','keep');
    const items=(await list(tc)).files;
    assert.equal(items.length,2);
    assert.ok(items.every(f=>!f.expires));
    await upload(tc,'expire.pdf','expire','temp');
    await upload(solo,'future.pdf','future','temp');
    await upload(ta,'interrupted.pdf','incomplete');
    await upload(solo,'pending.pdf','previous removal');
    await db.exec("UPDATE desk_files SET state='upload',created='2000-01-01' WHERE name='interrupted.pdf'");
    await db.exec("UPDATE desk_files SET state='removing' WHERE name='pending.pdf'");
    await db.exec("UPDATE desk_files SET expires='2000-01-01T00:00:00.000Z' WHERE name='expire.pdf'");
    await request('/test-expire');
    await request('/test-expire');
    assert.deepEqual((await list(tc)).files,items);
    assert.equal((await list(solo)).files.length,1);
    assert.equal((await keys()).length,protectedKeys.length+4);
    await change(tc,'remove',items.map(f=>f.id));
    assert.deepEqual((await list(tc)).files,[]);
    await get(tc,first.id,400);
    await change(tc,'remove',[first.id],400);
    assert.deepEqual((await list(ta)).files,[other]);
    await change(ta,'remove',[other.id]);
    await change(solo,'remove',[(await list(solo)).files[0].id]);
    assert.deepEqual(await keys(),[...protectedKeys].sort());
    for(const key of protectedKeys)assert.equal(await (await bucket.get(key)).text(),'reserved');
    console.log('PASS storage: D1/R2, mailbox multipart, Unicode, duplicate files, scope, validation, retention, expiry, atomic removal, protected assets');
  }finally{await mf.dispose();}
})().catch(error=>{console.error(error);process.exitCode=1;});
