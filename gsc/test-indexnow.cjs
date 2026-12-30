'use strict';
// Real content confirmations against temporary D1. External hosts and IndexNow are simulated.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {build}=require('esbuild'),{Miniflare}=require('miniflare');
const read=name=>fs.readFileSync(path.resolve(__dirname,name),'utf8');
const origin='https://desk.invalid';
(async()=>{
 const source=[
   "import {editor} from '../core/admin.mjs';",
   "import {indexStatus,indexConfigure,tickIndexNow} from './indexnow.mjs';",
   "export default {async fetch(req,env){",
   " const u=new URL(req.url);",
   " if(u.pathname.startsWith('/api/content'))return editor(req,u,env,{},r=>r.arrayBuffer());",
   " const {site,op}=await req.json();",
   " try{if(op==='tick'){await tickIndexNow(env);return Response.json({});}",
   " return Response.json(await (op?indexConfigure(env,site,op):indexStatus(env,site)));",
   " }catch(e){return Response.json({error:e.message},{status:e.publicStatus||500})}",
   "}};"
 ].join('\n');
 const built=await build({stdin:{contents:source,resolveDir:__dirname},bundle:true,write:false,format:'esm',
   plugins:[require('./test-config.cjs')],loader:{'.js':'text','.css':'text','.html':'text'}});
 const sent=[],proof=new Map();
 let status=200,wait;
 const sites=['orbit','meadow','beacon'];
 const mf=new Miniflare({host:'127.0.0.1',port:0,cf:false,script:built.outputFiles[0].text,modules:true,
   compatibilityDate:'2026-01-10',bindings:{ENABLED:sites.join(',')},d1Databases:['CMS'],d1Persist:false,
   outboundService:async req=>{
     if(req.method==='GET')return req.url.endsWith('.txt')?new Response(proof.get(req.url)||'wrong'):new Response(null,{status:404});
     sent.push({url:req.url,body:await req.json()});
     if(wait)await wait();
     return new Response(null,{status});
   }});
 try{
   const db=await mf.getD1Database('CMS');
   const schema=file=>db.exec(read(file).trim().replace(/\s+/g,' ').replaceAll('; ',';\n'));
   const call=async(path,body,expected=200)=>{
     const r=await mf.dispatchFetch(origin+path,{method:'POST',headers:{Origin:origin,'X-ExportCRM':'1','Content-Type':'application/json'},body:JSON.stringify(body)});
     const result=await r.json();
     assert.equal(r.status,expected,JSON.stringify(result).slice(0,180));return result;
   };
   const api=(site,op,expected)=>call('/test',{site,op},expected);
   const tick=()=>api(null,'tick');
   const save=async(site,slug,kind='article')=>(await call('/api/content/save',{site,slug,kind,revision:0,title:'Test article',description:'Test description',body:'Test body'})).item;
   const confirm=async({site,id,revision},action)=>{
     const data={site,id,revision,action,redirect:''},preview=await call('/api/content/preview',data);
     const request={...data,token:preview.token,confirmed:true};
     await call('/api/content/confirm',{...request,confirmed:false},400);
     const result=await call('/api/content/confirm',request);
     await call('/api/content/confirm',request,409);
     return result.item;
   };
   await schema('../core/schema.sql');
   const site=sites[0];
   assert.equal((await api(site)).key,'');
   await tick();
   await api(site,'indexEnable',503);
   // Even with the new tables unavailable, a confirmed change still succeeds.
   assert.equal((await confirm(await save(site,'pre-install'),'publish')).state,'published');
   await schema('indexnow.sql');
   const records=await Promise.all(sites.map(s=>api(s)));
   assert.equal(new Set(records.map(r=>r.key)).size,3);
   await schema('indexnow.sql');
   await api('bad','indexPrepare',400);
   await api(site,'indexEnable',409);
   for(const [i,s] of sites.entries()){
     const {url,key}=records[i];
     assert.equal(url,'https://'+s+'.example.org/'+key+'.txt');
     await api(s,'indexPrepare');
     assert.equal((await api(s)).key,key);
     assert.equal((await api(s)).enabled,false);
     proof.set(url,key);await api(s,'indexEnable');
     const draft=await save(s,'sample');
     assert.equal((await api(s)).pending,0);
     const published=await confirm(draft,'publish');
     assert.equal((await api(s)).pending,1);
     const hidden=await confirm(published,'hide');
     assert.equal((await api(s)).pending,1,'latest change replaces older pending URL');
     assert.equal(sent.length,i);
     status=i?200:202;
     await Promise.all([tick(),tick()]);
     assert.equal(sent.length,i+1);
     assert.deepEqual(sent.at(-1),{url:'https://api.indexnow.org/indexnow',body:{host:s+'.example.org',key,keyLocation:url,urlList:['https://'+s+'.example.org'+hidden.path]}});
     assert.equal((await api(s)).lastStatus,i?'ok':'validating');
     assert.equal((await api(s)).pending,0);
     const restored=await confirm(hidden,'restore');
     assert.equal((await api(s)).pending,1);
     await api(s,'indexDisable');
     assert.equal((await api(s)).pending,0);
     await confirm(restored,'hide');await tick();
     assert.equal(sent.length,i+1);
   }
   await api(site,'indexEnable');
   await confirm(await save(site,'unit-test','product'),'publish');
   status=429;
   for(let i=0;i<4;i++){
     await tick();await tick();
     assert.equal(sent.length,i+4);
     const row=await api(site);
     assert.equal(row.lastStatus,i===3?'failed':'retry');
     await db.prepare('UPDATE indexnow_queue SET due=0 WHERE site=?').bind(site).run();
   }
   await tick();assert.equal(sent.length,7);
   assert.equal((await api(site)).failed,1);
   await api(site,'indexRetry');
   status=200;await tick();
   assert.equal((await api(site)).failed,0);
   assert.equal(sent.length,8);
   assert.ok(sent.at(-1).body.urlList[0].endsWith('/products/unit-test'));
   await db.prepare("INSERT INTO indexnow_queue(site,path,revision) VALUES(?, '//untrusted.invalid/',1)").bind(site).run();
   await tick();assert.equal(sent.length,8);
   assert.equal((await api(site)).failed,1);
   await api(site,'indexDisable');
   await api(site,'indexEnable');
   await db.prepare("INSERT INTO content(site,id,kind,path,route,source,state,title,live) "+
     "VALUES(?,'old','article','/articles/test-note/','/articles/test-note','original','published','Test','{\"title\":\"Live\"}')").bind(site).run();
   const original=await confirm({site,id:'old',revision:1},'revert');
   assert.equal((await api(site)).pending,1);
   // Hold a reply while the original is hidden. A stale acknowledgement cannot delete the newer job.
   let started,release;
   const ready=new Promise(resolve=>{started=resolve;});
   wait=()=>new Promise(resolve=>{release=resolve;started();});
   const inFlight=tick();
   await Promise.race([ready,inFlight.then(()=>assert.fail('expected in-flight submission'))]);
   wait=null;
   try{await confirm(original,'hide');}finally{release();}
   await inFlight;
   assert.equal((await api(site)).pending,1);
   await tick();assert.equal((await api(site)).pending,0);
   assert.deepEqual(sent.slice(-2).map(r=>r.body.urlList[0]),Array(2).fill('https://orbit.example.org/articles/test-note/'));
   console.log('PASS IndexNow ownership files, confirmed public URLs only, site isolation, dedup, pause, 202 and bounded retries');
 }finally{await mf.dispose();}
})().catch(e=>{console.error(e.stack);process.exitCode=1;});
