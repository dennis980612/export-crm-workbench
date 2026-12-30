import brands from './brands.json' with {type:'json'};

const slots=['orbit','meadow','beacon'];
const domain=value=>typeof value==='string'&&value.length<=253&&
  /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/.test(value);
const section=value=>typeof value==='string'&&value.length<=240&&/^\/(?:[A-Za-z0-9_-]+\/)+$/.test(value);

export function validateBrands(config){
  if(!config||typeof config!=='object'||Array.isArray(config)||Object.keys(config).length!==slots.length||
     !slots.every(slot=>Object.hasOwn(config,slot)))throw Error('需要保留三个站点标识 orbit、meadow 和 beacon。');
  const names=new Set(),owners=new Map();
  for(const id of slots){
    const {name,host,article,product,sitemap,emailDomains}=config[id]||{};
    const invalid=message=>{throw Error(id+' · '+message);};
    if(typeof name!=='string'||!name.trim()||name.trim()!==name||name.length>80||
       /[\x00-\x1f\x7f-\x9f<>"'&`\\\u2028\u2029\u202a-\u202e\u2066-\u2069]/.test(name))invalid('请输入 1 至 80 个字符的纯文本名称，移除首尾空格、引号和特殊符号。');
    const row=config[id];
    const allowed=['name','host','article','product','sitemap','emailDomains','industry','seller','gsc','provider'];
    if(Object.keys(row).some(k=>!allowed.includes(k)))invalid('站点配置只允许公开字段，不能包含授权或密钥。');
    if(!['','tencent','aliyun','gmail'].includes(row.provider??''))invalid('请检查企业邮箱服务商。');
    if(['seller','industry','gsc'].some(k=>row[k]!==undefined&&(typeof row[k]!=='string'||row[k].length>(k==='industry'?100:k==='seller'?120:500)||/[<>\x00-\x1f]/.test(row[k]))))invalid('请检查卖方信息、行业描述与 GSC 配置。');
    if(slots.some(k=>k!==id&&k===name.toLowerCase())||/^[=@+-]/.test(name))invalid('品牌名与内部编号冲突或首字符不合法。');
    const label=name.normalize('NFKC').toLowerCase();
    if(names.has(label))invalid('各站点名称不能相同。');
    names.add(label);
    if(!domain(host))invalid('网站主机名必须是小写域名，不含协议、端口或路径。');
    if(!Array.isArray(emailDomains)||emailDomains.some(d=>!domain(d)))invalid('emailDomains 必须是小写邮箱域名数组。');
    for(const d of [host,...emailDomains]){
      for(const [other,owner] of owners){
        if(owner!==id&&(d===other||d.endsWith('.'+other)||other.endsWith('.'+d)))
          invalid('网站或邮箱域名与 '+owner+' 存在归属冲突。');
      }
      owners.set(d,id);
    }
    if(!section(article)||(id==='beacon'?product!=='':!section(product)))
      invalid('栏目路径应以 / 开头和结尾，beacon 的产品路径必须留空。');
    if(product&&(article.startsWith(product)||product.startsWith(article)))invalid('文章和产品栏目不得重复或相互嵌套。');
    if(typeof sitemap!=='string'||sitemap.length>500||!/^\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+(?:\.xml|\/)?$/.test(sitemap)||
       [article,product].some(path=>path&&(sitemap.startsWith(path)||key(sitemap)===key(path))))
      invalid('请填写当前主机下独立的站点地图路径，不能与栏目重叠。');
  }
  return config;
}

export const key=path=>path.replace(/\/index\.html?$/i,'/').replace(/\.html?$/i,'').replace(/\/+$/,'')||'/';
export const sites=Object.fromEntries(Object.entries(validateBrands(brands)).map(([site,{name,host,article,product,sitemap}])=>{
  const prefixes=product?{article,product}:{article};
  const lists=Object.fromEntries(Object.entries(prefixes).map(([kind,path])=>[key(path),kind]));
  return [site,{name,host,prefixes,lists,sitemap}];
}));

export function detailPath(site,kind,path){
  const prefix=sites[site]?.prefixes?.[kind];
  if(!prefix||typeof path!=='string'||path.length>600||!path.startsWith(prefix))return false;
  const slug=path.slice(prefix.length);
  return /^[a-z0-9][a-z0-9_-]*(?:\/[a-z0-9][a-z0-9_-]*){0,2}\/?$/i.test(slug)&&
    !/(?:^|\/)(?:category|tag|page|index|admin|feed|search|preview|archive|author)(?:\/|$)/i.test(slug);
}
export function media(site,path){
  return 'https://'+sites[site].host+key(path)+'/_cover.webp';
}
export const escapeHTML=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
