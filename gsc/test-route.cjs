// The only requests outside the local Worker go to the fake Google service below.
const assert=require('node:assert/strict');
const crypto=require('node:crypto'),fs=require('node:fs'),path=require('node:path');
const {Miniflare,Response}=require('miniflare');
const {build}=require('esbuild');
const source=file=>fs.readFileSync(path.join(__dirname,file),'utf8');
const base='https://fixture.invalid',api='/api/gsc-alerts',scope='https://www.googleapis.com/auth/webmasters.readonly';
const sites=['orbit','meadow','beacon'],[tc,ta,solo]=sites;
const key=crypto.randomBytes(32),iv=crypto.randomBytes(12),access='fixture-access-only';
const credentials={client_id:'fixture-id',client_secret:'fixture-client-secret',refresh_token:'fixture-refresh-only'};
const cipher=crypto.createCipheriv('aes-256-gcm',key,iv);
cipher.setAAD(Buffer.from('ExportCRM.GSC.v1'));
const sealed=Buffer.concat([iv,cipher.update(JSON.stringify(credentials)),cipher.final(),cipher.getAuthTag()]).toString('base64');
function noSecrets(text){
  for(const value of [access,...Object.values(credentials),key.toString('base64'),sealed,'provider-debug']){
    assert.ok(!text.includes(value),'Sensitive test value in output');
  }
}
const row=(key,impressions=100,clicks=10,position=8)=>({keys:[key],impressions,clicks,position,ctr:clicks/impressions});
const queryURL=site=>'https://searchconsole.googleapis.com/webmasters/v3/sites/'+encodeURIComponent(require('../core/brands.json')[site].gsc)+'/searchAnalytics/query';
const calls=[],ends=new Map();
let mode='',fault,gate;
async function google(req){
  try{
    assert.equal(req.method,'POST');
    if(req.url==='https://oauth2.googleapis.com/token'){
      const form=new URLSearchParams(await req.text());
      assert.equal(form.get('grant_type'),'refresh_token');
      for(const [k,v] of Object.entries(credentials))assert.ok(form.get(k)===v);
      calls.push('token');
      if(gate){gate.arrived();await gate.release;}
      if(mode==='expired')return Response.json({error:'invalid_grant',error_description:'provider-debug'},{status:400});
      return Response.json({access_token:access,scope:mode==='wide'?scope+' other':scope});
    }
    const site=sites.find(s=>req.url===queryURL(s));
    assert.ok(site,'Unexpected outbound request');
    assert.ok(req.headers.get('Authorization')==='Bearer '+access);
    const q=await req.json();
    assert.equal(q.type,'web');assert.equal(q.dataState,'final');
    const dim=q.dimensions[0];calls.push(site);
    if(mode==='quota')return Response.json({error:'provider-debug'},{status:429});
    if(mode==='bad')return new Response('provider-debug',{status:500});
    let rows;
    if(dim==='date'){
      const date=i=>new Date(Date.parse(q.endDate)-i*86400000).toISOString().slice(0,10);
      ends.set(site,date(2));rows=Array.from({length:60},(_,i)=>row(date(i+2)));
    }else{
      const current=q.endDate===ends.get(site);
      if(dim==='page')rows=[row('https://'+(mode==='cross'?ta:site)+'.example.org/guide',current?60:100)];
      else{assert.equal(dim,'query');rows=[row(site+' keyword',100,10,current?12:8)];}
    }
    return Response.json({rows,responseAggregationType:q.aggregationType});
  }catch(e){
    fault=e;return Response.json({error:'unexpected request'},{status:400});
  }
}

(async()=>{
  const edge=source('../core/private.mjs');
  const code=edge.slice(edge.indexOf('async function bounded('),edge.indexOf('const redirect='))+`
    import {alerts} from './route.mjs';
    import {dailyGSC} from './watch.mjs';
    export default {async fetch(req,env){
      const url=new URL(req.url);
      if(req.headers.has('x-fixture-unconfigured'))env={DB:env.DB};
      if(url.pathname==='/tick'){await dailyGSC(env);return Response.json({ok:true})}
      return alerts(req,url,env,{'Cache-Control':'no-store'},bounded);
    }};
  `;
  const compiled=await build({stdin:{contents:code,resolveDir:__dirname},format:'esm',write:false,bundle:true,
    plugins:[require('./test-config.cjs')],loader:{'.js':'text','.css':'text','.html':'text'}});
  const mf=new Miniflare({host:'127.0.0.1',port:0,modules:true,script:compiled.outputFiles[0].text,
    compatibilityDate:'2026-01-10',d1Databases:['DB'],d1Persist:false,bindings:{GSC_MASTER_V1:key.toString('base64')},outboundService:google});
  const send=(p,opts)=>mf.dispatchFetch(base+p,opts);
  async function call(p,body,status=200,headers={}){
    const opts=body?{method:'POST',headers:{Origin:base,'Content-Type':'application/json','X-ExportCRM':'1',...headers},body:JSON.stringify(body)}:{headers};
    const res=await send(p,opts),text=await res.text();
    if(fault)throw fault;
    noSecrets(text);assert.equal(res.status,status,text.slice(0,150));
    if(p!=='/tick')assert.equal(res.headers.get('cache-control'),'no-store');
    const data=JSON.parse(text);
    if(status!==200)assert.ok(data.error);
    return data;
  }
  const get=site=>call(api+'?site='+site);
  const refresh=(site,status,headers)=>call(api,{site,op:'refresh'},status,headers);
  const update=(site,settings,status)=>call(api,{site,op:'settings',settings},status);
  const home=()=>call(api+'/home');
  const tick=()=>call('/tick');
  try{
    const db=await mf.getD1Database('DB');
    const schema=source('schema.sql').trim().replace(/\s+/g,' ').replaceAll('; ',';\n');
    await db.exec(schema);await db.exec(schema);
    assert.equal((await db.prepare('SELECT count(*) n FROM gsc_watch').first()).n,3);
    for(const asset of ['/gsc-alerts','/gsc-assets/app.js','/gsc-assets/style.css']){
      const r=await send(asset);assert.equal(r.status,200);noSecrets(await r.text());
      assert.equal(await (await send(asset,{method:'HEAD'})).text(),'');
    }
    for(const suffix of ['','?site=unknown','?site=orbit&site=meadow'])await call(api+suffix,null,400);
    await refresh('other',400);await refresh(tc,403,{Origin:'https://other.invalid'});
    await refresh(tc,403,{'X-ExportCRM':''});await refresh(tc,403,{'Content-Type':'text/plain'});
    await call(api+'/home',{site:tc,op:'refresh'},405);
    assert.equal((await get(tc)).mode,'setup');await refresh(tc,409);await tick();
    assert.deepEqual(await home(),{sites:[]});
    await db.prepare('INSERT INTO gsc_access(id,sealed) VALUES(1,?)').bind(sealed).run();
    const absent={'x-fixture-unconfigured':'1'};
    assert.equal((await call(api+'?site='+tc,null,200,absent)).mode,'setup');
    await refresh(tc,409,absent);await call('/tick',null,200,absent);
    await update(tc,{dropPct:10},400);
    assert.deepEqual(calls,[]);
    const first=await refresh(tc);
    assert.equal(first.mode,'cloud');assert.equal(first.issue,'');assert.ok(first.updated);
    for(const n of [7,28]){
      assert.deepEqual(first.windows[n].events.map(e=>e.kind),['rank','drop']);
    }
    assert.deepEqual(calls,['token',...Array(9).fill(tc)]);
    assert.deepEqual((await get(ta)).windows,{});
    const summary=await home();
    assert.deepEqual(summary.sites.map(s=>s.site),[tc]);
    assert.deepEqual(summary.sites[0].counts[7],{drop:1,rank:1,rise:0,zero:0});
    assert.doesNotMatch(JSON.stringify(summary),/keyword|\/guide/);
    const custom={...first.settings,dropPct:60};
    const saved=await update(tc,custom);
    assert.deepEqual(saved.settings,custom);assert.deepEqual(saved.windows[7].events.map(e=>e.kind),['rank']);
    assert.deepEqual((await get(ta)).settings,first.settings);
    console.log('PASS assets, origin, site/config checks, isolated refresh and summary');

    for(const faultMode of ['wide','expired','quota','bad','cross']){
      mode=faultMode;const before=calls.length;
      const failed=await refresh(tc);
      assert.ok(failed.issue,faultMode);assert.equal(failed.updated,saved.updated);
      assert.deepEqual(failed.windows,saved.windows);
      if(['wide','expired'].includes(mode))assert.deepEqual(calls.slice(before),['token']);
      assert.equal((await home()).sites[0].issue,failed.issue);
      const lock=await db.prepare('SELECT lease,held_until,next_at FROM gsc_watch WHERE site=?').bind(tc).first();
      assert.equal(lock.lease,'');assert.equal(lock.held_until,0);assert.ok(lock.next_at>Date.now());
    }
    mode='';
    const ready=Promise.withResolvers(),resume=Promise.withResolvers();
    gate={arrived:ready.resolve,release:resume.promise};
    const job=refresh(tc);
    try{
      await Promise.race([ready.promise,job.then(()=>assert.fail('Expected token request'))]);
      await refresh(tc,409);await update(tc,first.settings,409);
    }finally{gate=null;resume.resolve();}
    assert.equal((await job).issue,'');assert.deepEqual((await get(tc)).settings,custom);
    console.log('PASS OAuth scope, provider errors, last good snapshot, lease contention and recovery');

    const start=calls.length;
    await tick();await tick();await tick();
    assert.equal(calls.length-start,20);
    for(const site of [ta,solo]){
      const report=await get(site);
      assert.equal(report.issue,'');assert.ok(report.updated);
      assert.deepEqual(report.windows[7].events.map(e=>e.key),[site+' keyword','https://'+site+'.example.org/guide']);
    }
    assert.deepEqual((await home()).sites.map(s=>s.site).sort(),[...sites].sort());
    await db.prepare("UPDATE gsc_watch SET lease='stale',held_until=1,next_at=0 WHERE site=?").bind(ta).run();
    assert.ok((await get(ta)).issue);await tick();assert.equal((await get(ta)).issue,'');
    noSecrets(JSON.stringify((await db.prepare('SELECT * FROM gsc_watch').all()).results));
    assert.equal(fault,undefined);
    console.log('PASS daily due-only site rotation, expired lease recovery and sensitive data exclusions');
  }finally{await mf.dispose()}
})().catch(e=>{console.error(e.stack.slice(0,650));process.exitCode=1});
