import { sites,key,escapeHTML } from './common.mjs';
import { renderPage,validCoverData,validateArticle } from '../presentation/render.mjs';
import { sourceOperation } from './source-updates.mjs';
const fields="id,site,kind,path,source,state,title,description,revision,dirty,redirect,updated,published,CASE WHEN source='original' AND live<>'{}' THEN 1 ELSE 0 END AS overridden";
const guard=(condition,error='请刷新后核对内容版本。',status=400)=>{if(!condition)throw Object.assign(new Error(error),{publicStatus:status})};
const text=(v,n,required=false)=>{
  guard(typeof v==='string'&&v.length<=n&&!v.includes('\0')&&(!required||v.trim()),'必填项为空或内容过长。');
  return v.trim();
};
export function draftOf(data){
  const product=data.kind==='product';
  const draft={title:text(data.title,170,true),description:text(data.description,400,true),body:text(data.body,70000,true),
    image:text(data.image??'',320000),image_alt:text(data.image_alt??'',250),sku:product?text(data.sku??'',110):'',specs:product?text(data.specs??'',10000):''};
  guard(!/[\r\n]/.test(draft.title),'标题应为单行。');
  for(const line of draft.specs.split(/\r\n?|\n/)){
    guard(!line.trim()||/^[^:：]+[:：]\s*\S/.test(line.trim()),'产品规格每行需要名称和数值，请用冒号分隔。');
  }
  if(draft.image){
    guard(draft.image_alt,'请输入图片说明。');
    if(draft.image.startsWith('data:image/webp;base64,')){
      guard(validCoverData(draft.image),'图片损坏或格式无效，请重新选择。');
    }else{
      let url;
      try{url=new URL(draft.image)}catch{}
      guard(/^https:\/\//i.test(draft.image)&&!/[\s\\<>"']/.test(draft.image)&&url?.protocol==='https:'&&!url.username&&!url.password&&draft.image.length<2049,'仅允许有效的 HTTPS 图片地址。');
    }
  }
  if(!product){
    Object.assign(draft,{format:data.format??'text',robots:data.robots??'index'});
    for(const k of ['seo_title','canonical','og_image','css','jsonld'])draft[k]=data[k]??'';
    try{validateArticle(draft,data.site)}catch(e){guard(false,e.message)}
  }
  return draft;
}
function originalArticle(row){return row?.source==='original'&&row.kind==='article'}
export async function originalText(db,row){
  const table=row.kind==='product'?'product_sources':'article_sources';
  const record=await db.prepare("SELECT original FROM "+table+" WHERE site=? AND id=?").bind(row.site,row.id).first();
  if(!record)return null;
  const bytes=Uint8Array.fromBase64?Uint8Array.fromBase64(record.original):Uint8Array.from(atob(record.original),c=>c.charCodeAt(0));
  return new Response(new Response(bytes).body.pipeThrough(new DecompressionStream('gzip'))).json();
}
function value(r,body=false){
  const item={};
  for(const k of fields.split(','))item[k]=r[k];
  item.dirty=!!r.dirty;
  item.overridden=!!r.overridden;
  if(body)Object.assign(item,JSON.parse(r.draft));
  return item;
}
function actionPreview(row,action,redirect){
  if(action==='publish'||action==='restore'&&(row.source==='desk'||row.overridden)){
    return renderPage(row,{preview:true});
  }
  const title=action==='hide'?'下架后停止展示':'恢复原站页面';
  const message=action==='restore'||action==='revert'?'恢复后，此网址将再次显示原站文件。草稿仍保留，不自动发布。':
     redirect?'访问原网址将跳转至 '+redirect+'（302）。':'原网址将显示本站 404 页面并返回 HTTP 404，可再次恢复。';
  return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="robots" content="noindex"><style>body{margin:6vw;font:16px/1.7 sans-serif;color:#20332c;overflow-wrap:anywhere}small{color:#536659}</style><small>'+title+'</small><h2>'+escapeHTML(row.title)+'</h2><p>'+escapeHTML(row.path)+'</p><p>'+escapeHTML(message)+'</p></html>';
}
async function checkRedirect(db,site,row,action,path){
  if(action==='hide'){
    const inbound=await db.prepare("SELECT path FROM content WHERE site=? AND state='hidden' AND redirect=? LIMIT 1").bind(site,row.path).first();
    guard(!inbound,'已有页面跳转至此，请先恢复来源页并调整跳转：'+(inbound?.path||''),409);
  }
  if(!path)return;
  guard(action==='hide'&&/^\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]*$/.test(path)&&key(path)!==row.route,'请填写同站其他页面的路径，不能跳转到自身。');
  if(path==='/'||Object.values(sites[site].prefixes).includes(path))return;
  const to=await db.prepare("SELECT path,state FROM content WHERE site=? AND route=? UNION ALL SELECT path,'published' FROM known_links WHERE site=? AND route=? LIMIT 1").bind(site,key(path),site,key(path)).first();
  guard(to?.state==='published'&&to.path===path,'请填写已上线的本站路径，含原有末尾斜杠。');
}
export async function contentAPI(request,env,body){
  const db=env.CMS, url=new URL(request.url),op=url.pathname.slice('/api/content'.length);
  const read=request.method==='GET', data=read?Object.fromEntries(url.searchParams):body;
  guard(data&&typeof data==='object'&&typeof data.site==='string'&&Object.hasOwn(sites,data.site),'请选择支持的站点。');
  const site=data.site,config=sites[site],origin='https://'+config.host;
  if(['/discover','/inspect','/import-source'].includes(op)){
    guard(request.method==='POST'&&!url.search,'请从文章管理检查官网更新。');
    return sourceOperation(db,op,data,originalText,draftOf);
  }
  if(read&&!op){
    const res=await db.prepare("SELECT "+fields+",EXISTS(SELECT 1 FROM site_checks w WHERE w.site=content.site AND w.route=content.route AND w.kind='product' AND w.status='blocked') AS protected FROM content WHERE site=? ORDER BY updated DESC,path").bind(site).all();
    return {site,origin,name:config.name,prefixes:config.prefixes,items:res.results.map(r=>({...value(r),protected:!!r.protected}))};
  }
  const id=text(data.id??'',80);
  const extra=read?',draft':op==='/preview'?(data.action==='publish'?',draft':',live'):op==='/confirm'?',approval,expires':'';
  const row=id?await db.prepare('SELECT '+fields+',route'+extra+' FROM content WHERE site=? AND id=?').bind(site,id).first():null;
  if(id)guard(row,'找不到本站记录。',404);
  if(read){
    guard(op==='/item'&&row,'找不到内容。',404);
    const item=value(row,true);
    if(originalArticle(row)){
      if(!item.body){
        const original=await originalText(db,row);
        if(original)Object.assign(item,original);
        else item.import_missing=true;
      }
      item.import_info='已提取可编辑正文。原站表单、计算器、脚本和部分交互组件未导入。覆盖发布会启用工作台模板，请对照原页面核对正文和链接。';
    }
    return {item};
  }
  guard(request.method==='POST'&&data.revision===(row?row.revision:0),'内容已变化，请刷新并重新预览。',409);
  const now=new Date().toISOString();
  if(op==='/save'){
    guard(typeof data.kind==='string'&&Object.hasOwn(config.prefixes,data.kind),'该站点不支持所选内容。');
    guard(!row||(row.source==='desk'||originalArticle(row))&&row.kind===data.kind,'原站产品不能通过草稿覆盖。');
    if(originalArticle(row)){
      guard(await db.prepare('SELECT 1 AS ok FROM article_sources WHERE site=? AND id=?').bind(site,id).first(),'原站正文还未完成导入。',409);
    }
    const slug=originalArticle(row)?'':text(data.slug,115,true);
    guard(originalArticle(row)||/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)&&!['index','page','feed','category','tag','admin','preview','search','archive','author'].includes(slug),'请使用小写英文、数字和短横线，避开系统地址。');
    const draft=draftOf(data);
    const path=originalArticle(row)?row.path:config.prefixes[data.kind]+slug;
    const doc=JSON.stringify(draft);
    let result;
    if(row){
      guard(row.path===path,'保存后不可更换网址。');
      result=await db.prepare('UPDATE content SET draft=?,title=?,description=?,dirty=1,revision=revision+1,updated=?,approval=NULL,expires=NULL WHERE site=? AND id=? AND revision=? RETURNING '+fields).bind(doc,draft.title,draft.description,now,site,id,row.revision).first();
    }else{
      result=await db.prepare("INSERT OR IGNORE INTO content(site,id,kind,path,route,source,state,title,description,draft,dirty,updated) SELECT ?,?,?,?,?,'desk','draft',?,?,?,1,? WHERE NOT EXISTS (SELECT 1 FROM known_links WHERE site=? AND route=?) AND NOT EXISTS (SELECT 1 FROM site_checks WHERE site=? AND route=?) RETURNING "+fields).bind(site,crypto.randomUUID(),data.kind,path,key(path),draft.title,draft.description,doc,now,site,key(path),site,key(path)).first();
    }
    guard(result,'网址已存在或内容已被修改，请重新核对。',409);
    return {item:{...value(result),...draft}};
  }
  guard(row&&['/preview','/confirm'].includes(op),'无效操作。');
  const action=data.action,redirect=text(data.redirect??'',500);
  if(action==='hide'&&row.kind==='product'&&row.source==='original'){
    const blocked=await db.prepare("SELECT 1 FROM site_checks WHERE site=? AND route=? AND kind='product' AND status='blocked'").bind(site,row.route).first();
    guard(!blocked,'官网更新检查已保护此地址，请核实页面类型后重新检查。',409);
  }
  guard(action==='publish'&&(row.source==='desk'||originalArticle(row))&&row.dirty||action==='hide'&&row.state==='published'||action==='restore'&&row.state==='hidden'||action==='revert'&&originalArticle(row)&&row.overridden&&row.state==='published','当前状态不支持这一操作。');
  await checkRedirect(db,site,row,action,redirect);
  const bind=token=>JSON.stringify([token,action,redirect]);
  if(op==='/preview'){
    const source=originalArticle(row)&&action!=='publish'&&(action==='revert'||!row.overridden);
    const info=source?await originalText(db,row):JSON.parse(action==='publish'?row.draft:row.live);
    const page={...row,...info};
    const token=crypto.randomUUID(),html=actionPreview(page,action,redirect),expires=Date.now()+600000;
    const result=await db.prepare('UPDATE content SET approval=?,expires=? WHERE id=? AND site=? AND revision=?').bind(bind(token),expires,id,site,row.revision).run();
    guard(result.meta.changes===1,'请刷新后重新预览。',409);
    return {url:origin+row.path,token,html,redirect,previewTitle:page.title,expires};
  }
  guard(data.confirmed===true&&typeof data.token==='string'&&data.token.length===36,'请先预览并明确确认。');
  guard(env.ENABLED?.split(',').includes(site),'本站尚未启用生产发布。',409);
  if(action==='publish'&&row.source==='desk'&&!row.published&&!config.host.endsWith('.invalid')){
    guard(row.approval===bind(data.token)&&row.expires>Date.now(),'请重新预览。',409);
    // The initial install has no private URL inventory. A missing list row alone is never proof of a free URL.
    const check=await fetch(new Request(origin+row.path,{redirect:'manual',headers:{Accept:'text/html','Cache-Control':'no-cache'},signal:AbortSignal.timeout(8000)}));
    await check.body?.cancel();
    guard(check.status===404&&!check.headers.has('cf-mitigated'),'原站已有页面或未明确返回 404。请核实原站地址，避免覆盖。',409);
  }
  const change=action==='publish'?"state='published',redirect='',dirty=0,live=json_set(draft,'$.updated',?),published=CASE WHEN published='' THEN ? ELSE published END,":
    action==='hide'?"state='hidden',redirect=?,":
    action==='revert'?"state='published',redirect='',dirty=1,live='{}',published='',":"state='published',redirect='',";
  const params=action==='publish'?[now,now]:action==='hide'?[redirect]:[];
  // Check both ends inside the update, even if a second tab confirmed a change after preview.
  const constraints=action==='hide'?
    " AND NOT EXISTS (SELECT 1 FROM content WHERE site=? AND state='hidden' AND redirect=?)"+
    " AND NOT EXISTS (SELECT 1 FROM content WHERE site=? AND route=? AND state<>'published')":'';
  const checks=action==='hide'?[site,row.path,site,redirect?key(redirect):'']:[];
  const applied=await db.prepare('UPDATE content SET '+change+'revision=revision+1,approval=NULL,expires=NULL,updated=? WHERE site=? AND id=? AND revision=? AND approval=? AND expires>?'+constraints+' RETURNING '+fields)
    .bind(...params,now,site,id,row.revision,bind(data.token),Date.now(),...checks).first();
  guard(applied,'预览过期、跳转关系或内容有变化，请刷新核对。',409);
  return {item:value(applied),message:({publish:'发布',hide:'下架',restore:'恢复',revert:'恢复原站 HTML'})[action]+'已生效，请打开正式网址核对。'};
}
