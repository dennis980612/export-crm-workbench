import {sites,key} from './common.mjs';
import {extractArticle,changedFields,isArticlePath} from './source-article.mjs';
import {extractProduct,changedProductFields,isProductPath} from './source-product.mjs';

function requireValue(ok,message,status=400){
  if(!ok)throw Object.assign(new Error(message),{publicStatus:status});
}
export async function readPublic(site,path,xml=false){
  requireValue(!sites[site].host.endsWith('.invalid'),'请先配置本站域名与站点地图。');
  const limit=xml?3000000:524288;
  try{
    const req=new Request('https://'+sites[site].host+path,{redirect:'manual',signal:AbortSignal.timeout(12000),
      headers:{Accept:xml?'application/xml,text/xml':'text/html','Cache-Control':'no-cache'}});
    const response=await fetch(req);
    if(!xml&&[404,410].includes(response.status)&&!response.headers.has('cf-mitigated'))
      throw Object.assign(new Error('官网返回 '+response.status+'，请核实是否移除或更改了网址。'),{publicStatus:409,missing:true});
    requireValue(response.status===200&&!response.headers.has('cf-mitigated'),'官网返回 '+response.status+'，未读取或跟随跳转。',502);
    requireValue(xml||/^text\/html\b/i.test(response.headers.get('Content-Type')),'官网没有返回文章 HTML。',422);
    const reader=response.body.getReader(),decoder=new TextDecoder('utf-8',{fatal:true});
    let size=0,source='';
    while(true){
      const {done,value}=await reader.read();
      if(done)return source+decoder.decode();
      size+=value.byteLength;
      if(size>limit){await reader.cancel();throw RangeError();}
      source+=decoder.decode(value,{stream:true});
    }
  }catch(e){
    if(e.publicStatus)throw e;
    requireValue(false,xml?'站点地图暂时无法读取，请稍后再试。':'原网页暂时无法读取或超过 512 KiB，请核对官网。',502);
  }
}
export async function discover(site,matches=isArticlePath){
  const cfg=sites[site],xml=await readPublic(site,cfg.sitemap,true);
  requireValue(/<urlset\b/.test(xml)&&xml.includes('</urlset>'),'站点地图格式变化，请核对官网。',422);
  const paths=new Set();
  for(const match of xml.matchAll(/<url(?:\s[^>]*)?>\s*<loc>\s*([^<]+?)\s*<\/loc>/gi)){
    const origin='https://'+cfg.host;
    if(!match[1].startsWith(origin+'/'))continue;
    const path=match[1].slice(origin.length);
    if(matches(site,path))paths.add(path);
  }
  requireValue(paths.size>0,'站点地图没有可识别的详情链接，请核对官网。',422);
  return paths;
}
export async function hash(value){
  const bytes=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes),b=>b.toString(16).padStart(2,'0')).join('');
}
export async function pack(article){
  const stream=new Response(JSON.stringify(article)).body.pipeThrough(new CompressionStream('gzip'));
  const bytes=new Uint8Array(await new Response(stream).arrayBuffer());
  return bytes.toBase64?bytes.toBase64():btoa(Array.from(bytes,b=>String.fromCharCode(b)).join(''));
}
const conflict='官网或后台内容已变化，请重新检查并核对。';
async function storeSource(db,site,path,row,article,kind){
  const table=kind==='product'?'product_sources':'article_sources';
  const route=key(path),now=new Date().toISOString();
  const packed=await pack(article);
  // Both manual article import and the daily review panel resolve the same alert.
  const resolved=db.prepare("UPDATE site_checks SET pending=0,status='same',fields='[]',reason='',digest='',revision=-1 "+
    "WHERE site=? AND kind=? AND route=? AND path=? AND EXISTS(SELECT 1 FROM content WHERE site=? AND route=? AND revision=? AND updated=?)")
    .bind(site,kind,route,path,site,route,(row?.revision||0)+1,now);
  if(!row){
    const id='src-'+(await hash(site+':'+route)).slice(0,24);
    try{
      await db.batch([
        db.prepare("INSERT INTO known_links(site,route,path) VALUES(?,?,?)").bind(site,route,path),
        db.prepare("INSERT INTO content(site,id,kind,path,route,source,state,title,description,updated) VALUES(?,?,?,?,?,'original','published',?,?,?)")
          .bind(site,id,kind,path,route,article.title,article.description,now),
        db.prepare("INSERT INTO "+table+"(site,id,original,imported) VALUES(?,?,?,datetime('now'))").bind(site,id,packed),
        resolved
      ]);
    }catch(e){
      if(/UNIQUE constraint/i.test(e.message))requireValue(false,conflict,409);
      throw e;
    }
    return;
  }
  // Both statements require the same unedited revision in one D1 transaction.
  const editable="site=? AND id=? AND revision=? AND source='original' AND kind=? AND state='published' AND dirty=0 AND draft='{}' AND live='{}' AND (approval IS NULL OR expires<=?)";
  const args=[site,row.id,row.revision,kind,Date.now()];
  const results=await db.batch([
    db.prepare("INSERT INTO "+table+"(site,id,original,imported) SELECT site,id,?,datetime('now') FROM content WHERE "+editable+
      " ON CONFLICT(site,id) DO UPDATE SET original=excluded.original,imported=datetime('now')").bind(packed,...args),
    db.prepare("UPDATE content SET title=?,description=?,updated=?,revision=revision+1,approval=NULL,expires=NULL WHERE "+editable)
      .bind(article.title,article.description,now,...args),
    resolved
  ]);
  requireValue(results[1].meta.changes===1,conflict,409);
}
export async function sourceOperation(db,op,data,originalText,draftOf,kind='article'){
  const {site,path}=data;
  const product=kind==='product',matches=product?isProductPath:isArticlePath;
  if(op==='/discover'){
    const paths=await discover(site);
    const {results}=await db.prepare("SELECT path FROM content WHERE site=? AND source='desk' AND kind='article'").bind(site).all();
    let skipped=0;
    for(const r of results)if(paths.delete(r.path))skipped++;
    return {site,paths:[...paths],skipped};
  }
  requireValue(typeof path==='string'&&path.length<=600&&matches(site,path),'只支持本站对应栏目的详情地址。');
  const commit=op==='/import-source';
  if(commit)requireValue(data.confirmed===true&&Number.isSafeInteger(data.revision)&&/^[0-9a-f]{64}$/.test(data.fingerprint),'请先核对官网内容并确认导入。');
  const route=key(path);
  const row=await db.prepare("SELECT id,site,path,title,source,kind,state,revision,dirty,draft<>'{}' AS edited,live<>'{}' AS overridden,expires FROM content WHERE site=? AND route=?")
    .bind(site,route).first();
  const blocked=reason=>{
    requireValue(!commit,reason,409);
    return {site,path,status:'blocked',title:row?.title||path,fields:[],reason};
  };
  if(row){
    if(row.path!==path||row.kind!==kind||row.source!=='original')return blocked('同地址已由其他内容使用，或路径格式不同。');
    if(row.state!=='published')return blocked('已下架或未发布，未覆盖。');
    if(row.dirty||row.edited||row.overridden||row.expires>Date.now())return blocked('已有草稿、工作台发布版或待确认操作，未覆盖。');
  }else if(await db.prepare('SELECT 1 FROM known_links WHERE site=? AND route=?').bind(site,route).first()){
    return blocked('该链接已登记为保留页面，不能当作新文章导入。');
  }
  const revision=row?.revision||0;
  if(commit){
    requireValue(revision===data.revision,conflict,409);
    requireValue((await discover(site,matches)).has(path),'站点地图已不包含该详情地址，请重新检查。',409);
  }
  const [html,before]=await Promise.all([readPublic(site,path),row?originalText(db,row):null]);
  let after;
  try{after=await (product?extractProduct:extractArticle)(site,path,html);}
  catch(e){requireValue(false,e.message||'无法提取官网正文，请核对原页。',422);}
  const fields=before?(product?changedProductFields:changedFields)(before,after):product?['标题','正文','规格参数','产品图片','SEO']:['标题','正文','SEO'];
  const status=!row?'new':fields.length?'changed':'same';
  const result={site,path,title:after.title,status,fields};
  if(!commit&&!data.preview)return result;
  requireValue(status!=='same',conflict,409);
  if(!product)draftOf({...after,site,kind:'article'});
  const fingerprint=await hash(JSON.stringify([site,kind,path,revision,before,after]));
  if(!commit)return {...result,revision,fingerprint,before,after};
  requireValue(data.fingerprint===fingerprint,conflict,409);
  await storeSource(db,site,path,row,after,kind);
  return {ok:true,site,path,title:after.title};
}
