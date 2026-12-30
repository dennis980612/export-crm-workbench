import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {contentAPI} from './content.mjs';
import {publicFetch} from './public.mjs';
import {key,sites} from './common.mjs';
import {pack} from './source-updates.mjs';
const sql=new DatabaseSync(':memory:');
const load=f=>readFileSync(new URL(f,import.meta.url),'utf8');
sql.exec(load('schema.sql'));
const env={ENABLED:Object.keys(sites).join(','),CMS:{prepare(q){const stmt=sql.prepare(q);return{bind(...p){return{first:async()=>stmt.get(...p),all:async()=>({results:stmt.all(...p)}),run:async()=>({meta:stmt.run(...p)})}}}}}};
const get=(site,id)=>contentAPI(new Request('https://desk.example.org/api/content/item?site='+site+'&id='+id),env);
const post=(route,data)=>contentAPI(new Request('https://desk.example.org/api/content/'+route,{method:'POST'}),env,data);
async function change(item,action){
 const data={site:item.site,id:item.id,revision:item.revision,action,redirect:''};
 const preview=await post('preview',data);
 assert(preview.token&&preview.html.includes('noindex'));
 const request={...data,token:preview.token,confirmed:true};
 const r=await post('confirm',request);
 await assert.rejects(post('confirm',request));
 return r.item;
}
const maps=new Map();
for(const [site,cfg] of Object.entries(sites)){
 const base='https://'+cfg.host,locs=[];
 for(const [i,slug] of ['sample','notes/second/'].entries()){
   const path=cfg.prefixes.article+slug,id='example-'+i,canonical=base+path;
   const body='<h2>Example</h2><p>'+'Sample copy for a fictional website. '.repeat(20)+'</p>';
   const data={title:'Example '+i,description:'A sample page.',body,format:'html',canonical};
   sql.prepare("INSERT INTO content(site,id,kind,path,route,title,description,source,state) VALUES(?,?,'article',?,?,?,?,'original','published')")
    .run(site,id,path,key(path),data.title,data.description);
   sql.prepare('INSERT INTO article_sources(site,id,original) VALUES(?,?,?)').run(site,id,await pack(data));
   locs.push('<url><loc>'+canonical+'</loc></url>');
 }
 maps.set(base+cfg.sitemap,'<urlset>'+locs.join('')+'</urlset>');
}
globalThis.fetch=async req=>new Response(maps.get(req.url)||'Original HTML');
const items=sql.prepare("SELECT * FROM content WHERE kind='article'").all();
const verified=new Set();
for(const {site,id,path} of items){
 const url='https://'+sites[site].host+path;
 const page=()=>publicFetch(new Request(url),env);
 const map=async()=> (await publicFetch(new Request('https://'+sites[site].host+sites[site].sitemap),env)).text();
 const {item}=await get(site,id);
 assert(item.body.length>=650&&item.canonical===url);
 const edit={...item,title:'An updated heading',body:item.body+'<p>Local-only check</p>',seo_title:'Independent title',robots:'noindex',css:'p { color: #142536; }',jsonld:'{"@type":"Article","name":"JSON-LD unit test"}'};
 const draft=(await post('save',edit)).item;
 assert(!draft.overridden&&draft.dirty);
 assert.equal(await (await page()).text(),'Original HTML');
 const published=await change(draft,'publish');
 assert(published.overridden&&!published.dirty);
 const live=await page(),html=await live.text();
 assert.equal(live.headers.get('X-Robots-Tag'),'noindex');
 assert(html.includes('Local-only check')&&html.includes('JSON-LD unit test')&&html.includes('<title>Independent title</title>'));
 assert(!(await map()).includes('<loc>'+url+'</loc>'));
 const set=site+':'+path;
 if(!verified.has(set)){
    const hidden=await change(published,'hide');
    assert.equal((await page()).status,404);
    const shown=await change(hidden,'restore');
    assert((await (await page()).text()).includes('Local-only check'));
    const revert=await change(shown,'revert');
    assert(!revert.overridden&&revert.dirty);
    assert.equal(await (await page()).text(),'Original HTML');
    assert((await map()).includes('<loc>'+url+'</loc>'));
    assert.equal((await get(site,id)).item.body,edit.body);
    verified.add(set);
 }
}
assert.equal(items.length,2*Object.keys(sites).length);console.log('PASS',items.length,'approved only in simulated SQLite,',verified.size,'hide / restore / revert route families');
