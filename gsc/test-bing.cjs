require('./test-config.cjs');
'use strict';
// Real Worker Web Crypto + local D1. Bing responses only from this test.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {build}=require('esbuild'),{Miniflare}=require('miniflare');
const root='https://fixture.invalid',read=s=>fs.readFileSync(path.resolve(__dirname,s),'utf8');
(async()=>{
  const {reportDate,verifiedSites,alertsFor,bingDefaults}=await import('./bing-data.mjs');
  assert.equal(reportDate('/Date(1316156400000-0700)/'),'2011-09-16');
  assert.equal(reportDate('2026-02-30'),null);
  assert.equal(reportDate('/Date(1780356600000+0800)/'),new Date(1780356600000+28800000).toISOString().slice(0,10));
  const ids=['orbit','meadow','beacon'],verified=Url=>({Url,IsVerified:true});
  const properties=[verified('https://other.invalid/'),verified('https://orbit.example.org.fake.invalid/'),verified('https://meadow.example.org/not-root/'),
    {Url:'https://meadow.example.org/',IsVerified:false},verified('http://orbit.example.org/'),verified('https://www.meadow.example.org/'),
    verified('https://beacon.example.org/'),verified('https://orbit.example.org/')];
  const sites=verifiedSites(properties);
  assert.deepEqual(sites,{orbit:'https://orbit.example.org/',meadow:'https://www.meadow.example.org/',beacon:'https://beacon.example.org/'});
  const edge=read('../core/private.mjs'),bounded=edge.slice(edge.indexOf('async function bounded('),edge.indexOf('const redirect='));
  const code=bounded+"import {bing,dailyBing} from './bing.mjs';export default {async fetch(req,env){const u=new URL(req.url);"+
    "if(u.pathname==='/tick'){await dailyBing(env);return Response.json({ok:true})}return await bing(req,u,env,{},bounded)}}";
  const out=await build({stdin:{contents:code,resolveDir:__dirname},bundle:true,write:false,format:'esm',plugins:[require('./test-config.cjs')],loader:{'.html':'text','.css':'text','.js':'text'}});
  const ok='a'.repeat(32),other='b'.repeat(32),wrong='c'.repeat(32),now=Date.now(),day=i=>new Date(now-i*86400000).toISOString().slice(0,10);
  const date=i=>'/Date('+Date.parse(day(i))+'+0000)/';
  let calls=[],problem='',pause,release;
  const mf=new Miniflare({host:'127.0.0.1',port:0,modules:true,script:out.outputFiles[0].text,compatibilityDate:'2026-01-10',
    d1Databases:['DB','CMS'],bindings:{ARCHIVE_MASTER_V1:Buffer.alloc(32,3).toString('base64')},outboundService:async request=>{
      const u=new URL(request.url),name=u.pathname.split('/').pop(),url=u.searchParams.get('siteUrl'),key=u.searchParams.get('apikey');
      assert.equal(u.origin,'https://ssl.bing.com');assert.equal(request.method,'GET');
      calls.push([name,url]);
      if(key===wrong)return new Response('do not echo '+key,{status:403});
      if(name==='GetUserSites')return Response.json({d:key===other?properties.filter(x=>x.Url==='https://orbit.example.org/'):properties});
      assert.ok(Object.values(sites).includes(url));assert.ok([ok,other].includes(key));
      if(problem==='redirect')return Response.redirect('https://blocked.invalid/');
      if(problem===name)return new Response('no',{status:429});
      if(name==='GetRankAndTrafficStats'&&pause){pause();await new Promise(done=>{release=done})}
      const i=ids.indexOf(Object.keys(sites).find(k=>sites[k]===url));
      if(name==='GetRankAndTrafficStats')return Response.json({d:Array.from({length:56},(_,k)=>({
        Date:date(k+1),Clicks:k>=7?10:2,Impressions:k>=7?500+i:120+i}))});
      if(name==='GetCrawlStats')return Response.json({d:[1,8,29].map(k=>({Date:date(k),InIndex:k===1?60:100,CrawlErrors:k===1?12:1,CrawledPages:10,
        Code4xx:3,Code5xx:1,InLinks:35,BlockedByRobotsTxt:2}))});
      assert.ok(['GetPageStats','GetQueryStats'].includes(name));
      const page=name==='GetPageStats';
      return Response.json({d:[...Array.from({length:8},(_,k)=>({Date:date(1+k*7),Query:page?url+'po/':'cable '+i,
        AvgImpressionPosition:k===0?19:k<4?12:5,Clicks:k?12:2,Impressions:page?(k?300:100):220})),
        {Date:date(8),Query:page?url+'missing/':'missing',Clicks:20,Impressions:800},
        ...(page?[{Date:date(1),Query:'https://foreign.invalid/',Clicks:49,Impressions:500}]:[])]});
    }});
  try{
    const db=await mf.getD1Database('DB'),cms=await mf.getD1Database('CMS');
    for(const [target,file] of [[db,'../core/cloud-schema.sql'],[db,'schema.sql'],[db,'bing.sql'],[db,'bing.sql'],[cms,'indexnow.sql']])
      await target.exec(read(file).trim().replace(/\s+/g,' ').replace(/; (?=CREATE|INSERT)/g,';\n'));
    for(let i=1;i<=56;i++)await db.prepare("INSERT INTO desk_daily VALUES ('orbit',?,20,500,'GSC')").bind(day(i)).run();
    const baseline=async()=>(await db.prepare("SELECT * FROM desk_daily ORDER BY date").all()).results;
    const unchanged=await baseline();
    const call=async (path,body,status=200,headers={})=>{
      const res=await mf.dispatchFetch(root+path,body?{method:'POST',headers:{'X-ExportCRM':'1',Origin:root,'Content-Type':'application/json',...headers},body:JSON.stringify(body)}:{});
      const text=await res.text();
      for(const k of [ok,wrong,other])assert.ok(!text.includes(k));
      assert.equal(res.status,status,text.slice(0,135));
      if(path!=='/tick')assert.match(res.headers.get('cache-control'),/no-store/);
      return JSON.parse(text);
    };
    const home=()=>call('/api/bing/home'),readSite=site=>call('/api/bing?site='+site),post=(...args)=>call('/api/bing',...args);
    assert.deepEqual(await home(),{connected:false,daily:[],sync:{},sites:[]});
    await call('/api/bing?site=meadow&site=orbit',null,400);
    await call('/api/bing?site=other',null,400);
    await post({op:'connect',key:ok},403,{origin:'https://foreign.invalid'});
    await post({op:'refresh',site:'__proto__'},400);await call('/tick');assert.equal(calls.length,0);
    await post({op:'connect',key:ok});assert.equal((await readSite('meadow')).busy,true);
    const cipher=async()=>db.prepare('SELECT sealed FROM bing_access').first('sealed');
    const saved=await cipher();assert.ok(saved&&!saved.includes(ok));
    await post({op:'connect',key:wrong},400);assert.equal(await cipher(),saved);
    for(const _ of ids)await call('/tick');
    assert.equal(calls.length,14);
    const overview=await home();
    assert.equal(overview.daily.length,168);assert.equal(overview.sites.length,3);
    for(const [i,site] of ids.entries()){
      const r=await readSite(site);
      assert.equal(r.issue,'');assert.equal(r.busy,false);assert.equal(r.url,sites[site]);assert.equal(r.daily[0].impressions,120+i);
      assert.equal(r.crawl[0].inIndex,60);assert.equal(overview.sync[site].inIndex,60);
      assert.deepEqual(r.pages.map(x=>x.key),[sites[site]+'po/']);
      assert.deepEqual(r.queries.map(x=>x.key),['cable '+i]);
      const w=r.windows[7];
      assert.ok(w.events.some(e=>e.kind==='drop'&&e.dimension==='page'));
      assert.ok(w.events.some(e=>e.kind==='rank'&&e.dimension==='query'));
      assert.ok(w.events.some(e=>e.dimension==='crawl'&&e.key==='抓取错误'));
      assert.equal(w.events.some(e=>e.reasons.join('').includes('Google')),site==='orbit');
      assert.ok(r.windows[28].events.some(e=>e.kind==='rank'));
      assert.ok(!JSON.stringify(w).includes('missing'));
      assert.ok(!JSON.stringify(r).includes(ok));
    }
    const base=await readSite('orbit');
    const sparse=alertsFor({...base,google:[],daily:base.daily.filter((_,i)=>i!==3)},bingDefaults);
    assert.ok(!sparse[7].events.some(e=>e.dimension==='site'));
    const settings={...base.settings,dropPct:95};
    await post({site:'orbit',op:'settings',settings});
    assert.equal((await readSite('orbit')).settings.dropPct,95);
    assert.equal((await readSite('meadow')).settings.dropPct,30);
    await post({site:'orbit',op:'settings',settings:{...settings,crawlDrop:0}},400);
    problem='GetCrawlStats';await post({op:'refresh',site:'orbit'});await call('/tick');
    assert.equal((await readSite('orbit')).crawl[0].inIndex,60);assert.ok((await readSite('orbit')).issue);
    problem='redirect';await post({op:'refresh',site:'orbit'});await call('/tick');
    assert.equal((await readSite('orbit')).daily.length,56);assert.ok((await readSite('orbit')).issue);
    problem='';await post({op:'refresh',site:'orbit'});
    const entered=new Promise(r=>{pause=r});const late=call('/tick');
    await entered;await post({op:'disconnect'});release();await late;
    assert.equal((await home()).connected,false);
    assert.equal(await cipher(),null);assert.equal((await home()).daily.length,168);
    await post({op:'connect',key:other});assert.equal((await readSite('meadow')).url,'');
    assert.deepEqual(await baseline(),unchanged);
    assert.equal(await db.prepare('SELECT COUNT(*) AS n FROM gsc_access').first('n'),0);
    console.log('PASS Bing private key encryption, provider isolation, scoped dates, alert periods, failure retention, disconnect, refresh and Google integrity');
  }finally{await mf.dispose()}
})().catch(e=>{console.error(e.stack?.slice(0,890));process.exitCode=1});
