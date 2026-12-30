import {DatabaseSync} from 'node:sqlite';
import {readFileSync} from 'node:fs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {contentAPI} from './content.mjs';
import {publicFetch} from './public.mjs';

import {sites,validateBrands} from './common.mjs';
const site='meadow',host='https://'+sites[site].host,kind='product';
globalThis.fetch=async()=>new Response(null,{status:404});
function store(){
 const sqlite=new DatabaseSync(':memory:');
 sqlite.exec(readFileSync(new URL('./schema.sql',import.meta.url),'utf8'));
 const env={ENABLED:site,CMS:{prepare(q){
   const st=sqlite.prepare(q);
   return {bind(...values){
     return {first:async()=>st.get(...values),all:async()=>({results:st.all(...values)}),run:async()=>({meta:st.run(...values)})};
   }};
 }}};
 const request=(op,input)=>contentAPI(new Request('https://desk.example.org/api/content/'+op,{method:'POST'}),env,input);
 const draft=(slug,title='Published name',item={})=>request('save',{site,kind,id:item.id||'',revision:item.revision||0,slug,title,description:'Sample description',body:'## Section\n\nExample',...item.fields}).then(r=>r.item);
 const intent=(r,action,redirect='')=>({site,id:r.id,revision:r.revision,action,redirect});
 const preview=(...args)=>request('preview',intent(...args));
 const confirm=(item,action,redirect,token)=>request('confirm',{...intent(item,action,redirect),confirmed:true,token}).then(r=>r.item);
 const act=async (item,action,redirect='')=>confirm(item,action,redirect,(await preview(item,action,redirect)).token);
 const hit=path=>publicFetch(new Request(host+path),env);
 return {sqlite,draft,act,preview,confirm,hit,env};
}
test('restore and hide identify the published version, never a later private edit',async()=>{
 const {draft,act,preview,hit}=store();
 const published=await act(await draft('alpha'),'publish');
 const edited=await draft('alpha','Draft confidential',published);
 const hide=await preview(edited,'hide');
 assert(!hide.html.includes('Draft confidential'));
 assert.equal(hide.previewTitle,'Published name');
 const hidden=await act(edited,'hide');
 const restore=await preview(hidden,'restore');
 assert.equal(restore.previewTitle,'Published name');
 assert(restore.expires>Date.now());
 const shown=await act(hidden,'restore');
 assert(shown.dirty);
 assert(!(await (await hit(shown.path)).text()).includes('Draft confidential'));
});
test('cannot hide an active redirect destination, including another confirmation racing after preview',async()=>{
 const {draft,act,preview,confirm,hit}=store();
 const a=await act(await draft('one'),'publish'),b=await act(await draft('two'),'publish');
 const token=(await preview(b,'hide')).token;
 const old=await act(a,'hide',b.path);
 await assert.rejects(confirm(b,'hide','',token),/跳转/);
 await assert.rejects(preview(b,'hide'),/跳转/);
 assert.equal((await hit(a.path)).headers.get('location'),host+b.path);
 assert.equal((await hit(b.path)).status,200);
 await act(old,'restore');
 assert.equal((await act(b,'hide')).state,'hidden');
});
test('two simultaneous redirect changes cannot create a cycle',async()=>{
 const {draft,act,preview,confirm}=store();
 const a=await act(await draft('one'),'publish'),b=await act(await draft('two'),'publish');
 const ta=await preview(a,'hide',b.path),tb=await preview(b,'hide',a.path);
 const results=await Promise.allSettled([confirm(a,'hide',b.path,ta.token),confirm(b,'hide',a.path,tb.token)]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
});
test('the site map date changes on republish but is not touched by draft edits',async()=>{
 const {sqlite,draft,act,hit}=store();
 const row=await act(await draft('first'),'publish');
 sqlite.prepare("UPDATE content SET published=?,live=json_set(live,'$.updated',?) WHERE id=?").run('2020-08-01T00:00:00Z','2020-08-01T00:00:00Z',row.id);
 const next=await draft('first','Next',row);
 const oldFetch=globalThis.fetch;
 try{
   globalThis.fetch=async()=>new Response('<urlset></urlset>');
   assert.match(await (await hit(sites[site].sitemap)).text(),/2020-08-01/);
   await act(next,'publish');
   assert(!(await (await hit(sites[site].sitemap)).text()).includes('2020-08-01'));
 }finally{globalThis.fetch=oldFetch}
});
test('expired confirmations and stale revision tokens never publish',async()=>{
 const {sqlite,draft,preview,confirm,act}=store();
 const r=await draft('private');
 const {token}=await preview(r,'publish');
 sqlite.prepare("UPDATE content SET expires=0 WHERE id=?").run(r.id);
 await assert.rejects(confirm(r,'publish','',token));
 const newer=await draft('private','New title',r);
 await assert.rejects(confirm(r,'publish','',token));
 assert.equal((await act(newer,'publish')).state,'published');
});
test('reject invalid product parameters instead of silently dropping rows', async()=>{
 const {draft}=store();
 await assert.rejects(draft('parameters','Example',{fields:{specs:'Gauge: 2 mm\nMissing value:'}}));
});

test('validate independent sites, safe public names, hosts, prefixes and email ownership',()=>{
 const model=Object.fromEntries(['orbit','meadow','beacon'].map(id=>[id,{name:id,host:id+'.example.test',
   article:'/public/library/',product:id==='beacon'?'':'/public/shop/',sitemap:'/maps/urls-2.xml',emailDomains:['mail.'+id+'.example.test']}]));
 assert.equal(validateBrands(model),model);
 for(const patch of [{name:''},{name:'MEADOW'},{name:'Ｏｒｂｉｔ '},{name:'A&B'},{name:'<title>'},{name:'"Store"'},
   {host:'HTTP://EXAMPLE.TEST'},{host:'127.0.0.1'},{host:'invalid'},{host:'example.test/other'},{host:model.beacon.host},
   {article:'/pages'},{article:'/../'},{article:'//evil/'},{product:'/public/library/a/'},{product:''},
   {sitemap:'https://other.test/map.xml'},{sitemap:'/public/shop/map.xml'},
   {emailDomains:'example.test'},{emailDomains:['User@Example.test']},{emailDomains:['*.example.test']},
   {emailDomains:['meadow.example.test']},{emailDomains:['mail.meadow.example.test']},{emailDomains:['example.test']}]){
   assert.throws(()=>validateBrands({...model,orbit:{...model.orbit,...patch}}),/orbit|meadow|beacon/);
 }
 assert.throws(()=>validateBrands({...model,extra:model.orbit}));
 assert.throws(()=>validateBrands({...model,beacon:{...model.beacon,product:'/items/'}}));
});
