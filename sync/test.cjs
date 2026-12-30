// Synthetic sites, in-memory D1, mocked queue and clock. No outgoing requests.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const {build}=require('esbuild'),{Miniflare}=require('miniflare');
const core=file=>fs.readFileSync(path.resolve(__dirname,'../core',file),'utf8');
const desk='https://desk.invalid',api='/api/site-sync';
const pages=new Map(),requests=[],unexpected=[];
function origin(req){
  const url=req.url;
  requests.push(url);
  if(req.method!=='GET'||!pages.has(url)||req.headers.has('cookie')||req.headers.has('authorization')){
    unexpected.push(url);
    return new Response('Unregistered mock request',{status:502});
  }
  const body=pages.get(url);
  if(typeof body==='number')return new Response('Simulated failure',{status:body});
  return new Response(body,{headers:{'Content-Type':url.endsWith('.xml')?'application/xml':'text/html'}});
}
function article(url,v){
  return '<title>Search '+v+'</title><meta name="description" content="Description '+v+'"><link rel="canonical" href="'+url+'">'+
    '<main data-td-article><h1>Article '+v+'</h1><h2>Dimensions '+v+'</h2><p>'+
    'Synthetic dimensions and technical specifications. '.repeat(6)+'</p><script>ignored()</script></main>';
}
function product(url,v){
  return '<title>Product page</title><meta name="description" content="A product"><link rel="canonical" href="'+url+'">'+
    '<script type="application/ld+json">{"@type":"Product","name":"Part one","sku":"N1"}</script>'+
    '<main><h1>Part one</h1><p>Example description for part one, with custom mounting and material options.</p>'+
    '<table><tr><th>Current</th><td>'+v+'A</td></tr></table><img src="/images/photo.webp" alt="Test"></main>';
}
const sitemap=urls=>'<urlset>'+urls.map(u=>'<url><loc>'+u+'</loc></url>').join('')+'</urlset>';
(async()=>{
  const {sites,key}=await import('../core/common.mjs');
  // Use synthetic linked hosts while leaving the shipped .invalid placeholders offline.
  const config=Object.fromEntries(Object.entries(sites).map(([site,cfg])=>{
    cfg.host='catalog.'+site+'.example.test';
    return [site,{host:cfg.host,emailDomains:[cfg.host],name:cfg.name,article:cfg.prefixes.article,product:cfg.prefixes.product||'',sitemap:cfg.sitemap}];
  }));
  const fixture={name:'site-fixtures',setup(api){
    api.onLoad({filter:/brands\.json$/},()=>({contents:JSON.stringify(config),loader:'json'}));
  }};
  const worker=core('private.mjs');
  const {outputFiles}=await build({stdin:{resolveDir:__dirname,contents:[
    "import {syncAPI,dailyCheck,processCheck} from './watch.mjs';",
    "import {contentAPI} from '../core/content.mjs';",
    "import {publicFetch} from '../core/public.mjs';",
    worker.slice(worker.indexOf('async function bounded('),worker.indexOf('const redirect=')),
    "let now=Date.parse('2031-04-21T02:00:00Z');Date.now=()=>now;",
    "const jobs=[];",
    "export default {async fetch(req,env){",
    " const u=new URL(req.url);",
    " if(u.origin!=='https://desk.invalid')return publicFetch(req,env);",
    " const e={...env,MAIL_ANALYSIS:{async send(job){",
    "   if(job.task!=='site-check'||!job.token||!job.site||Object.keys(job).length!==3)throw Error('unexpected queue payload');jobs.push(job)",
    " }}};",
    " if(u.pathname==='/lose'){jobs.length=0;return Response.json(true)}",
    " if(u.pathname==='/tick'){now+=Number(u.searchParams.get('add'));await dailyCheck(e,now);return Response.json(jobs.length)}",
    " if(u.pathname==='/job'){const job=jobs.shift();if(job){",
    "   try{await processCheck(job,e,1)}catch(err){if(!err.publicStatus)throw err;await processCheck(job,e,2)}",
    " }return Response.json(jobs.length)}",
    " if(u.pathname==='/action')return Response.json(await contentAPI(new Request(u.origin+'/api/content/'+u.search.slice(1),{method:'POST'}),e,await req.json()));",
    " return syncAPI(req,u,e,{'Cache-Control':'private, no-store'},bounded);",
    "}};"
  ].join('\n')},bundle:true,plugins:[fixture],write:false,format:'esm',loader:{'.js':'text','.html':'text','.css':'text'}});
  const mf=new Miniflare({host:'127.0.0.1',port:0,script:outputFiles[0].text,modules:true,compatibilityDate:'2026-01-10',
    d1Databases:['CMS'],bindings:{ENABLED:'orbit,meadow,beacon'},cf:false,d1Persist:false,outboundService:origin});
  try{
    const db=await mf.getD1Database('CMS');
    await db.exec(core('schema.sql').trim().replace(/\s+/g,' ').replace(/; /g,';\n'));
    async function call(route,body,ok=true,origin=desk){
      const r=await mf.dispatchFetch(desk+route,body?{method:'POST',body:JSON.stringify(body),
        headers:{'Content-Type':'application/json','X-ExportCRM':'1',Origin:origin}}:{});
      const data=await r.json();
      if(ok===false)assert.ok(r.status>=400&&r.status<500,'expected refusal '+route+' '+JSON.stringify(data).slice(0,160));
      else assert.ok(r.ok,route+' '+r.status+' '+JSON.stringify(data).slice(0,260));
      return data;
    }
    async function tick(add=0){
      let left=await call('/tick?add='+add);
      for(let i=0;left;i++){
        assert.ok(i<80,'site-check queue failed to drain');
        left=await call('/job');
      }
    }
    const row=item=>db.prepare('SELECT * FROM content WHERE site=? AND route=?').bind(item.site,key(item.path)).first();
    const read=(site,kind)=>call(api+'?'+new URLSearchParams({site,kind}));
    const inspect=item=>call(api,{...item,op:'review'});
    const commit=(item,review)=>({...item,op:'import',revision:review.revision,fingerprint:review.fingerprint,confirmed:true});
    const bySite={},items=[];
    for(const [site,cfg] of Object.entries(sites)){
      const host='https://'+cfg.host,map=host+cfg.sitemap;
      const entries=[];
      for(const kind of Object.keys(cfg.prefixes)){
        const path=cfg.prefixes[kind]+(kind==='product'?'example-1/':'example'+(site==='meadow'?'/':''));
        const item={site,kind,path};
        items.push(item);entries.push(host+path);
        pages.set(host+path,kind==='article'?article(host+path,2):product(host+path,2));
      }
      pages.set(map,sitemap([...entries,...entries,host+'/contact','https://outside.invalid/posts/example']));
      pages.set(host+'/404','<title>404 | '+site+'</title><h1>Site not found '+site+'</h1><script>reopen()</script>');
      bySite[site]={host,map,entries};
    }
    const tc='orbit',ta='meadow',solo='beacon';
    const a=items.find(i=>i.site===tc&&i.kind==='article'),p=items.find(i=>i.site===tc&&i.kind==='product');
    const absolute=i=>bySite[i.site].host+i.path;
    const snapshot=()=>db.prepare('SELECT * FROM content ORDER BY site,path').all().then(r=>r.results);
    const seed={site:tc,kind:'product',path:sites[tc].prefixes.product+'existing/'};
    const tcSite=bySite[tc],known=sites[tc].prefixes.product+'known-category/';
    const cta=d=>db.prepare(d).bind(tc,seed.path,key(seed.path));
    tcSite.entries.push(absolute(seed),tcSite.host+known);
    pages.set(tcSite.map,sitemap([...tcSite.entries,tcSite.entries[0],'https://outside.invalid/products/example-1/']));
    pages.set(absolute(seed),product(absolute(seed),2));
    await cta("INSERT INTO content(site,id,kind,path,route,source,state,title) VALUES(?,'existing','product',?,?,'original','published','Existing heading')").run();
    for(const path of [known,seed.path])await db.prepare('INSERT INTO known_links VALUES(?,?,?)').bind(tc,key(path),path).run();
    const published=sites[tc].prefixes.article+'already-published';
    await db.prepare("INSERT INTO content(site,id,kind,path,route,source,state,title) VALUES(?,'published','article',?,?,'desk','published','Own article')").bind(tc,published,published).run();
    tcSite.entries.push(tcSite.host+published);
    pages.set(tcSite.map,sitemap(tcSite.entries));
    const start=await snapshot();
    await tick();
    assert.deepEqual(await snapshot(),start);
    const first=await call(api);
    for(const i of items){
      const summary=first.sites.find(s=>s.site===i.site&&s.kind===i.kind);
      assert.equal(summary?.pending,1,JSON.stringify(summary));
      const group=await read(i.site,i.kind);
      assert.deepEqual(group.items.map(r=>[r.path,r.status]),[[i.path,'new']]);
    }
    assert.ok(!first.sites.some(r=>r.site===solo&&r.kind==='product'));
    assert.deepEqual(unexpected,[]);
    const checked=requests.length;
    await tick(60000);
    assert.equal(requests.length,checked,'the same day must not re-run');
    await call(api,{op:'scan',site:tc,kind:'product'},false);
    await tick((17*60+58)*60000);
    assert.equal(requests.length,checked,'03:59 Beijing is still the previous scan day');
    const articleReview=await inspect(a);
    const post=commit(a,articleReview);
    for(const bad of [{...post,confirmed:false},{...post,site:ta},{...post,kind:'product'},
      {...post,fingerprint:'0'.repeat(64)},{...post,path:'https://outside.invalid/posts/example'}])await call(api,bad,false);
    await call(api,post,false,'https://other.invalid');
    await call(api+'?site=beacon&kind=product',null,false);
    pages.set(absolute(a),article(absolute(a),3));
    await call(api,post,false);
    pages.set(absolute(a),article(absolute(a),2));
    assert.deepEqual(await snapshot(),start);
    console.log('PASS three-site discovery, no automatic write to content, once per day, origin/scope and stale preview checks');
    for(const i of items){
      const review=await inspect(i);
      assert.equal(review.status,'new');
      assert.equal(review.revision,0);
      await call(api,commit(i,review));
      const r=await row(i);
      assert.equal(r.state,'published');
      assert.equal(r.source,'original');
      assert.equal(r.draft,'{}');
      assert.equal(r.live,'{}');
      const hit=await mf.dispatchFetch(absolute(i));
      assert.equal(await hit.text(),pages.get(absolute(i)));
      if(i.kind==='product'){
        const stored=await call(api+'?'+new URLSearchParams({site:i.site,kind:i.kind,id:r.id}));
        assert.match(JSON.stringify(stored),/2A/);
      }
    }
    assert.ok((await call(api)).sites.every(g=>!g.pending));
    const day=86400000;
    await tick(60000);
    assert.ok(requests.length>checked,'04:00 Beijing must start another scan');
    assert.ok((await call(api)).sites.every(g=>!g.pending&&!g.failed&&!g.missing),'unchanged source should stay quiet');
    const before=await snapshot();
    pages.set(absolute(a),article(absolute(a),3));
    pages.set(absolute(p),product(absolute(p),3));
    pages.set(absolute(seed),product(absolute(seed),4));
    await tick(day);
    assert.deepEqual(await snapshot(),before);
    assert.equal((await read(tc,'product')).summary.pending,2);
    assert.equal((await read(ta,'product')).summary.pending,0);
    // Rechecking identical pages must not erase an unapproved alert or its field differences.
    const proposals=(await read(tc,'product')).items;
    await tick(day);
    assert.deepEqual((await read(tc,'product')).items.map(r=>r.fields),proposals.map(r=>r.fields));
    assert.equal((await read(tc,'product')).summary.pending,2);
    assert.deepEqual(await snapshot(),before);
    for(const i of [a,p,seed]){
      const review=await inspect(i);
      assert.equal(review.status,'changed');
      assert.match(JSON.stringify(review.before),i===a?/Article 2/:/2A/);
      assert.match(JSON.stringify(review.after),i===a?/Article 3/:i===p?/3A/:/4A/);
      if(i===a){
        await db.prepare("UPDATE content SET dirty=1,draft=? WHERE site=? AND path=?").bind('{"title":"private draft"}',tc,i.path).run();
        await call(api,commit(i,review),false);
        assert.equal((await row(i)).draft,'{"title":"private draft"}');
      }else{
        const update=commit(i,review);
        await call(api,update);
        await call(api,update,false);
        const updated=await row(i);
        assert.equal(updated.live,'{}');
        assert.equal(updated.draft,'{}');
      }
    }
    console.log('PASS explicit import, product baseline, specification changes, no published override or draft overwrite');
    const other=items.find(i=>i.site===ta&&i.kind==='product'),guide=items.find(i=>i.site===solo);
    pages.set(absolute(other),404);
    pages.set(absolute(guide),503);
    const stable=await snapshot();
    await tick(day);
    assert.deepEqual(await snapshot(),stable);
    assert.equal((await read(tc,'article')).summary.blocked,1);
    assert.equal((await read(ta,'product')).summary.missing,1);
    assert.equal((await read(solo,'article')).summary.failed,1);
    pages.set(absolute(other),product(absolute(other),2));
    pages.set(absolute(guide),article(absolute(guide),2));
    pages.set(bySite[ta].map,sitemap(bySite[ta].entries.filter(u=>u!==absolute(other))));
    await tick(day);
    assert.deepEqual(await snapshot(),stable);
    assert.equal((await read(ta,'product')).summary.missing,1);
    assert.equal((await read(solo,'article')).summary.failed,0);
    pages.set(bySite[ta].map,sitemap(bySite[ta].entries));
    console.log('PASS drafts, 404, transient failures and absent sitemap entries never overwrite original content');
    const outline=await read(ta,'product');
    pages.set(bySite[ta].map,503);
    await tick(day);
    const failed=await read(ta,'product');
    assert.ok(failed.summary.issue);
    assert.deepEqual(failed.items,outline.items,'a sitemap failure must not wipe the previous result');
    pages.set(bySite[ta].map,sitemap(bySite[ta].entries));
    await tick(15*60000);
    const scan={op:'scan',site:ta,kind:'article'};
    await call(api,scan);
    await call(api,scan,false);
    await call('/lose');
    await tick(4*60000);
    const refreshed=await read(ta,'product');
    assert.equal(refreshed.summary.running,false);
    assert.equal(refreshed.summary.issue,'');
    assert.deepEqual(refreshed.items,[]);
    assert.deepEqual(await snapshot(),stable);
    console.log('PASS failed sitemap preserves results, manual cooldown and lost queue message recovery');
    for(const i of items){
      const {site}=i,{revision,id}=await row(i),target=absolute(i),cfg=bySite[site];
      pages.set(cfg.map,sitemap(cfg.entries));
      const command={site,id,revision,action:'hide',redirect:''};
      const list=cfg.host+sites[site].prefixes[i.kind];
      pages.set(list,'<html><body><main><article><a href="'+i.path+'">Retired</a><p>Hidden detail</p></article><article>Keep this card</article></main></body></html>');
      const {token}=await call('/action?preview',command);
      await call('/action?confirm',{...command,token,confirmed:true});
      const r=await mf.dispatchFetch(target);
      assert.equal(r.status,404);
      assert.equal(r.headers.get('location'),null);
      assert.equal(r.headers.get('x-robots-tag'),'noindex');
      const text=await r.text();
      assert.ok(text.includes('Site not found '+site));
      assert.ok(!text.includes('reopen()'));
      const listing=await (await mf.dispatchFetch(list)).text();
      assert.ok(listing.includes('Keep this card')&&!listing.includes('Hidden detail')&&!listing.includes('Retired'));
      assert.equal((await mf.dispatchFetch(target,{method:'HEAD'})).status,404);
      assert.ok(!(await (await mf.dispatchFetch(cfg.map)).text()).includes('<loc>'+target+'</loc>'));
    }
    assert.deepEqual(unexpected,[]);
    console.log('PASS GET/HEAD branded 404 and sitemap exclusion for all five supported site/kind combinations');
  }finally{await mf.dispose()}
})().catch(error=>{console.error(error);process.exitCode=1});
