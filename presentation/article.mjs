import {sites} from '../core/common.mjs';
import {parseFragment} from './parse5.mjs';

const tags=new Set('p br hr h2 h3 h4 h5 h6 div section span strong b em i u s del mark sub sup small code pre kbd blockquote ul ol li dl dt dd a img figure figcaption table caption colgroup col thead tbody tfoot tr th td details summary'.split(' '));
const tokens=/^[a-zA-Z_][a-zA-Z0-9_-]{0,99}$/;
const voids=new Set(['br','hr','img','col']);
const entity={'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'};
const esc=s=>s.replace(/[&<>"']/g,c=>entity[c]);
function check(ok,message){if(!ok)throw Error(message);}
const fields={body:70000,seo_title:170,canonical:2048,og_image:2048,css:12000,jsonld:20000};

function address(raw,origin,type){
  const value=raw.trim();
  const message='请检查链接、图片或规范网址，使用有效的 HTTPS 地址。';
  check(value&&value.length<=4096&&!/[\s\u0000-\u001f\u007f-\u009f\\<>"']/.test(value),message);
  if(type==='href'&&(/^#[A-Za-z_][\w-]*$/.test(value)||/^mailto:[A-Za-z0-9._+%-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(value)||/^tel:\+?[0-9()-]{3,30}$/.test(value)))return value;
  check(/^https:\/\/[^/]/i.test(value)||((type==='href'||type==='src')&&/^\/(?!\/)/.test(value)),message);
  let u;
  try{u=new URL(value,origin);}catch{throw Error(message);}
  check(u.protocol==='https:'&&!u.username&&!u.password,message);
  if(type==='canonical')check(u.origin===origin&&!value.includes('#'),'规范网址必须位于本站，且不能带页内锚点。');
  return u.href;
}

// CSS is a small, positive grammar. No escaped characters, URLs, at-rules, or document selectors.
const properties=new Set(('color background-color font-size font-weight font-style font-family text-align text-indent text-decoration text-transform letter-spacing word-spacing line-height white-space overflow-wrap word-break vertical-align list-style-type border border-color border-width border-style border-radius border-collapse border-spacing width max-width height max-height object-fit padding margin').split(' '));
for(const side of ['top','right','bottom','left']){
  for(const prop of ['margin','padding','border'])properties.add(prop+'-'+side);
  for(const prop of ['style','width','color'])properties.add('border-'+side+'-'+prop);
}
function declarations(css){
  return css.split(';').filter(x=>x.trim()).map(pair=>{
    const sep=pair.indexOf(':'),key=pair.slice(0,sep).trim().toLowerCase(),value=pair.slice(sep+1).trim();
    check(sep>0&&properties.has(key),'不支持该 CSS 属性，请使用正文排版、颜色、尺寸或边框属性。');
    const plain=value.replace(/\b(?:rgb|rgba|hsl|hsla)\([0-9.,% /]+\)/gi,'color');
    check(value.length<=240&&/^[\w#.,%\s-]+$/.test(plain)&&!/(?:^|[\s,])-(?:\d|\.)|(?:^|\D)\d{5}/.test(plain.replace(/#[\da-f]{3,8}\b/ig,'')),'样式值不受支持，请移除负尺寸、外部资源、函数或特殊字符。');
    return key+':'+value;
  }).join(';');
}
function scopedCSS(css){
  let out='',from=0;
  const rules=css.replace(/\/\*[\s\S]*?\*\//g,'').trim();
  for(const match of rules.matchAll(/([^{}]+)\{([^{}]*)\}/g)){
    check(match.index===from,'请检查 CSS 大括号，不支持嵌套规则。');
    from=match.index+match[0].length;
    const selectors=match[1].split(',').map(raw=>{
      const s=raw.trim();
      check(s.length<=220&&/^[a-zA-Z.#][a-zA-Z0-9_#.>\s-]*$/.test(s)&&s.split(/[\s>]+/).every(part=>{
        const [name,...classes]=part.split(/[.#]/);
        return (name===''||tags.has(name))&&part&&classes.every(c=>tokens.test(c));
      }),'CSS 选择器仅支持正文标签、.类名、#标识、空格、> 和逗号。');
      return '[data-td-article] '+s;
    });
    out+=selectors.join(',')+'{'+declarations(match[2])+'}';
  }
  check(from===rules.length,'请检查 CSS 格式，不支持 @ 规则。');
  return out;
}
function attributes(node,origin,ids){
  const tag=node.tagName;
  const attrs=new Map();
  for(const a of node.attrs){
    const {name,value}=a;
    check(!a.namespace&&!a.prefix&&!/[\u0000-\u0008\u000b\u000e-\u001f]/.test(value),'HTML 属性无效。');
    if(name==='class'&&value.length<=500&&value.trim().split(/\s+/).every(x=>tokens.test(x)))attrs.set(name,value);
    else if(name==='id'&&tokens.test(value)){
      check(!ids.has(value),'文章中的 HTML 标识不能重复。');
      ids.add(value);attrs.set(name,value);
    }else if(name==='style')attrs.set(name,declarations(value));
    else if(name==='title'||(name==='lang'&&/^[a-zA-Z-]{2,24}$/.test(value))||(name==='dir'&&/^(ltr|rtl|auto)$/.test(value)))attrs.set(name,value);
    else if(tag==='a'&&name==='href'||tag==='img'&&name==='src')attrs.set(name,address(value,origin,name));
    else if(tag==='a'&&name==='target'&&['_blank','_self'].includes(value))attrs.set(name,value);
    else if(tag==='a'&&name==='rel'&&value.split(/\s+/).every(s=>['nofollow','noopener','noreferrer','sponsored','ugc','external'].includes(s)))attrs.set(name,value);
    else if(tag==='img'&&(name==='alt'||(name==='loading'&&['lazy','eager'].includes(value))))attrs.set(name,value);
    else if(tag==='th'&&name==='scope'&&['col','row','colgroup','rowgroup'].includes(value))attrs.set(name,value);
    else if(tag==='details'&&name==='open')attrs.set(name,'');
    else if(/^[1-9]\d{0,3}$/.test(value)&&(
      tag==='ol'&&name==='start'||tag==='img'&&['width','height'].includes(name)||
      ['colgroup','col'].includes(tag)&&name==='span'||['th','td'].includes(tag)&&['rowspan','colspan'].includes(name)))attrs.set(name,value);
    else throw Error('正文含不支持的属性 '+name.slice(0,45)+'，请移除事件、脚本或页面专用属性。');
  }
  if(tag==='img'){
    check(attrs.get('src'),'请填写正文图片地址。');
    if(!attrs.has('alt'))attrs.set('alt','');
    if(!attrs.has('loading'))attrs.set('loading','lazy');
    attrs.set('referrerpolicy','no-referrer');
  }
  if(tag==='a'&&attrs.get('target')==='_blank')attrs.set('rel',[...new Set(((attrs.get('rel')||'')+' noopener noreferrer').trim().split(/\s+/))].join(' '));
  return attrs;
}
function fragment(source,origin){
  let tree;
  try{
    tree=parseFragment(source,{onParseError(e){
      if(e.code==='duplicate-attribute'||e.code==='eof-in-tag')throw Error();
    }});
  }catch{throw Error('HTML 解析失败，请检查标签与重复属性。');}
  const ids=new Set(['content']),headings=[],words=[];
  let captures=null,images=0,count=0;
  function write(node,depth){
    check(depth<60&&++count<=12000,'HTML 结构太复杂，请减少节点数量或嵌套层数。');
    if(node.nodeName==='#text'){
      words.push(node.value);
      if(captures)captures.push(node.value);
      return esc(node.value);
    }
    if(node.nodeName==='#comment')return '';
    const tag=node.tagName;
    check(tags.has(tag)&&node.namespaceURI==='http://www.w3.org/1999/xhtml','正文含不支持的标签 '+String(tag).slice(0,36)+'，请只保留文章内容。');
    const attrs=attributes(node,origin,ids);
    if(tag==='img')images++;
    if(tag==='h2'){
      check(!captures,'请勿在二级标题中再嵌套二级标题。');
      if(!attrs.has('id')){
        const id='td-section-'+count;
        check(!ids.has(id),'标题锚点重复，请修改 id。');
        attrs.set('id',id);ids.add(id);
      }
      captures=[];
    }
    const start='<'+tag+[...attrs].map(([k,v])=>' '+k+'="'+esc(v)+'"').join('')+'>';
    if(voids.has(tag))return start;
    const children=node.childNodes.map(x=>write(x,depth+1)).join('');
    if(tag==='h2'){
      const label=captures.join('').trim();
      if(label)headings.push('<a href="#'+attrs.get('id')+'">'+esc(label)+'</a>');
      captures=null;
    }
    return start+children+'</'+tag+'>';
  }
  const html=tree.childNodes.map(n=>write(n,1)).join('');
  check(images||words.some(w=>w.trim()),'请填写有效的 HTML 正文。');
  return {html,headings,words:words.join(' ')};
}

function extraSchema(value){
  let data;
  try{data=JSON.parse(value);}catch{throw Error('JSON-LD 不是有效的 JSON。');}
  const roots=Array.isArray(data)?data:[data];
  check(roots.length>0,'JSON-LD 不能为空数组。');
  function inspect(v,depth){
    check(depth<=30,'JSON-LD 层级过深。');
    if(Array.isArray(v)){for(const child of v)inspect(child,depth+1);return;}
    if(!v||typeof v!=='object')return;
    for(const [key,child] of Object.entries(v)){
      if(key==='@context')check(typeof child==='string'&&/^https:\/\/schema\.org\/?$/.test(child),'JSON-LD 上下文仅支持 https://schema.org。');
      if(key==='@type')check((Array.isArray(child)?child:[child]).every(t=>typeof t==='string'&&/^[A-Za-z][\w.-]*$/.test(t)),'请提供有效的 schema.org 类型。');
      inspect(child,depth+1);
    }
  }
  for(const root of roots){
    check(root&&typeof root==='object'&&!Array.isArray(root)&&(root['@type']?.length||root['@graph']?.length&&Array.isArray(root['@graph'])),'JSON-LD 需要带 @type 的对象、对象数组或 @graph。');
    inspect(root,0);
    root['@context']??='https://schema.org';
  }
  return data;
}

export function articleOptions(draft,site){
  check(Object.hasOwn(sites,site),'不支持该站点。');
  for(const [field,limit] of Object.entries(fields)){
    const value=draft[field]??'';
    check(typeof value==='string'&&value.length<=limit&&!value.includes('\0'),'请检查 '+field+' 字段的类型和长度。');
  }
  const origin='https://'+sites[site].host;
  const format=draft.format??'text',robots=draft.robots??'index',title=draft.seo_title?.trim();
  check(['html','text'].includes(format),'正文仅支持 HTML 或纯文本。');
  check(['noindex','index'].includes(robots),'搜索收录设置无效。');
  check(!/[\r\n]/.test(title||''),'SEO 标题只能有一行。');
  return {title,robots,canonical:draft.canonical?.trim()?address(draft.canonical,origin,'canonical'):null,
    og:draft.og_image?.trim()?address(draft.og_image,origin,'og'):null,
    css:draft.css?.trim()?scopedCSS(draft.css):'',schema:draft.jsonld?.trim()?extraSchema(draft.jsonld):null,
    fragment:format==='html'?fragment(draft.body,origin):null};
}
