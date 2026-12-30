import {parseFragment} from '../presentation/parse5.mjs';

import {sites,detailPath} from './common.mjs';

export const isArticlePath=(site,path)=>detailPath(site,'article',path);
const allowed=new Set('p br hr h2 h3 h4 h5 h6 strong b em i u s del mark sub sup small code pre kbd blockquote ul ol li dl dt dd a img figure figcaption table caption colgroup col thead tbody tfoot tr th td details summary'.split(' '));
const skipped=new Set('script style svg math source meta link iframe input textarea select option button form noscript template nav footer canvas video audio object embed'.split(' '));
const attr=(node,key)=>node?.attrs?.find(a=>a.name===key)?.value;
const compact=s=>s.replace(/\s+/g,' ').trim();
const encode=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const quote=s=>encode(s).replaceAll('"','&quot;').replaceAll("'",'&#x27;');
function safeLink(raw,url){
  if(!raw?.trim()||/[\s<>"'\x00-\x1f\\]/.test(raw.trim())||raw.includes('/cdn-cgi/'))return '';
  try{
    const u=new URL(raw.trim(),url);
    return u.protocol==='https:'&&!u.username&&!u.password?u.href:'';
  }catch{return '';}
}
function text(node,sep=''){
  if(!node||skipped.has(node.tagName))return '';
  if(node.nodeName==='#text')return node.value.trim();
  return node.childNodes?.map(n=>text(n,sep)).filter(Boolean).join(sep)||'';
}
function bodyHTML(node,url,pre=false){
  if(node.nodeName==='#text'){
    if(/^\[email[ \u00a0]protected\]$/.test(node.value.trim()))return '';
    return encode(pre?node.value:node.value.replace(/\s+/g,' '));
  }
  const tag=node.tagName;
  if(!tag||tag==='h1'||skipped.has(tag)||attr(node,'hidden')!==undefined)return '';
  const content=node.childNodes.map(n=>bodyHTML(n,url,pre||tag==='pre')).join('');
  if(tag==='div'||tag==='section'){
    if(!content.trim())return '';
    return (content.includes('<')?content.trim():'<p>'+content.trim()+'</p>')+'\n';
  }
  if(!allowed.has(tag))return content;
  let attrs='';
  if(tag==='a'){
    const href=attr(node,'href');
    const link=/^#[A-Za-z][\w-]*$/.test(href)?href:safeLink(href,url);
    if(!link)return content;
    attrs=' href="'+quote(link)+'"';
  }else if(tag==='img'){
    const src=safeLink(attr(node,'src'),url);
    if(!src)return '';
    attrs=' src="'+quote(src)+'" alt="'+quote(attr(node,'alt')||'')+'"';
  }else if(tag==='td'||tag==='th'){
    for(const k of ['colspan','rowspan']){
      const v=attr(node,k);
      if(/^\d+$/.test(v)&&+v>=1&&+v<=50)attrs+=' '+k+'="'+v+'"';
    }
  }else if(/^h[2-6]$/.test(tag)){
    const id=attr(node,'id')||'';
    if(/^[a-zA-Z][\w-]{0,58}$/.test(id))attrs=' id="'+id+'"';
  }
  const open='<'+tag+attrs+'>';
  if(['br','hr','img','col'].includes(tag))return open;
  if(!content.trim()&&tag!=='td'&&tag!=='th')return '';
  return open+content+'</'+tag+'>'+(/^(p|h[2-6]|li|tr|table|ol|ul|pre|blockquote|details|figure)$/.test(tag)?'\n':'');
}
export async function extractArticle(site,path,html){
  if(!isArticlePath(site,path))throw Error('不属于本站文章详情路径。');
  if(typeof html!=='string'||html.length>524288)throw Error('原站文章过大或格式异常。');
  const url='https://'+sites[site].host+path;
  const tree=parseFragment(html);
  const meta=new Map(),headings=[],canonical=[],anchors=new WeakSet();
  let main,article,prose,titleTag,articleCount=0;
  function visit(node,depth){
    if(depth>80)throw Error('原站文章结构过深。');
    const tag=node.tagName;
    if(tag==='meta'){
      const k=(attr(node,'name')||attr(node,'property')||'').toLowerCase();
      if(!meta.has(k))meta.set(k,attr(node,'content')||'');
    }
    if(tag==='link'&&attr(node,'rel')?.toLowerCase()==='canonical')canonical.push(attr(node,'href'));
    if(tag==='script'&&attr(node,'type')==='application/ld+json'&&/"@type"\s*:\s*"(?:CollectionPage|ItemList)"/.test(node.childNodes[0]?.value))throw Error('疑似栏目列表，未提取。');
    if(skipped.has(tag))return;
    // parse5 may reopen a missing </a> across later paragraphs using the same attributes.
    if(tag==='a'){
      if(anchors.has(node.attrs))node.attrs=[];
      else anchors.add(node.attrs);
    }
    if(tag==='main')main??=node;
    if(tag==='title')titleTag??=node;
    if(tag==='article'){article??=node;articleCount++;}
    if(tag==='h1')headings.push(node);
    if(attr(node,'data-td-article')!==undefined||attr(node,'itemprop')==='articleBody')prose??=node;
    for(const child of node.childNodes||[])if(child.tagName)visit(child,depth+1);
  }
  visit(tree,0);
  if(canonical.length!==1||canonical[0]?.trim().replace(/\/$/,'')!==url.replace(/\/$/,''))throw Error('原站规范网址与目标地址不一致。');
  const title=compact(text(headings[0],' ')),seo_title=compact(text(titleTag,' '));
  const description=compact(meta.get('description')||'');
  if(headings.length!==1||!title||title.length>170||/^(?:404\b|page not found\b|access denied\b|not found\b)/i.test(title))throw Error('原站文章标题缺失或异常。');
  if(!description||description.length>400||!seo_title)throw Error('原站页面缺少有效的 SEO 标题或描述。');
  const root=prose||article||main;
  if(!root||(!prose&&articleCount>1))throw Error('未找到唯一的文章正文，请核对页面结构。');
  const body=bodyHTML(root,url).trim().replace(/\n{3,}/g,'\n\n');
  if((!prose&&!article&&!body.includes('<h2'))||body.replace(/<[^>]*>/g,'').trim().length<150)throw Error('未找到可核对的正文，可能是列表或错误页。');
  const result={title,description,seo_title,canonical:url,og_image:safeLink(meta.get('og:image'),url),
    image:'',image_alt:'',robots:/noindex/i.test(meta.get('robots'))?'noindex':'index',body,format:'html',css:'',jsonld:'',specs:'',sku:''};
  // The editor validates this draft again before preview and before importing it.
  if(body.length>70000||seo_title.length>170)throw Error('文章正文或 SEO 标题超过编辑器限制。');
  return result;
}

const labels={title:'文章标题',description:'页面描述',seo_title:'SEO 标题',canonical:'规范网址',og_image:'分享图片',robots:'收录设置',body:'正文'};
export function changedFields(old,current){
  const normalize=(key,value)=>{
    const s=compact(value||'');
    if(key==='body')return s.replace(/<\/?tbody>/g,'').replace(/>\s+</g,'><')
      .replace(/\s*(<\/?(?:h[2-6]|p|li|td|th|tr|figcaption|blockquote|summary)\b[^>]*>)\s*/g,'$1')
      .replace(/href="(https:\/\/[^/?#"]+)\/"/g,'href="$1"');
    return s;
  };
  return Object.keys(labels).filter(k=>old[k]!==current[k]&&normalize(k,old[k])!==normalize(k,current[k])).map(k=>labels[k]);
}
