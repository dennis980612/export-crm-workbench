// Run with node test-source-updates.cjs. All public requests resolve to the in-memory fixtures below.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path');
const esbuild=require('esbuild');
const {Miniflare}=require('miniflare');

const desk='https://desk.invalid';
const pages=new Map(),unexpected=[];
function article(url,version){
  return '<title>Search title '+version+'</title><meta name="description" content="Description '+version+'">'+
    '<link rel="canonical" href="'+url+'"><main data-td-article><h1>Article '+version+'</h1>'+
    '<h2>Dimensions '+version+'</h2><p>'+('Synthetic specifications for a sample assembly. '.repeat(6))+'</p>'+
    '<script>throw Error("not part of article")</script></main>';
}
function sitemap(...urls){
  return '<urlset>'+urls.map(url=>'<url><loc>'+url+'</loc></url>').join('')+'</urlset>';
}
function origin(req){
  if(req.method!=='GET'||!pages.has(req.url)){
    unexpected.push(req.method+' '+req.url);
    return new Response('Unknown fixture',{status:404});
  }
  if(typeof pages.get(req.url)==='number')return new Response(null,{status:pages.get(req.url)});
  return new Response(pages.get(req.url),{headers:{'content-type':req.url.endsWith('.xml')?'application/xml':'text/html'}});
}

(async()=>{
  const {sites,key}=await import('./common.mjs');
  // Use synthetic linked hosts while leaving the shipped .invalid placeholders offline.
  const config=Object.fromEntries(Object.entries(sites).map(([site,cfg])=>{
    cfg.host='catalog.'+site+'.example.test';
    cfg.prefixes.article='/library/'+site+'/';
    cfg.sitemap='/maps/web-content.xml';
    return [site,{host:cfg.host,emailDomains:[cfg.host],name:cfg.name,article:cfg.prefixes.article,product:cfg.prefixes.product||'',sitemap:cfg.sitemap}];
  }));
  const fixture={name:'site-fixtures',setup(api){
    api.onLoad({filter:/brands\.json$/},()=>({contents:JSON.stringify(config),loader:'json'}));
  }};
  const build=await esbuild.build({stdin:{resolveDir:__dirname,contents:[
    "import {editor} from './admin.mjs';",
    "import {publicFetch} from './public.mjs';",
    "export default {fetch(r,e){const u=new URL(r.url);return u.hostname==='desk.invalid'?",
    "editor(r,u,e,{},req=>req.arrayBuffer()):publicFetch(r,e)}}"
  ].join('\n')},format:'esm',bundle:true,plugins:[fixture],write:false,loader:{'.html':'text','.css':'text','.js':'text'}});
  const mf=new Miniflare({host:'127.0.0.1',port:0,script:build.outputFiles[0].text,modules:true,
    compatibilityDate:'2026-01-10',d1Databases:['CMS'],bindings:{ENABLED:'orbit'},outboundService:origin});
  try{
    const db=await mf.getD1Database('CMS');
    await db.exec(fs.readFileSync(path.join(__dirname,'schema.sql'),'utf8').trim().replace(/\s+/g,' ').replace(/; /g,';\n'));
    async function api(op,body,expected=200){
      const response=await mf.dispatchFetch(desk+'/api/content'+op,body?{
        method:'POST',headers:{'Content-Type':'application/json',Origin:desk,'X-ExportCRM':'1'},body:JSON.stringify(body)
      }:{});
      const result=await response.json();
      if(expected===null)return response.status;
      assert.equal(response.status,expected,op+' '+JSON.stringify(body)+' '+result.error);
      return result;
    }
    async function publicPage(url){
      const response=await mf.dispatchFetch(url);
      assert.equal(response.status,200);
      assert.equal(await response.text(),pages.get(url));
    }
    const snapshot=async()=>Promise.all(['content','known_links','article_sources'].map(async table=>
      (await db.prepare('SELECT * FROM '+table+' ORDER BY rowid').all()).results));
    const commit=({site,path,revision,fingerprint})=>({site,path,revision,fingerprint,confirmed:true});
    for(const [site,cfg] of Object.entries(sites)){
      const base='https://'+cfg.host,map=base+cfg.sitemap;
      const p=cfg.prefixes.article+'fixture'+(site==='orbit'?'':'/'),url=base+p;
      const item={site,path:p},inspect=()=>api('/inspect',{...item,preview:true});
      const row=()=>db.prepare('SELECT * FROM content WHERE site=? AND route=?').bind(site,key(p)).first();
      pages.set(map,sitemap(url,url,base+'/products/example',base+'/news',base+'/posts/../other','https://outside.invalid'+p));
      pages.set(url,article(url,'one'));
      const empty=await snapshot();
      assert.deepEqual(await api('/discover',{site}),{site,paths:[p],skipped:0});
      for(const invalid of ['https://outside.invalid'+p,'//outside.invalid'+p,p+'?test',p+'#test','/products/example','/posts/../other'])
        await api('/inspect',{site,path:invalid},400);
      const brief=await api('/inspect',item);
      assert.equal(brief.status,'new');assert.equal(brief.after,undefined);
      const fresh=await inspect();
      assert.equal(fresh.revision,0);assert.equal(fresh.before,null);
      assert.match(fresh.fingerprint,/^[a-f0-9]{64}$/);
      assert.doesNotMatch(fresh.after.body,/script|not part of article/);
      await api('/import-source',{...commit(fresh),confirmed:false},400);
      await api('/import-source',{...commit(fresh),fingerprint:''},400);
      await api('/import-source',{...commit(fresh),fingerprint:'0'.repeat(64)},409);
      pages.set(url,article(url,'different'));
      await api('/import-source',commit(fresh),409);
      pages.set(url,article(url,'one'));
      pages.set(map,sitemap(base+cfg.prefixes.article+'other'));
      await api('/import-source',commit(fresh),409);
      assert.deepEqual(await snapshot(),empty);
      pages.set(map,sitemap(url));
      await publicPage(url);
      async function race(preview){
        await db.prepare("INSERT OR REPLACE INTO site_checks(site,route,path,kind,pending,status) VALUES(?,?,?,'article',1,?)")
          .bind(site,key(p),p,preview.status).run();
        const statuses=await Promise.all([1,2].map(()=>api('/import-source',commit(preview),null)));
        assert.deepEqual(statuses.sort(),[200,409]);
        const check=await db.prepare('SELECT pending,status FROM site_checks WHERE site=? AND route=?').bind(site,key(p)).first();
        assert.deepEqual(check,{pending:0,status:'same'});
      }
      await race(fresh);
      const initial=await row();
      assert.equal(initial.revision,1);assert.equal(initial.source,'original');
      assert.equal(initial.draft,'{}');assert.equal(initial.live,'{}');assert.equal(initial.dirty,0);
      assert.equal(initial.state,'published');assert.equal(initial.published,'');
      const read=async()=>(await api('/item?site='+site+'&id='+initial.id)).item;
      assert.equal((await read()).body,fresh.after.body);
      await publicPage(url);await publicPage(map);
      const unchanged=await snapshot();
      assert.equal((await api('/inspect',item)).status,'same');
      await api('/inspect',{...item,preview:true},409);
      await api('/import-source',{...commit(fresh),revision:1},409);
      assert.deepEqual(await snapshot(),unchanged);
      pages.set(url,article(url,'two'));
      const changed=await inspect();
      assert.equal(changed.status,'changed');assert.equal(changed.revision,1);
      assert.equal(changed.before.body,fresh.after.body);assert.ok(changed.fields.includes('正文'));
      assert.deepEqual(await snapshot(),unchanged);
      await publicPage(url);
      await race(changed);
      await api('/import-source',commit(changed),409);
      const updated=await row();
      assert.equal(updated.revision,2);assert.equal(updated.title,changed.after.title);
      for(const field of ['id','site','source','state','draft','live','dirty','published','redirect'])assert.equal(updated[field],initial[field]);
      assert.equal((await read()).body,changed.after.body);
      await publicPage(url);await publicPage(map);
      assert.equal((await api('/inspect',item)).status,'same');
      console.log('PASS',site,'discovery, review, stale imports, concurrent insert/update and public passthrough');
    }
    const site='orbit',p=sites.orbit.prefixes.article+'fixture',item={site,path:p};
    pages.set('https://'+sites.orbit.host+p,article('https://'+sites.orbit.host+p,'three'));
    const pending=await api('/inspect',{...item,preview:true});
    for(const change of ["dirty=1","draft='{\"title\":\"mine\"}'","live='{\"title\":\"online\"}'","state='hidden'",
      "approval='awaiting',expires=9999999999999","source='desk'"]){
      await db.prepare('UPDATE content SET '+change+' WHERE site=? AND path=?').bind(site,p).run();
      const protectedState=await snapshot();
      assert.equal((await api('/inspect',item)).status,'blocked',change);
      await api('/import-source',commit(pending),409);
      assert.deepEqual(await snapshot(),protectedState);
      if(change==="source='desk'")assert.deepEqual(await api('/discover',{site}),{site,paths:[],skipped:1});
      await db.prepare("UPDATE content SET dirty=0,draft='{}',live='{}',state='published',approval=NULL,expires=NULL,source='original' WHERE site=? AND path=?").bind(site,p).run();
    }
    const base='https://'+sites.orbit.host;
    const slug='new-page',target=sites.orbit.prefixes.article+slug;
    const create={site,slug,revision:0,kind:'article',title:'New story',description:'Sample page',body:'Example'};
    await db.prepare("INSERT INTO site_checks(site,route,path,kind,status) VALUES(?,?,?,'article','new')").bind(site,target,target).run();
    await api('/save',create,409);
    await db.prepare("DELETE FROM site_checks WHERE site=? AND route=?").bind(site,target).run();
    const {item:draft}=await api('/save',create);
    const action={site,id:draft.id,revision:draft.revision,action:'publish',redirect:''};
    const preview=await api('/preview',action);
    assert.equal(preview.url,base+target);
    const publish={...action,token:preview.token,confirmed:true};
    for(const status of [200,301,403,503]){
      pages.set(preview.url,status);
      await api('/confirm',publish,409);
      assert.equal((await api('/item?site=orbit&id='+draft.id)).item.state,'draft');
    }
    pages.set(preview.url,404);
    await api('/confirm',publish);
    assert.match(await (await mf.dispatchFetch(preview.url)).text(),/New story/);
    pages.set(base+sites.orbit.prefixes.article,'<html><body><main>Original listing</main></body></html>');
    const index=await (await mf.dispatchFetch(base+sites.orbit.prefixes.article)).text();
    assert.ok(index.includes('New story')&&index.includes('Original listing')&&index.includes(preview.url));
    assert.ok((await (await mf.dispatchFetch(base+sites.orbit.sitemap)).text()).includes(preview.url));
    assert.deepEqual(unexpected,[]);
    console.log('PASS custom nested prefixes, protected existing URLs, first publication, listing and sitemap');
    console.log('PASS draft, live override, hidden, approval and desk protection; zero external requests');
  }finally{await mf.dispose();}
})().catch(error=>{console.error(error);process.exitCode=1;});
