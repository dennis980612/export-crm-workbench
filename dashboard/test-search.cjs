// Only in-memory test keys, D1 and deterministic provider responses. No external network.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {Miniflare,Response}=require('miniflare'),{build}=require('esbuild');
const sites=['orbit','meadow','beacon'],tools=['queries','pages','metrics','ideas','ga4','serp','speed'];
const secret=()=>crypto.randomBytes(24).toString('hex');
const archive=crypto.randomBytes(32),google=crypto.randomBytes(32),token=secret(),serpKey=secret(),speedKey=secret();
const client_secret=secret(),refresh_token=secret(),developer_token=secret();
const scopes={ads:'adwords',gsc:'webmasters.readonly',ga4:'analytics.readonly'};
const secrets=[serpKey,speedKey,client_secret,refresh_token,developer_token,token,'provider-debug',archive.toString('base64'),google.toString('base64')];
function encrypt(key,aad,plain){
  const iv=crypto.randomBytes(12),cipher=crypto.createCipheriv('aes-256-gcm',key,iv);
  cipher.setAAD(Buffer.from(aad));
  const envelope=Buffer.concat([iv,cipher.update(plain),cipher.final(),cipher.getAuthTag()]).toString('base64');
  secrets.push(envelope);return envelope;
}
function privateOutput(text){for(const s of secrets)assert.ok(!text.includes(s),'Test credential in response or stored report');}
let fault='',failed;
const calls=[];
async function provider(req){
  const url=new URL(req.url),q=url.searchParams;
  try{
    calls.push(url.hostname+url.pathname);
    assert.equal(url.protocol,'https:');
    if(url.hostname==='serpapi.com'){
      assert.ok(q.get('api_key')===serpKey);
      if(url.pathname==='/account.json')return Response.json({total_searches_left:fault==='empty'?0:20});
      assert.equal(url.pathname,'/search.json');assert.equal(q.get('q'),'M12');
      return Response.json({organic_results:[{title:fault==='echo'?serpKey:'Product',position:1,link:'https://source.invalid/product?private=test'}]});
    }
    if(url.hostname==='www.googleapis.com'&&url.pathname.includes('pagespeed')){
      assert.ok(req.headers.get('X-Goog-Api-Key')===speedKey);
      assert.ok(['https://orbit.example.org/blog/example','https://orbit.example.org/'].includes(q.get('url')));
      return Response.json({id:q.get('url'),lighthouseResult:{categories:{performance:{score:.88}},
        finalUrl:fault==='cross'?'https://orbit.example.org.other.invalid/':q.get('url'),
        audits:{'first-contentful-paint':{title:'FCP',displayValue:fault==='echo'?speedKey:'1 s'}}}});
    }
    if(url.hostname==='oauth2.googleapis.com'){
      const body=new URLSearchParams(await req.text());
      assert.ok(body.get('refresh_token')===refresh_token);
      const scope=scopes[body.get('client_id')];assert.ok(scope);
      return Response.json({access_token:token,scope:'https://www.googleapis.com/auth/'+scope});
    }
    assert.ok(req.headers.get('authorization')==='Bearer '+token);
    if(url.hostname==='www.googleapis.com'&&url.pathname==='/webmasters/v3/sites'){
      return Response.json({siteEntry:sites.slice(0,fault==='partial'?1:3).map(s=>({siteUrl:require('../core/brands.json')[s].gsc,permissionLevel:'siteOwner'}))});
    }
    const body=await req.json();
    if(url.hostname==='searchconsole.googleapis.com'){
      assert.ok(decodeURIComponent(url.pathname).includes('sc-domain:orbit.example.org'));
      const dim=body.dimensions[0];
      const key=dim==='date'?body.endDate:dim==='query'?'M12':'https://orbit.example.org/blog/example';
      return Response.json({rows:[{keys:[key],clicks:2,impressions:40,position:9,ctr:.05}]});
    }
    if(url.hostname==='googleads.googleapis.com'){
      assert.equal(req.headers.get('developer-token'),null);
      if(body.keywords?.[0]!=='example')assert.deepEqual(body.keywords||body.keywordSeed.keywords,['M12','M16']);
      const item={text:'M12',keywordMetrics:{avgMonthlySearches:'55',competition:'LOW',monthlySearchVolumes:[]}};
      return Response.json({results:[{...item,keywordIdeaMetrics:item.keywordMetrics}]});
    }
    if(url.hostname==='analyticsdata.googleapis.com'){
      assert.match(url.pathname,/properties\/224466:runReport/);
      assert.match(body.dimensionFilter.filter.stringFilter.value,/meadow/);
      if(fault==='none')return Response.json({rowCount:0});
      return Response.json({rows:[{dimensionValues:[{value:'Organic Search'}],metricValues:[40,23,35,2].map(n=>({value:String(n)}))}]});
    }
    throw Error('Unexpected provider');
  }catch(error){failed=error;return Response.json({error:'provider-debug'},{status:400});}
}
(async()=>{
  const worker=await build({stdin:{resolveDir:__dirname,contents:[
    "import {search} from './search.mjs';",
    "export default {async fetch(r,e){const {op,data,read}=await r.json();",
    "try{return Response.json(await search(e,op,data,read))}catch(error){",
    "return Response.json({error:error.message},{status:error.gscSafe?400:500})}}}"
  ].join('\n')},format:'esm',bundle:true,write:false,plugins:[require('../gsc/test-config.cjs')],loader:{'.html':'text','.css':'text','.js':'text'}});
  const mf=new Miniflare({host:'127.0.0.1',port:0,script:worker.outputFiles[0].text,modules:true,compatibilityDate:'2026-01-10',
    d1Databases:['DB'],outboundService:provider,bindings:{ARCHIVE_MASTER_V1:archive.toString('base64'),GSC_MASTER_V1:google.toString('base64')}});
  try{
    const db=await mf.getD1Database('DB');
    for(const file of ['../core/cloud-schema.sql','../gsc/schema.sql']){
      const sql=fs.readFileSync(path.join(__dirname,file),'utf8');
      await db.exec(sql.trim().replace(/\s+/g,' ').replace(/; /g,';\n'));
    }
    const run=(sql,...args)=>db.prepare(sql).bind(...args).run();
    for(const id of Object.keys(scopes)){
      const payload={client_id:id,client_secret,refresh_token,developer_token,customer_id:'1234567890',properties:{orbit:'123456'}};
      const sealed=encrypt(google,'ExportCRM.'+id.toUpperCase()+'.v1',JSON.stringify(payload));
      if(id==='gsc')await run('INSERT INTO gsc_access VALUES(1,?)',sealed);
      else await run('INSERT INTO google_reporting VALUES(?,?)',id,sealed);
    }
    await run("INSERT INTO desk_vault VALUES('speed',?)",encrypt(archive,'desk/v1/speed',speedKey));
    const read=site=>request('seo',{site},200,true);
    async function request(op,data,status=200,read=false){
      const res=await mf.dispatchFetch('https://fixture.invalid/',{method:'POST',body:JSON.stringify({op,data,read})});
      if(failed)throw failed;
      const text=await res.text();privateOutput(text);
      assert.equal(res.status,status,op+' '+data.tool+' '+text.slice(0,100));return JSON.parse(text);
    }
    const query=(data,status)=>request('seo',{site:'orbit',...data},status);
    let history=0;
    for(const site of sites){
      for(const tool of tools.slice(0,site==='beacon'?3:7)){
        await run('INSERT INTO desk_reports(site,tool,payload) VALUES(?,?,?)',site,tool,JSON.stringify({site,tool,title:'History',
          columns:['示例'],rows:[[site+' '+tool]],note:'模拟归档',created:'2027-01-01 12:30:00'}));
      }
      const {reports}=await read(site);
      for(const [tool,report] of Object.entries(reports)){assert.deepEqual(report.rows,[[site+' '+tool]]);history++;}
    }
    assert.equal(history,17);assert.equal(calls.length,0);
    for(const tool of ['queries','pages']){
      const result=await query({tool,days:7});assert.equal(result.rows[0][1],2);
    }
    for(const tool of ['metrics','ideas']){
      const result=await query({tool,keyword:'M12\nM16',market:'us'});assert.equal(result.rows[0][1],55);
    }
    assert.equal((await read('meadow')).status.ga4.ready,false);
    await request('ga-property',{site:'meadow',property:'123456'},400);
    fault='none';await request('ga-property',{site:'meadow',property:'224466'},400);
    assert.equal((await read('meadow')).status.ga4.ready,false);
    fault='';await request('ga-property',{site:'meadow',property:'224466'});
    const linked=await read('meadow');assert.ok(linked.status.ga4.ready);assert.equal(linked.reports.ga4,undefined);
    assert.equal((await query({site:'meadow',tool:'ga4',days:28})).rows[0][0],'Organic Search');
    await request('ga-property',{site:'beacon',property:'224466'},400);
    const start=calls.length;
    await request('serp-key',{key:serpKey},400);assert.equal(calls.length,start);
    await request('serp-key',{key:serpKey,confirmed:true});
    const serp={tool:'serp',keyword:'M12',market:'us',device:'mobile'},n=calls.length;
    for(const confirmed of [false,'true',1,undefined])await query({...serp,confirmed},400);
    assert.equal(calls.length,n);
    fault='empty';await query({...serp,confirmed:true},400);
    assert.ok(!calls.some(url=>url.endsWith('/search.json')));
    fault='';const result=await query({...serp,confirmed:true});
    assert.equal(result.rows[0][3],'https://source.invalid/product');
    fault='echo';await query({...serp,confirmed:true},400);
    assert.deepEqual((await read('orbit')).reports.serp,result);
    const speed={tool:'speed',device:'mobile',path:'/blog/example'},before=calls.length;
    for(const p of ['https://other.invalid/','//other.invalid/','/\\other.invalid','/blog?test=1','/blog#fragment'])
      await query({...speed,path:p},400);
    assert.equal(calls.length,before);
    fault='cross';await query(speed,400);fault='echo';await query(speed,400);
    fault='';assert.equal((await query(speed)).rows[0][1],88);
    privateOutput(JSON.stringify((await db.prepare('SELECT payload,error FROM desk_reports').all()).results));
    assert.equal((await read('beacon')).reports.pages.rows[0][0],'beacon pages');
    const set=(provider,extra={},status=200)=>query({action:'connect',confirmed:true,provider,client_id:provider,
      refresh_token,client_secret,...extra},status);
    const off=provider=>query({action:'disconnect',confirmed:true,provider});
    for(const provider of ['gsc','ga4','ads','speed','serp'])await off(provider);
    assert.ok(Object.values((await read('orbit')).status).every(x=>!x.ready&&!x.connected));
    const callsBefore=calls.length;
    await set('gsc',{confirmed:false},400);assert.equal(callsBefore,calls.length);
    fault='partial';await set('gsc',{},400);assert.ok(!(await read('orbit')).status.queries.ready);
    fault='';await set('gsc');
    const first=await db.prepare('SELECT sealed FROM gsc_access').first('sealed');
    privateOutput(first);assert.ok(first);
    fault='partial';await set('gsc',{},400);assert.equal(await db.prepare('SELECT sealed FROM gsc_access').first('sealed'),first);
    fault='';await set('gsc');
    assert.notEqual(await db.prepare('SELECT sealed FROM gsc_access').first('sealed'),first);
    assert.equal((await query({tool:'pages'})).rows[0][1],2);
    await set('ads',{customer_id:'1234567890'});
    assert.equal((await query({tool:'metrics',keyword:'M12\nM16',market:'us'})).rows[0][1],55);
    await set('ga4',{site:'meadow',property:'224466'});
    assert.equal((await read('meadow')).status.ga4.ready,true);
    assert.equal((await read('orbit')).status.ga4.ready,false);
    await query({action:'unlink',provider:'ga4',site:'meadow',confirmed:true});
    assert.equal((await read('meadow')).status.ga4.ready,false);
    await set('speed',{key:speedKey});
    assert.equal((await read('orbit')).status.speed.ready,true);
    for(const q of ['SELECT * FROM google_reporting','SELECT * FROM desk_vault','SELECT * FROM gsc_access'])
      privateOutput(JSON.stringify((await db.prepare(q).all()).results));
    console.log('PASS encrypted Google/Ads/GA4/PageSpeed setup, partial access, replacement, removal, properties and redaction');
    console.log('PASS 17 historical reports, GSC, GKP, GA4 binding, explicit SerpApi approval, PageSpeed scope, redaction');
  }finally{await mf.dispose();}
})().catch(e=>{console.error(e.stack.slice(0,720));process.exitCode=1;});
