/** English public pages. No database, external requests, or executable content from the editor. */
import {sites,detailPath} from '../core/common.mjs';
import {articleOptions} from './article.mjs';
export function validateArticle(draft,site){
  articleOptions(draft,site);
}
const text=value=>typeof value==='string'?value.trim():'';
const entities={'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'};
const esc=value=>String(value??'').replace(/[&<>"']/g,ch=>entities[ch]);
const json=value=>JSON.stringify(value).replace(/[<>&\u2028\u2029]/g,ch=>'\\u'+ch.charCodeAt(0).toString(16).padStart(4,'0'));
const dateFormat=new Intl.DateTimeFormat('en-US',{year:'numeric',month:'short',day:'numeric',timeZone:'UTC'});
function iso(value){
  if(typeof value!=='string'||!/^\d{4}-\d\d-\d\d(?:T\d\d:\d\d(?::\d\d(?:\.\d{1,9})?)?(?:Z|[+-]\d\d:\d\d)?)?$/.test(value))return;
  const day=value.slice(0,10),calendar=new Date(day);
  if(!Number.isFinite(+calendar)||calendar.toISOString().slice(0,10)!==day||value.slice(11,13)==='24')return;
  const d=new Date(value.length>10&&!/(Z|[+-]\d\d:\d\d)$/.test(value)?value+'Z':value);
  if(Number.isFinite(+d))return d.toISOString();
}
const prefix='data:image/webp;base64,',alphabet='ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
// Read the RIFF structure directly from base64. No second full-size decoded copy is needed.
export function validCoverData(uri){
  if(typeof uri!=='string'||!uri.startsWith(prefix)||uri.length>320000)return false;
  const data=uri.slice(prefix.length);
  if(data.length%4||!/^[a-zA-Z0-9+/]+={0,2}$/.test(data))return false;
  const pad=data.endsWith('==')?2:data.endsWith('=')?1:0;
  if(pad&&alphabet.indexOf(data.at(-1-pad))&((1<<(2*pad))-1))return false;
  const size=data.length/4*3-pad;
  const byte=i=>{
    const k=Math.floor(i*4/3);
    return ((alphabet.indexOf(data[k])<<6|alphabet.indexOf(data[k+1]))>>(4-i%3*2))&255;
  };
  const word=i=>byte(i)+256*byte(i+1);
  const length=i=>word(i)+65536*word(i+2);
  const tag=i=>String.fromCharCode(byte(i),byte(i+1),byte(i+2),byte(i+3));
  if(size<26||tag(0)!=='RIFF'||length(4)+8!==size||tag(8)!=='WEBP')return false;
  let image=false;
  for(let pos=12,count=0;pos<size;){
    if(pos+8>size||++count>256)return false;
    const type=tag(pos),n=length(pos+4),start=pos+8;
    if(start+n+(n%2)>size)return false;
    if(type==='VP8X'){
      if(pos!==12||n!==10||(byte(start)&2))return false;
    }else if(type==='VP8 '||type==='VP8L'){
      if(image)return false;
      if(type==='VP8 '){
        if(n<=10||(byte(start)&1)||word(start+3)!==0x019d||byte(start+5)!==0x2a||
          !(word(start+6)&0x3fff)||!(word(start+8)&0x3fff))return false;
      }else if(n<=5||byte(start)!==0x2f||(byte(start+4)&0xe0))return false;
      image=true;
    }else if(pos===12||type==='ANIM'||type==='ANMF')return false;
    pos=start+n+(n%2);
  }
  return image;
}
function cover(input,origin,preview){
  const raw=text(input);
  if(preview&&validCoverData(raw))return raw;
  if(!raw||raw.length>4096||/[\s\x00-\x1f\x7f\\<>"']/.test(raw)||! /^(?:https:\/\/[^/]|\/(?!\/))/i.test(raw))return;
  try{
    const u=new URL(raw,origin);
    if(u.protocol==='https:'&&!u.username&&!u.password)return u.href;
  }catch{}
}
function pageInfo(item,preview=false){
  const {site,kind}=item;
  if(!Object.hasOwn(sites,site)||!Object.hasOwn(sites[site].prefixes,kind))throw TypeError('Invalid publication type');
  const config=sites[site],product=kind==='product',origin='https://'+config.host;
  const path=text(item.path),root=config.prefixes[kind];
  const valid=detailPath(site,kind,path);
  if(!valid&&!preview)throw TypeError('Invalid publication path');
  const published=iso(item.published),updated=iso(item.updated);
  return {brand:config.name,prefixes:config.prefixes,site,product,origin,url:origin+(valid?path:root),list:origin+root,label:product?'Products':'Articles',
    title:text(item.title),description:text(item.description),image:cover(item.image,origin,preview),alt:text(item.image_alt),
    sku:product?text(item.sku):'',published,updated:published&&updated<published?undefined:updated};
}
function parseBody(body){
  const headings=[],blocks=[];
  let lines=[],list=false;
  function flush(){
    if(!lines.length)return;
    blocks.push(list?'<ul>'+lines.map(l=>'<li>'+esc(l)+'</li>').join('')+'</ul>':'<p>'+esc(lines.join(' '))+'</p>');
    lines=[];
  }
  for(const line of text(body).split(/\r\n?|\n/).map(s=>s.trim())){
    if(!line){flush();continue;}
    if(/^##\s/.test(line)){
      flush();
      const title=esc(line.slice(2).trim()),id='section-'+(headings.length+1);
      headings.push('<a href="#'+id+'">'+title+'</a>');
      blocks.push('<h2 id="'+id+'">'+title+'</h2>');
    }else{
      const bullet=/^-\s/.test(line);
      if(bullet!==list)flush();
      list=bullet;
      lines.push(bullet?line.slice(1).trim():line);
    }
  }
  flush();
  return {html:blocks.join(''),headings};
}
function parseSpecs(value){
  return text(value).split(/\r\n?|\n/).flatMap(line=>{
    const n=line.search(/[:：]/);
    const key=line.slice(0,n).trim(),val=line.slice(n+1).trim();
    return n>0&&key&&val?[{name:key,value:val}]:[];
  });
}
function structured(p,properties){
  const entity={'@type':p.product?'Product':'Article','@id':p.url+'#main',url:p.url,name:p.title,description:p.description,
    image:p.image?.startsWith('https:')?p.image:undefined,mainEntityOfPage:p.url};
  if(p.product){
    entity.brand={'@type':'Brand',name:p.brand};
    if(p.sku)entity.sku=p.sku;
    if(properties.length)entity.additionalProperty=properties.map(pair=>({'@type':'PropertyValue',...pair}));
  }else Object.assign(entity,{headline:p.title,inLanguage:'en',datePublished:p.published,dateModified:p.updated,
    publisher:{'@type':'Organization',name:p.brand,url:p.origin+'/'}});
  const crumbs={'@type':'BreadcrumbList',itemListElement:[['Home',p.origin+'/'],[p.label,p.list],[p.title,p.url]]
    .map(([name,item],i)=>({'@type':'ListItem',position:i+1,name,item}))};
  return json({'@context':'https://schema.org','@graph':[entity,crumbs]});
}
function header(p){
  const nav=Object.entries(p.prefixes).map(([kind,path])=>'<a href="'+esc(p.origin+path)+'"'+
    (p.origin+path===p.list?' aria-current="true"':'')+'>'+(kind==='article'?'Articles':'Products')+'</a>').join('');
  return '<header class="bar"><a href="'+esc(p.origin)+'/">'+esc(p.brand)+'</a><nav aria-label="Main">'+nav+'</nav></header>'+
    '<nav class="trail" aria-label="Breadcrumb"><a href="'+esc(p.origin)+'/">Home</a> / <a href="'+esc(p.list)+'">'+p.label+'</a></nav>';
}
function photo(p){
  return p.image?'<figure class="cover"><img src="'+esc(p.image)+'" alt="'+esc(p.alt||p.title)+'" decoding="async" fetchpriority="high"></figure>':'';
}
function dateLine(p){
  const stamp=p.updated||p.published;
  return stamp?'<span>'+(p.updated&&p.updated!==p.published?'Updated ':'Published ')+'<time datetime="'+stamp+'">'+dateFormat.format(new Date(stamp))+'</time></span>':'';
}
function productPage(p,body,specs){
  const specTable=specs.length?'<section class="specs"><h2>Specifications</h2><table><tbody>'+specs.map(({name,value})=>'<tr><th scope="row">'+esc(name)+'</th><td>'+esc(value)+'</td></tr>').join('')+'</tbody></table></section>':'';
  return '<div class="wrap"><section class="product'+(p.image?' split':'')+'">'+photo(p)+'<div class="intro">'+
    '<div class="eyebrow">'+(p.sku?'Model '+esc(p.sku):esc(p.brand)+' products')+'</div>'+
    '<h1>'+esc(p.title)+'</h1><p class="lead">'+esc(p.description)+'</p></div></section>'+
    '<div class="details'+(specs.length&&body.html?' columns':'')+'">'+specTable+
    (body.html?'<div class="copy">'+body.html+'</div>':'')+'</div></div>';
}
function articlePage(p,body,wordCount){
  const hasToc=body.headings.length>1;
  const meta='<div class="meta">'+dateLine(p)+(wordCount?'<span>'+Math.ceil(wordCount/220)+' min read</span>':'')+'</div>';
  const aside=hasToc?'<aside><nav aria-label="On this page"><strong>On this page</strong>'+body.headings.join('')+'</nav></aside>':'';
  return '<article><header><h1>'+esc(p.title)+'</h1><p class="lead">'+esc(p.description)+'</p>'+meta+'</header>'+
    '<div class="prose'+(hasToc?' indexed':'')+'">'+aside+'<div class="column">'+photo(p)+
    '<div class="copy" data-td-article>'+body.html+'</div></div></div></article>';
}
const styles=`
*{box-sizing:border-box}
body{margin:0 auto;padding:0 clamp(18px,4vw,54px);max-width:1180px;color:#203145;background:#fff;font:16px/1.65 system-ui,sans-serif;overflow-wrap:anywhere}
a{color:#10635d;text-underline-offset:4px}
a:hover{text-decoration-thickness:2px}
a:focus-visible,summary:focus-visible{outline:3px solid currentColor;outline-offset:4px}
.skip{position:absolute;left:16px;top:-100px;padding:8px;background:#fff}
.skip:focus{top:10px}
.preview{padding:8px;text-align:center;background:#fff0c8;color:#543400}
.bar,.bar nav,.meta,.back{display:flex;align-items:center;gap:8px 22px;flex-wrap:wrap}
.bar,.back{justify-content:space-between;border-bottom:1px solid #dce3e8;padding:20px 0}
.bar>a{font-size:20px;font-weight:750;color:inherit;text-decoration:none}
.bar [aria-current]{font-weight:650}
.trail,.meta,.eyebrow{font-size:14px;color:#546579}
.trail{margin:18px 0 36px}.meta{margin-top:18px}
h1,h2,p,figure,ul{margin:0}
h1,h2{line-height:1.22;letter-spacing:-.02em;text-wrap:balance}
h1{font-size:clamp(28px,4vw,46px);max-width:24em;margin:6px 0 16px}
h2{font-size:clamp(22px,2.4vw,28px)}
.lead{font-size:18px;color:#415466;max-width:75ch}
.prose,.details{padding:32px 0 46px}
.indexed,.split,.columns{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:clamp(28px,5vw,60px)}
.split{align-items:center}
.indexed{grid-template-columns:minmax(180px,24%) minmax(0,1fr)}
.column,.copy{min-width:0;max-width:780px}
aside nav{display:grid;gap:10px;border-top:2px solid #10635d;padding-top:12px;position:sticky;top:18px;max-height:65vh;overflow:auto}
img{max-width:100%;height:auto}
.cover img{display:block;width:100%;max-height:540px;object-fit:contain}
.column>.cover{margin-bottom:20px}
.copy{line-height:1.75;font-size:17px}
.copy>*+*{margin-top:16px}.copy>*+h2{margin-top:32px}
.copy ul{padding-left:1.4em}.copy li+li{margin-top:6px}
[data-td-article]{contain:paint;isolation:isolate}
summary{cursor:pointer}
pre,blockquote{margin-inline:0;padding:14px 16px;background:#f5f7f8;white-space:pre-wrap;overflow:auto}
figcaption{font-size:14px;margin-top:7px;color:#526070}
table{width:100%;border-collapse:collapse;table-layout:fixed;font-size:15px;margin-top:16px}
th,td{text-align:left;vertical-align:top;padding:10px 14px;border:1px solid #dce3e8}
th{background:#f5f7f8;font-weight:600}
[data-td-article] table{display:block;max-width:100%;overflow-x:auto;table-layout:auto}
[data-td-article] :is(th,td){min-width:95px}
.back{border-top:1px solid #dce3e8;border-bottom:none;padding-bottom:48px}
@media(max-width:760px){.indexed,.split,.columns{grid-template-columns:minmax(0,1fr)}aside nav{position:static;max-height:28vh}.copy{font-size:16px}.trail{margin-bottom:24px}}
`;

export function renderPage(item,{preview=false}={}){
  const p=pageInfo(item,preview),specs=p.product?parseSpecs(item.specs):[];
  const options=p.product?{}:articleOptions(item,p.site);
  const body=options.fragment||parseBody(item.body),og=options.og||p.image;
  const canonical=options.canonical||p.url;
  const suffix=p.title.split(/\s*[|–—]\s*|\s+-\s+/).at(-1);
  const title=esc(options.title||(suffix.toLowerCase()===p.brand.toLowerCase()?p.title:p.title+' | '+p.brand)),description=esc(p.description),url=esc(canonical);
  const hasImage=og?.startsWith('https:');
  return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">'+
    (preview?'<meta name="robots" content="noindex,nofollow">':options.robots==='noindex'?'<meta name="robots" content="noindex">':'')+
    '<title>'+title+'</title><meta name="description" content="'+description+'"><link rel="canonical" href="'+url+'">'+
    '<meta property="og:type" content="'+(p.product?'product':'article')+'"><meta property="og:site_name" content="'+esc(p.brand)+'">'+
    '<meta property="og:title" content="'+title+'"><meta property="og:description" content="'+description+'"><meta property="og:url" content="'+url+'">'+
    '<meta name="twitter:card" content="'+(hasImage?'summary_large_image':'summary')+'">'+
    (hasImage?'<meta property="og:image" content="'+esc(og)+'"><meta property="og:image:alt" content="'+esc(options.og?p.title:p.alt||p.title)+'">':'')+
    '<script type="application/ld+json">'+structured({...p,url:canonical},specs)+'</script>'+
    (options.schema?'<script type="application/ld+json">'+json(options.schema)+'</script>':'')+
    '<style>'+styles+(options.css||'')+'</style></head>'+
    '<body><a href="#content" class="skip">Skip to content</a>'+
    (preview?'<div class="preview">Draft preview</div>':'')+header(p)+'<main id="content">'+
    (p.product?productPage(p,body,specs):articlePage(p,body,text(body.words||item.body).match(/[a-z0-9]+/gi)?.length||0))+
    '<footer class="back"><a href="'+esc(p.list)+'">← Back to '+p.label.toLowerCase()+'</a><a href="'+esc(p.origin)+'/">'+esc(p.brand)+' →</a></footer>'+
    '</main></body></html>';
}

const cardCSS=`
.td-published{box-sizing:border-box;width:100%;max-width:1180px;margin:32px auto;padding-inline:clamp(16px,4vw,48px)}
.td-published .td-items{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,265px),1fr));gap:18px}
.td-published .td-entry{display:flex;flex-direction:column;overflow:hidden;overflow-wrap:anywhere;border:1px solid #dce3e8;border-radius:8px;color:#203145;background:white;text-decoration:none}
.td-published .td-entry:hover,.td-published .td-entry:focus-visible{border-color:currentColor}
.td-published .td-entry img{display:block;width:100%;height:auto;aspect-ratio:16/9;object-fit:cover}
.td-published .td-product img{object-fit:contain}
.td-published .td-info{display:grid;gap:10px;padding:18px}
.td-published .td-info :is(h3,p){margin:0;line-height:1.5}
.td-published .td-link{color:#10635d;font-weight:600;text-decoration:underline}
`;

export function renderCards(items){
  if(!Array.isArray(items))return '';
  const pages=items.flatMap(item=>{
    if(!item||!text(item.title)||[item.state,item.status].some(s=>s!==undefined&&s!=='published'))return [];
    try{return [pageInfo(item)];}catch{return [];}
  });
  if(!pages.length)return '';
  const heading=pages.every(p=>p.product)?'Latest products':pages.every(p=>!p.product)?'Latest articles':'Latest updates';
  const cards=pages.map(p=>{
    const meta=p.sku||dateLine(p);
    return '<a class="td-entry'+(p.product?' td-product':'')+'" href="'+esc(p.url)+'">'+
      (p.image?'<img src="'+esc(p.image)+'" alt="'+esc(p.alt||p.title)+'" loading="lazy" decoding="async">':'')+
      '<div class="td-info">'+(meta?'<small>'+(p.sku?esc(p.sku):meta)+'</small>':'')+
      '<h3>'+esc(p.title)+'</h3><p>'+esc(p.description)+'</p><span class="td-link">'+(p.product?'View product':'Read article')+' →</span></div></a>';
  }).join('');
  return '<style>'+cardCSS+'</style><section class="td-published" aria-label="'+heading+'"><h2>'+heading+'</h2><div class="td-items">'+cards+'</div></section>';
}
