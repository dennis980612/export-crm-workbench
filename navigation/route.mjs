import css from './all.css';
import js from './all.js';
import mark from './mark.svg';
import ico from './favicon.ico';
import syncJs from '../sync/ui.js';
import syncCss from '../sync/ui.css';

const assets=new Map([
  ['/sync-assets/ui.js',[syncJs,'text/javascript']],['/sync-assets/ui.css',[syncCss,'text/css']],
  ['/nav-assets/all.css',[css,'text/css']],
  ['/nav-assets/all.js',[js,'text/javascript']],
  ['/nav-assets/mark.svg',[mark,'image/svg+xml']],['/favicon.ico',[ico,'image/x-icon']]
]);
const destinations=new Set(['/settings','/','/seo','/gsc-alerts','/crm','/operations','/mail','/pipeline','/followups','/outreach','/campaigns','/prospects',
  '/assistant','/cloud-mail','/mail-setup','/guide','/content','/content/','/models','/storage','/backups','/backups/']);
const revision='?v=__TD_BUILD_ID__';
const assetPath=/^\/(?:(?:static|content|backups|(?:settings|nav|sync|gsc|business|development|storage|model|assistant|cloud-mail|crm|register|operations)-assets)\/[\w-]+\.(?:js|css)|nav-assets\/mark\.svg)$/;
function stamp(el){
  const key=el.tagName==='script'?'src':'href',path=el.getAttribute(key);
  if(assetPath.test(path))el.setAttribute(key,path+revision);
}
export function menuAsset(req,url,safe){
  const item=assets.get(url.pathname);
  if(!item)return;
  if(!['GET','HEAD'].includes(req.method))return new Response(null,{status:405,headers:safe});
  return new Response(req.method==='HEAD'?null:item[0],{headers:{...safe,'Content-Type':item[1]+(item[1].startsWith('text/')?'; charset=utf-8':'')}});
}
export function menuPage(req,url,response,quotaStop=false,appearance){
  if(url.search===revision&&assetPath.test(url.pathname)&&response.status===200&&
     /^(?:text\/(?:css|javascript)|application\/javascript|image\/svg\+xml)\b/.test(response.headers.get('content-type'))){
    const cached=new Response(response.body,response);
    cached.headers.set('Cache-Control','private, max-age=3600, immutable');
    return cached;
  }
  if(req.method!=='GET'||!destinations.has(url.pathname)||!response.headers.get('content-type')?.startsWith('text/html'))return response;
  const html='<link rel="icon" type="image/svg+xml" href="/nav-assets/mark.svg"><link rel="stylesheet" href="/nav-assets/all.css"><script defer blocking="render" src="/nav-assets/all.js"></script>';
  const sync=['/content','/content/'].includes(url.pathname)?'<link rel="stylesheet" href="/sync-assets/ui.css"><script defer src="/sync-assets/ui.js"></script>':'';
  const page=url.pathname.replace(/^\/|\/$/g,'')||'home';
  const chrome=(html+sync).replace(/\.(svg|css|js)"/g,'.$1'+revision+'"');
  const output=new HTMLRewriter().on('title',{element(el){el.after(chrome,{html:true});}})
    .on('script[src]',{element:stamp}).on('link[rel="stylesheet"]',{element:stamp});
  output.on('body',{element(el){
    el.setAttribute('data-td-page',page);
    if(appearance)el.setAttribute('data-workspace',encodeURIComponent(JSON.stringify(appearance)));
    const limit=quotaStop?'<a id="tdLimitAlert" role="alert" href="/models">AI 已暂停 · 今日额度保护已触发，查看模型管理</a>':'';
    el.prepend('<div id="tdStartup" role="status"><strong>外贸跟单台</strong>正在加载工作台… <a href="">重新加载</a></div>'+limit,{html:true});
  }});
  const sites=url.searchParams.getAll('site');
  if(sites.length===1&&['orbit','meadow','beacon'].includes(sites[0])){
    output.on('select#site option[value="'+sites[0]+'"]',{element(el){el.setAttribute('selected','');}});
  }
  // The editor script can arrive later than the navigation script.
  if(page==='content'&&(url.searchParams.get('kind')==='article'||sites[0]==='beacon')){
    output.on('#tabs button[data-kind]',{element(el){
      const article=el.getAttribute('data-kind')==='article';
      el.setAttribute('aria-pressed',String(article));
      if(!article&&sites[0]==='beacon')el.setAttribute('hidden','');
    }}).on('#library #new',{element(el){el.setInnerContent('＋ 新建文章');}});
  }
  return output.transform(response);
}
