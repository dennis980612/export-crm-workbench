import {sites,detailPath} from './common.mjs';

export const isProductPath=(site,path)=>detailPath(site,'product',path);

// Product snapshots are plain text for comparison. Never render markup or fetch referenced assets.
const compact=s=>String(s??'').replace(/\s+/g,' ').trim();
const entities={amp:'&',apos:"'",quot:'"',nbsp:' ',lt:'<',gt:'>',ndash:'–',mdash:'—',times:'×',plusmn:'±',deg:'°',micro:'µ'};
const decode=s=>s.replace(/&(#[0-9]{1,7}|#x[0-9a-f]{1,6}|[a-z]+);/gi,(raw,code)=>{
  if(code[0]!=='#')return Object.hasOwn(entities,code)?entities[code]:raw;
  const n=code[1].toLowerCase()==='x'?parseInt(code.slice(2),16):Number(code.slice(1));
  return n>0&&n<=0x10ffff?String.fromCodePoint(n):'';
});
function attrs(tag){
  const values=Object.create(null);
  for(const m of tag.matchAll(/\s([a-z][\w:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/gi)){
    values[m[1].toLowerCase()]??=decode(m[2]??m[3]??m[4]).trim();
  }
  return values;
}
const plain=s=>compact(decode(s.replace(/<[^>]*>/g,' ')));
const lines=s=>s.split('\n').map(compact).filter(Boolean).join('\n');
function imageURL(src,url){
  if(typeof src!=='string'||!src||src.length>2048||/[\x00-\x1f\\]/.test(src))return '';
  try{
    const u=new URL(src,url);
    return u.protocol==='https:'&&!u.username&&!u.password?u.href:'';
  }catch{return '';}
}

export async function extractProduct(site,path,html){
  if(!isProductPath(site,path)||typeof html!=='string'||html.length>524288)throw Error('产品地址或页面大小超限。');
  const url='https://'+sites[site].host+path,meta=Object.create(null),canonicals=[],products=[];
  function structured(item,depth=0){
    if(!item||typeof item!=='object'||depth>5)return;
    if(Array.isArray(item)){for(const child of item)structured(child,depth+1);return;}
    const types=[item['@type']].flat();
    if(types.includes('CollectionPage')||types.includes('ItemList'))throw Error('产品分类或列表页，未导入。');
    if(types.includes('Product')||types.includes('ProductGroup')){
      products.push(item);
      structured(item.hasVariant,depth+1);
    }
    structured(item['@graph'],depth+1);
  }
  // Ignore site shell, scripts, forms and breadcrumb text, including JSON inside hydration scripts.
  const page=html.replace(/<!--[\s\S]*?-->|<(script|style|svg|noscript|template|nav|form|footer|iframe)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,(chunk,tag)=>{
    if(tag?.toLowerCase()==='script'){
      const start=chunk.indexOf('>');
      if(attrs(chunk.slice(0,start)).type?.toLowerCase()==='application/ld+json'){
        let data;
        try{data=JSON.parse(chunk.slice(start+1,chunk.lastIndexOf('<')));}
        catch{throw Error('产品结构化数据格式异常。');}
        structured(data);
      }
    }
    return ' ';
  });
  if(!products.some(p=>[p['@type']].flat().includes('Product')))throw Error('未发现产品详情标记，请核对页面类型。');
  for(const [tag] of page.matchAll(/<(?:link|meta)\b[^>]*>/gi)){
    const a=attrs(tag);
    if(a.rel?.toLowerCase()==='canonical')canonicals.push(a.href);
    if(a.content)meta[(a.name||a.property||'').toLowerCase()]??=a.content;
  }
  if(canonicals.length!==1||canonicals[0]?.replace(/\/$/,'')!==url.replace(/\/$/,''))throw Error('产品规范网址与本站地址不一致。');
  const mains=[...page.matchAll(/<main\b[^>]*>([\s\S]*?)<\/main\s*>/gi)];
  if(mains.length!==1)throw Error('产品正文区域缺失或重复。');
  const main=mains[0][1],headings=[...main.matchAll(/<h1\b[^>]*>([\s\S]*?)<\/h1\s*>/gi)];
  const title=plain(headings[0]?.[1]||''),seo_title=plain(page.match(/<title\b[^>]*>([\s\S]*?)<\/title\s*>/i)?.[1]||'');
  const description=compact(meta.description);
  if(headings.length!==1||!title||title.length>240||!seo_title||!description||
    [title,seo_title].some(value=>/^(?:404\b|page not found|access denied|not found|just a moment)/i.test(value)))
    throw Error('产品标题或 SEO 信息异常。');
  const pictures=new Map(),model=new Set(),tables=[];
  function addImage(src,alt){
    const href=imageURL(src,url);
    if(!href)return;
    if(!pictures.has(href))pictures.set(href,new Set());
    if(alt)pictures.get(href).add(compact(alt));
  }
  for(const [tag] of main.matchAll(/<img\b[^>]*>/gi)){
    const a=attrs(tag);
    addImage(a.src,a.alt);
    if(a['data-src'])addImage(a['data-src'],a.alt);
  }
  const rest=main.replace(/<h1\b[^>]*>[\s\S]*?<\/h1\s*>/gi,' ').replace(/<table\b[^>]*>[\s\S]*?<\/table\s*>/gi,table=>{
    for(const row of table.split(/<\/tr\s*>/i)){
      const line=plain(row.replace(/<\/t[dh]\s*>/gi,' | ')).replace(/\s*\|$/,'');
      if(line)tables.push(line);
    }
    return ' ';
  }).replace(/<ul\b[^>]*\bdata-td-specs\b[^>]*>[\s\S]*?<\/ul\s*>/gi,ul=>{
    for(const row of ul.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li\s*>/gi)){
      const line=plain(row[1].replace(/<\/span>\s*<span\b[^>]*>/gi,' | '));
      if(line)tables.push(line);
    }
    return ' ';
  });
  for(const item of products){
    for(const field of ['sku','mpn','productGroupID','model']){
      const value=item[field];
      if(typeof value==='string'||typeof value==='number')model.add(field+' '+compact(value));
    }
    for(const img of [item.image].flat())addImage(typeof img==='object'?img?.url:img,img?.caption);
    for(const field of [item.additionalProperty].flat()){
      if(field?.name&&field.value!=null&&typeof field.value!=='object')
        tables.push(compact(field.name+' | '+field.value+' '+(field.unitText||'')));
    }
  }
  const body=lines(decode(rest.replace(/\s+/g,' ').replace(/<\/(?:p|section|h[2-6]|li|dt|dd|div|summary)>|<br\s*\/?>/gi,'\n').replace(/<[^>]*>/g,' ')));
  const specs=tables.join('\n'),sku=[...model].join('\n');
  const image=[...pictures.keys()].join('\n'),image_alt=[...pictures.values()].map(s=>[...s].join(' / ')).join('\n');
  if(body.length+specs.length<40||body.length+specs.length+sku.length+image.length+image_alt.length>150000)throw Error('产品详情不完整或过长。');
  return {title,description,seo_title,canonical:canonicals[0],og_image:imageURL(meta['og:image'],url),
    robots:compact(meta.robots||'index').toLowerCase(),body,specs,sku,image,image_alt};
}

const labels={title:'产品标题',description:'页面描述',seo_title:'SEO 标题',canonical:'规范网址',og_image:'分享图片',
  robots:'收录设置',body:'正文',specs:'规格参数',sku:'产品型号',image:'产品图片',image_alt:'图片说明'};
export function changedProductFields(before,after){
  return Object.keys(labels).filter(k=>(before[k]??'')!==(after[k]??'')).map(k=>labels[k]);
}
