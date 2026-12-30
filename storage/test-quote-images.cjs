// Isolated storage regression. Fake bindings and no external requests.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {build}=require('esbuild'),{Miniflare}=require('miniflare');
const read=name=>fs.readFileSync(path.join(__dirname,name),'utf8');
const base='https://quote.invalid',url='/api/storage/quote-images',store='/api/storage';
const headers={origin:base,'x-exportcrm':'1'};
const tc='orbit',ta='meadow',quote={site:tc,kind:'quote',id:1},other={site:ta,kind:'quote',id:3};
const deal={...quote,kind:'deal'},revision={...quote,id:2};
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/aXsAAAAASUVORK5CYII=','base64');
const jpeg=Buffer.from('ffd8ffe000044a46ffc0000b080258032001011100ffda0008010100003f0001ffd9','hex');
const webp=Buffer.from('5249464612000000574542505650384c050000002f1fc3950000','hex');
(async()=>{
  const source=read('../core/private.mjs'),bounded=source.slice(source.indexOf('async function bounded('),source.indexOf('const redirect='));
  const {outputFiles}=await build({stdin:{resolveDir:__dirname,contents:bounded+`
    import {storage,expireFiles} from './route.mjs';
    export default {async fetch(req,env){
      const u=new URL(req.url);
      if(u.pathname==='/expire'){await expireFiles(env);return new Response('ok');}
      const fake=Number(req.headers.get('test-size'));
      if(fake){
        const b=env.BACKUPS;
        env={...env,BACKUPS:{list:async()=>({objects:[{size:fake}]}),put:b.put.bind(b),get:b.get.bind(b)}};
      }
      return storage(req,u,env,{'Cache-Control':'private, no-store'},bounded);
    }};`},bundle:true,write:false,format:'esm',loader:{'.css':'text','.js':'text','.html':'text'},
    plugins:[{name:'no-mail',setup(api){
      api.onResolve({filter:/cloudmail\/files\.mjs$/},()=>({path:'files',namespace:'stub'}));
      api.onLoad({filter:/.*/,namespace:'stub'},()=>({contents:"export const mailFiles=()=>{throw Error('no mail')}"}));
    }}]});
  const mf=new Miniflare({host:'127.0.0.1',port:0,script:outputFiles[0].text,modules:true,d1Persist:false,r2Persist:false,
    d1Databases:['DB','CRM','MAIL_DB','CMS'],r2Buckets:['BACKUPS'],compatibilityDate:'2026-01-10',outboundService:()=>{throw Error('no network')}});
  try{
    const db=await mf.getD1Database('DB'),crm=await mf.getD1Database('CRM'),bucket=await mf.getR2Bucket('BACKUPS');
    const schema=async(target,s)=>target.exec(s.trim().replace(/\s+/g,' ').replace(/; /g,';\n'));
    await schema(db,read('../core/cloud-schema.sql'));
    await schema(db,read('quote-images.sql'));
    await schema(db,read('quote-images.sql'));
    await crm.exec(read('../crm/schema.sql').trim().replace(/\s+/g,' ').replaceAll('; ',';\n'));
    for(const [site,id] of [[tc,1],[ta,2]]){
      await crm.prepare("INSERT INTO crm_customers(id,site,created,name,company,email,phone,country,note) VALUES(?,?,'today','Test','','','','','')").bind(id,site).run();
      await crm.prepare("INSERT INTO crm_deals VALUES(?,?,'today',?,'Test','quoted','today','mail','','','','{}')").bind(id,site,id).run();
    }
    for(const [site,id,parent,v] of [[tc,1,1,1],[tc,2,1,2],[ta,3,2,1]]){
      await crm.prepare("INSERT INTO crm_quotes(id,site,created,deal_id,number,revision,currency,valid_until,terms,note,status,items,total,net,tax_amount) VALUES(?,?,'today',?,'A1',?,'USD','2030-12-01','','','sent','[]','10','10','0')").bind(id,site,parent,v).run();
    }
    const send=async (route,opt={},expect=200)=>{
      const res=await mf.dispatchFetch(base+route,opt);
      if(expect&&res.status!==expect)throw Error(route+' '+res.status+' '+(await res.text()).slice(0,160));
      assert.match(res.headers.get('cache-control'),/no-store/);return res;
    };
    const get=async (ref,expect)=>send(url+'?'+new URLSearchParams(ref),{},expect);
    const files=async ref=>(await (await get(ref)).json()).files;
    const overview=async site=>(await (await send(store+'?site='+site)).json()).files;
    const body=async(ref,data=png,name='报价 A.png',type='image/png')=>{
      const form=new FormData();
      for(const [k,v] of Object.entries(ref))form.append(k,String(v));
      form.append('file',new Blob([data],{type}),name);
      const input=new Response(form);
      return {method:'POST',headers:{...headers,'content-type':input.headers.get('content-type')},body:await input.arrayBuffer()};
    };
    const upload=async(ref,data,name,type,status=200,opts={})=>{
      const req=await body(ref,data,name,type);Object.assign(req.headers,opts);
      return (await send(url,req,status)).json();
    };
    const post=(route,values,status=200)=>send(route,{method:'POST',headers:{...headers,'content-type':'application/json'},body:JSON.stringify(values)},status);
    const unlink=(ref,file,status)=>post(url,{...ref,op:'unlink',file},status);
    const remove=(ids,status)=>post(store,{site:tc,op:'remove',ids},status);
    assert.deepEqual(await files(quote),[]);
    for(const invalid of [{...quote,site:ta},{...quote,site:'beacon'},{...quote,kind:'customer'},{...quote,id:0},{...quote,id:'01'},{...quote,id:999}]){
      await get(invalid,400);await upload(invalid,png,'a.png','image/png',400);
    }
    await send(url+'?site='+tc+'&kind=quote&id=1&id=2',{},400);
    await upload(quote,png,'a.png','image/png',403,{origin:'https://elsewhere.invalid'});
    await upload(quote,png,'a.png','image/png',403,{'x-exportcrm':'0'});
    const huge=Buffer.from(png);huge.writeUInt32BE(99999,16);
    const animation=Buffer.from(png);animation.write('acTL',37);
    for(const [data,name,kind] of [[Buffer.from('<svg/>'),'a.svg','image/svg+xml'],[Buffer.from('<svg/>'),'a.png','image/png'],
      [png,'a.jpg','image/jpeg'],[png,'a.png','text/html'],[png.subarray(0,30),'a.png','image/png'],[jpeg.subarray(0,-1),'a.jpeg','image/jpeg'],
      [huge,'a.png','image/png'],[animation,'a.png','image/png'],[Buffer.alloc(1),'a.png','image/png']])await upload(quote,data,name,kind,400);
    await upload(quote,Buffer.alloc(10*1024*1024+17000),'a.png','image/png',413);
    await upload(quote,png,'a.png','image/png',400,{'test-size':String(9_500_000_000-png.length)});
    assert.equal((await bucket.list()).objects.length,0);
    const {file}=await upload(quote);
    assert.equal(file.type,'image/png');assert.equal(file.name,'报价 A.png');
    assert.deepEqual(await files(quote),[file]);assert.deepEqual(await files(deal),[]);
    assert.deepEqual((await upload(quote,png,'another.png')).file,file);
    const reused=await upload(revision,png,'revision.png','image/png',200,{'test-size':'9900000000'});
    assert.equal(reused.file.id,file.id);
    assert.equal((await upload(deal)).file.id,file.id);
    assert.equal((await bucket.list()).objects.length,1);
    const external=(await upload(other)).file;assert.notEqual(external.id,file.id);
    const preview=await get({...quote,file:file.id});
    assert.equal(preview.headers.get('content-type'),'image/png');assert.equal(preview.headers.get('x-content-type-options'),'nosniff');
    assert.match(preview.headers.get('content-disposition'),/^inline;/);
    assert.deepEqual(Buffer.from(await preview.arrayBuffer()),png);
    const download=await get({...revision,file:file.id,download:1});
    assert.match(download.headers.get('content-disposition'),/^attachment;.*revision\.png/);
    assert.deepEqual(Buffer.from(await download.arrayBuffer()),png);
    await get({...other,file:file.id},400);await get({...quote,file:external.id},400);
    await unlink(other,file.id,400);
    assert.equal((await overview(tc))[0].links.length,3);
    await unlink(revision,file.id);
    await get({...revision,file:file.id},400);
    await get({...quote,file:file.id});await remove([file.id],400);
    await unlink(quote,file.id);await unlink(deal,file.id);
    assert.equal((await overview(tc))[0].links.length,0);
    assert.equal((await bucket.list()).objects.length,2);
    await remove([file.id]);await get({...other,file:external.id});
    await send(store+'/upload',await body({site:tc,retention:'temp'},jpeg,'legacy.jpg','image/jpeg'));
    const temp=(await overview(tc))[0];assert.ok(temp.expires);
    assert.equal((await upload(quote,jpeg,'复用.jpeg','image/jpeg')).file.id,temp.id);
    assert.equal((await overview(tc))[0].expires,'');
    await db.prepare("UPDATE desk_files SET expires='2000-01-01' WHERE id=?").bind(temp.id).run();
    await mf.dispatchFetch(base+'/expire');await get({...quote,file:temp.id});
    await send(store+'/upload',await body({site:tc,retention:'keep'},Buffer.from('ordinary'),'file.txt','text/plain'));
    const ordinary=(await overview(tc)).find(f=>f.name==='file.txt');
    await remove([ordinary.id,temp.id],400);assert.equal((await overview(tc)).length,2);
    const approved={site:tc,op:'remove',ids:[ordinary.id,temp.id],links:{[temp.id]:[{kind:'quote',id:1}]}};
    await upload(deal,jpeg,'shared.jpeg','image/jpeg');
    await post(store,approved,400);
    await unlink(quote,temp.id);
    await post(store,approved,400);
    await post(store,{...approved,site:ta},400);
    await post(store,{...approved,links:{[temp.id]:true}},400);
    assert.equal((await overview(tc)).length,2);
    await get({...deal,file:temp.id});
    await upload(quote,jpeg,'复用.jpeg','image/jpeg');
    approved.links[temp.id].push({kind:'deal',id:1});
    await post(store,approved);
    assert.deepEqual(await overview(tc),[]);
    assert.deepEqual(await files(quote),[]);assert.deepEqual(await files(deal),[]);
    assert.equal(await bucket.head('attachments/v1/'+tc+'/'+temp.id),null);
    assert.equal(await bucket.head('attachments/v1/'+tc+'/'+ordinary.id),null);
    assert.equal((await db.prepare("SELECT count(*) n FROM desk_quote_images WHERE site=?").bind(tc).first()).n,0);
    await get({...other,file:external.id});
    await post(store,approved,400);
    assert.notEqual((await upload(quote,jpeg,'复用.jpeg','image/jpeg')).file.id,temp.id);
    await upload(quote,webp,'试样.webp','image/webp');
    for(let i=0;i<10;i++){
      const image=Buffer.from(png);image.writeUInt32BE(i+2,16);
      await upload(quote,image,'page'+i+'.png');
    }
    const keysBefore=(await bucket.list()).objects.length;
    await upload(quote,png,'overflow.png','image/png',400);
    assert.equal((await files(quote)).length,12);assert.equal((await bucket.list()).objects.length,keysBefore);
    const pending=crypto.randomUUID();
    await db.prepare("INSERT INTO desk_files VALUES(?,?,?,'upload',300,'manual','2020-01-01','','upload')").bind(pending,tc,pending).run();
    const blocked=await upload(revision,png,'a.png','image/png',400,{'test-size':'9499999700'});
    assert.ok(blocked.error);assert.equal((await files(revision)).length,0);
    console.log('PASS original images: owner requests, format/size guards, versions and brands, dedup, temporary promotion, unlink, batch delete, expiry, count and in-flight quota');
  }finally{await mf.dispose();}
})().catch(e=>{console.error(e.stack?.slice(0,1000));process.exitCode=1});
