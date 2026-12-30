import {sites, key, media, escapeHTML} from './common.mjs';
import {renderPage, renderCards} from '../presentation/render.mjs';
const baseHeaders={'Cache-Control':'no-store, max-age=0','X-Content-Type-Options':'nosniff','Referrer-Policy':'strict-origin-when-cross-origin'};
function stop(status=404){
  return new Response(status===404?'Page not found':'Temporarily unavailable',{status,headers:{...baseHeaders,'X-Robots-Tag':status===404?'noindex':'none'}});
}
async function hiddenPage(req,site,kind){
 const cfg=sites[site];
 const headers={...baseHeaders,'Content-Type':'text/html; charset=utf-8','X-Robots-Tag':'noindex'};
 if(req.method==='HEAD')return new Response(null,{status:404,headers});
 try{
   // Try the origin’s static error page first. Never forward visitor credentials.
   const page=await fetch(new Request('https://'+cfg.host+'/404',{
     redirect:'manual',headers:{Accept:'text/html'},signal:AbortSignal.timeout(4500)
   }));
   if([200,404].includes(page.status)&&/^text\/html\b/i.test(page.headers.get('Content-Type'))&&!page.headers.has('cf-mitigated')){
     const html=await page.text();
     if(/<title\b[^>]*>[^<]*(?:404|page not found)/i.test(html)&&/<h1\b/i.test(html)){
       // A client-side router must not remount a hidden page.
       headers['Content-Security-Policy']="script-src 'none'; object-src 'none'; base-uri 'none'";
       const clean=new HTMLRewriter().on('script,link[rel=modulepreload]',{element(e){e.remove()}});
       return new Response(await clean.transform(new Response(html,{headers})).text(),{status:404,headers});
     }
   }
 }catch{
   // Do not let passThroughOnException expose a hidden origin page.
 }
 const list=cfg.prefixes[kind];
 return new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>404 · Page not found | ${cfg.host}</title><main style="margin:12vh auto;max-width:38rem;padding:24px;font:16px/1.6 system-ui;color:#202126">
<strong>${cfg.host} / 404</strong><h1>Page not found</h1><p>This page is no longer available.</p>
<a href="/">Home</a> &nbsp; <a href="${list}">${kind==='product'?'Browse products':'Browse articles'}</a></main></html>`,{status:404,headers});
}
function rewritten(r){
 const headers=new Headers(r.headers);
 for(const name of ['content-length','etag','last-modified','content-md5','content-encoding','expires','cf-cache-status','content-range','accept-ranges','digest'])headers.delete(name);
 headers.set('Cache-Control','no-store');
 return headers;
}
function wholePage(req){
 // An origin ETag knows nothing about newer CMS changes.
 const headers=new Headers(req.headers);
 for(const name of ['if-none-match','if-modified-since','if-range','range'])headers.delete(name);
 return fetch(new Request(req,{headers}));
}
function normalized(raw){
  try{
    const decoded=decodeURIComponent(raw);
    if(!decoded.startsWith('/')||decoded.includes('\\')||decoded.includes('?')||decoded.includes('#'))return null;
    return key(decoded.replace(/\/{2,}/g,'/'));
  }catch{return null}
}
function virtual(item){
 if(item.image?.startsWith('data:'))item.image=media(item.site,item.path);
 return item;
}
async function sitemap(req,db,site){
 const changes=(await db.prepare(`SELECT route,path,state,coalesce(json_extract(live,'$.updated'),published) AS modified,
   json_extract(live,'$.robots') robots,json_extract(live,'$.canonical') canonical FROM content
   WHERE site=? AND (state='hidden' OR (state='published' AND (source='desk' OR live<>'{}')))`).bind(site).all()).results;
 if(!changes.length)return fetch(req);
 const response=await fetch(new Request(req.url,{headers:{Accept:'application/xml'}}));
 if(response.status!==200)return response;
 const source=await response.text();
 if(!source.includes('</urlset>')||source.length>3000000)return new Response(source,{headers:rewritten(response)});
 const origin='https://'+sites[site].host;
 const excluded=c=>c.state==='hidden'||c.robots==='noindex'||(c.canonical&&c.canonical!==origin+c.path);
 const byPath=new Map(changes.map(c=>[c.route,c]));
 const seen=new Set();
 const xml=source.replace(/<url(?:\s[^>]*)?>[\s\S]*?<\/url>/g,entry=>{
   const url=entry.match(/<loc>\s*([^<]+?)\s*<\/loc>/)?.[1];
   if(!url?.startsWith(origin+'/'))return entry;
   const route=normalized(url.slice(origin.length));
   seen.add(route);
   const change=byPath.get(route);
   if(!change)return entry;
   if(excluded(change))return '';
   const stamp='<lastmod>'+change.modified.slice(0,10)+'</lastmod>';
   return entry.includes('<lastmod>')?entry.replace(/<lastmod>[^<]*<\/lastmod>/,stamp):entry.replace('</loc>','</loc>'+stamp);
 });
 const added=changes.filter(c=>!excluded(c)&&!seen.has(c.route)).map(c=>'<url><loc>'+escapeHTML(origin+c.path)+'</loc><lastmod>'+c.modified.slice(0,10)+'</lastmod></url>').join('\n');
 return new Response(req.method==='HEAD'?null:xml.replace('</urlset>',added+'\n</urlset>'),{headers:rewritten(response)});
}
function localPath(e,req){
 try{
   const target=new URL(e.getAttribute('href'),req.url);
   return target.hostname===new URL(req.url).hostname?normalized(target.pathname):null;
 }catch{return null}
}
async function hiddenCards(res,req,selector,hidden,prefix){
 // Only remove a whole card when its product/article links refer to a single hidden detail.
 const remove=new Set();
 let i=0,current;
 const scan=new HTMLRewriter().on(selector,{element(e){
   const n=i++,links=new Set();
   current=links;
   e.onEndTag(()=>{
     if(links.size===1&&hidden.has(links.values().next().value))remove.add(n);
     current=null;
   });
 }}).on('a[href]',{element(e){
    if(!current)return;
    const href=localPath(e,req);
    if(href?.startsWith(prefix))current.add(href);
 }});
 await scan.transform(res.clone()).body.pipeTo(new WritableStream());
 return remove;
}
async function listing(req,db,site,kind,path){
 const cardsHere=Object.hasOwn(sites[site].lists,path);
 const data=(await db.prepare(cardsHere?
   "SELECT site,path,route,kind,source,state,published,json_extract(live,'$.title') title,json_extract(live,'$.description') description,json_extract(live,'$.sku') sku,json_extract(live,'$.image_alt') image_alt,CASE WHEN substr(json_extract(live,'$.image'),1,5)='data:' THEN 'data:' ELSE json_extract(live,'$.image') END image FROM content WHERE site=? AND kind=? AND (state='hidden' OR (state='published' AND source='desk')) ORDER BY published DESC":
   "SELECT route,state FROM content WHERE site=? AND kind=? AND state='hidden'").bind(site,kind).all()).results;
 const visible=data.filter(i=>i.source==='desk'&&i.state==='published').map(virtual);
 const hidden=new Set(data.filter(r=>r.state==='hidden').map(r=>r.route));
 if(!hidden.size&&!visible.length)return fetch(req);
 const res=await wholePage(req);
 if(res.status!==200||!res.headers.get('content-type')?.includes('text/html'))return res;
 if(req.method==='HEAD')return new Response(null,{headers:rewritten(res)});
 const cards=renderCards(visible);
 let html=new HTMLRewriter();
 if(cards){
   let done=false;
   html.on('main',{element(e){if(!done){e.prepend(cards,{html:true});done=true}}});
   html.on('body',{element(e){e.onEndTag(t=>{if(!done)t.before(cards,{html:true})})}});
 }
 if(hidden.size){
   const selector='article,[data-td-card]';
   const remove=await hiddenCards(res,req,selector,hidden,sites[site].prefixes[kind]);
   let i=0;
   html.on(selector,{element(e){if(remove.has(i++))e.remove()}});
   html.on('a[href]',{element(e){
     if(hidden.has(localPath(e,req)))e.remove();
   }});
 }
 const result=html.transform(res);
 return new Response(result.body,{headers:rewritten(result)});
}
export async function publicFetch(req,env){
 const u=new URL(req.url);
 const site=Object.keys(sites).find(s=>sites[s].host===u.hostname);
 if(!site)return stop();
 if(!['GET','HEAD'].includes(req.method))return fetch(req);
 const cfg=sites[site],db=env.CMS;
 if(u.pathname===cfg.sitemap)return sitemap(req,db,site);
 const photo=u.pathname.endsWith('/_cover.webp');
 const path=normalized(photo?u.pathname.slice(0,-12):u.pathname);
 if(!path)return stop();
 if(Object.hasOwn(cfg.lists,path))return listing(req,db,site,cfg.lists[path],path);
 const row=await db.prepare("SELECT site,kind,path,state,redirect,source,live,published FROM content WHERE site=? AND route=?").bind(site,path).first();
 if(row?.state==='draft')return fetch(req);
 if(!row){
   if(!photo&&u.pathname.endsWith('/')){
     const kind=Object.keys(cfg.prefixes).find(k=>path.startsWith(cfg.prefixes[k]));
     if(kind)return listing(req,db,site,kind,path);
   }
   return fetch(req);
 }
 if(row.state==='hidden'){
   if(!photo&&row.redirect)return new Response(null,{status:302,headers:{...baseHeaders,'Location':'https://'+cfg.host+row.redirect}});
   return photo?stop():hiddenPage(req,site,row.kind);
 }
 if(row.source!=='desk'&&(row.kind!=='article'||row.live==='{}'))return fetch(req);
 const item={...row,...JSON.parse(row.live)};
 if(photo){
   if(!item.image?.startsWith('data:image/webp;base64,'))return stop();
   const b64=item.image.slice(23);
   const bytes=Uint8Array.fromBase64?Uint8Array.fromBase64(b64):Uint8Array.from(atob(b64),c=>c.charCodeAt(0));
   return new Response(req.method==='HEAD'?null:bytes,{headers:{...baseHeaders,'Content-Type':'image/webp'}});
 }
 if(u.pathname!==row.path||u.protocol!=='https:')return new Response(null,{status:308,headers:{...baseHeaders,Location:'https://'+cfg.host+row.path+u.search}});
 const headers={...baseHeaders,'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'none'; img-src https:; style-src 'unsafe-inline'; font-src https:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"};
 if(item.robots==='noindex')headers['X-Robots-Tag']='noindex';
 return new Response(req.method==='HEAD'?null:renderPage(virtual(item)),{headers});
}
export default {async fetch(req,env,ctx){
  ctx.passThroughOnException();
  return publicFetch(req,env);
}};
