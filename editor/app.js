'use strict';
const $=id=>document.getElementById(id);
const names={orbit:'Orbit',meadow:'Meadow',beacon:'Beacon'};
const kinds={product:'产品',article:'文章'};
const states={published:'已发布',draft:'草稿',hidden:'已下架'};
const actions={publish:'发布',hide:'下架',restore:'恢复',revert:'恢复原站 HTML'};
const originalArticle=item=>item?.source==='original'&&item.kind==='article';
const editable=item=>item.source==='desk'||originalArticle(item);
const articleFields=['seo_title','canonical','og_image','css','jsonld'];
const params=new URLSearchParams(location.search);
const pageSize=40;
let site=Object.hasOwn(names,params.get('site'))?params.get('site'):'orbit';
let kind=params.get('kind')==='article'?'article':'product';
let lookup=params.get('path')||'';
if(!/^\/[a-z0-9_/-]+$/i.test(lookup)||lookup.startsWith('//')||lookup.length>600)lookup='';
const samePath=(a,b)=>a.replace(/\/$/,'')===b.replace(/\/$/,'');
let data,editing,hideTarget,pending,uploaded='',page=0,generation=0,changed=false,busy=false;
let expires=0,expiryTimer,format='text';
$('site').value=site;

function localTime(value){
  if(!value)return '—';
  const stamp=new Date(value);
  if(!Number.isFinite(stamp.getTime()))return '—';
  const pad=n=>String(n).padStart(2,'0');
  return stamp.getFullYear()+'-'+pad(stamp.getMonth()+1)+'-'+pad(stamp.getDate())+' '+pad(stamp.getHours())+':'+pad(stamp.getMinutes());
}
function element(tag,text,cls=''){
  const node=document.createElement(tag);
  node.textContent=text??'';node.className=cls;
  return node;
}
function message(text='',error=false,id='notice'){
  const node=$(id);
  node.textContent=text;node.classList.toggle('error',error);node.hidden=!text;
}
function lock(value){
  busy=value;
  for(const id of ['fields','back','refresh','site','prepareHide','cancelHide','redirect','dismiss','verified'])$(id).disabled=value;
  $('new').disabled=value||!data;
  $('checkSource').disabled=value||!data;
  $('syncBoard').inert=value||!data;
  $('rows').inert=value;
  $('tabs').inert=value;
  $('confirm').disabled=value||!pending||!$('verified').checked;
}
async function api(endpoint,body,signal){
  const options={cache:'no-store',redirect:'error',signal};
  if(body)Object.assign(options,{method:'POST',headers:{'Content-Type':'application/json','X-ExportCRM':'1'},body:JSON.stringify(body)});
  let res,result;
  try{
    res=await fetch('/api/content'+endpoint,options);
    result=await res.json();
  }catch{throw Error('无法读取响应。请刷新列表核对状态，必要时重新登录。');}
  if(!res.ok||result.error){
    const error=Error(result.error||'操作失败，请刷新重试。');
    error.status=res.status;
    throw error;
  }
  return result;
}
function route(path){
  if(typeof path!=='string'||!path.startsWith('/')||/[\\\s?#]/.test(path)||path.startsWith('//'))throw Error('请输入以 / 开头的同站路径。');
  const value=new URL(path,data.origin);
  if(value.origin!==data.origin)throw Error('目标网址不属于当前站点。');
  return value.href;
}
function updateAddress(){
  const prefix=data.prefixes[kind].replace(/\/?$/,'/');
  $('address').textContent=editing?.path?route(editing.path):data.origin+prefix+($('slug').value||'…');
}
function validItem(item){
  if(!item||item.site!==site||!Object.hasOwn(kinds,item.kind)||!['desk','original'].includes(item.source)||
     !Object.hasOwn(states,item.state)||!Number.isInteger(item.revision)||!item.id||
     (site==='beacon'&&item.kind!=='article'))throw Error('站点或内容数据不一致，请刷新核对。');
  route(item.path);
  return item;
}
function actionBtn(parent,text,callback,cls=''){
  const btn=element('button',text,'link '+cls);
  btn.onclick=callback;parent.append(btn);return btn;
}
function updateLocation(){
  const url=new URLSearchParams({site,kind});
  if(lookup)url.set('path',lookup);
  history.replaceState(null,'','/content?'+url);
}
function render(){
  if(!data)return;
  $('checkSource').hidden=kind!=='article';
  $('new').textContent='＋ 新建'+kinds[kind];
  window.tdContentSync?.show(site,kind,load,sourceDiff,data.origin);
  updateLocation();
  for(const button of document.querySelectorAll('[data-kind]')){
    button.hidden=site==='beacon'&&button.dataset.kind==='product';
    button.setAttribute('aria-pressed',button.dataset.kind===kind);
    button.querySelector('b').textContent=data.items.filter(r=>r.kind===button.dataset.kind).length;
  }
  const query=$('search').value.trim().toLowerCase(),source=$('source').value,status=$('status').value;
  const rows=data.items.filter(item=>item.kind===kind&&(!source||item.source===source)&&
    (!status||(status==='dirty'?item.dirty:item.state===status))&&
    (lookup?samePath(item.path,lookup):!query||[item.title,item.path,item.description].some(text=>String(text||'').toLowerCase().includes(query))));
  $('count').textContent=rows.length+' 个'+kinds[kind];
  const last=Math.max(0,Math.ceil(rows.length/pageSize)-1);
  page=Math.min(page,last);
  $('pages').hidden=last===0;
  $('page').textContent=(page+1)+' / '+(last+1);
  $('prev').disabled=!page;$('next').disabled=page===last;
  const fragment=document.createDocumentFragment();
  for(const item of rows.slice(page*pageSize,(page+1)*pageSize)){
    const tr=document.createElement('tr');
    const title=tr.insertCell();
    title.append(element('strong',item.title||item.path),element('small',item.path));
    if(item.state==='hidden'&&item.redirect)title.append(element('small','跳转至 '+item.redirect));
    tr.insertCell().textContent=item.overridden?'原站 · 云端覆盖':item.source==='original'?'原站页面':'工作台创建';
    const statusCell=tr.insertCell();
    statusCell.append(element('span',states[item.state],item.state));
    if(item.dirty&&item.state!=='draft')statusCell.append(element('small','有未发布修改'));
    tr.insertCell().textContent=localTime(item.updated);
    const controls=element('div','','row action');
    if(item.state==='published'){
      const link=element('a',item.source==='original'&&!item.overridden?'查看原页 ↗':'线上页 ↗');
      link.href=route(item.path);link.target='_blank';link.rel='noopener noreferrer';controls.append(link);
    }
    if(editable(item)&&!item.import_missing){
      actionBtn(controls,'编辑',()=>edit(item)).dataset.editId=item.id;
      if(item.dirty||item.state==='draft')actionBtn(controls,item.state==='hidden'?'发布草稿':'预览发布',()=>originalArticle(item)?edit(item,true):preview(item,'publish'));
    }
    if(item.import_missing)statusCell.append(element('small','正文尚未完整导入'));
    if(item.kind==='product'&&item.source==='original'&&window.tdContentSync)
      actionBtn(controls,'查看资料',()=>window.tdContentSync.product(item));
    if(originalArticle(item)&&item.overridden&&item.state==='published')actionBtn(controls,'恢复原站 HTML',()=>preview(item,'revert'));
    if(item.protected)statusCell.append(element('small','受保护 · 请核对官网更新'));
    else if(item.state==='published')actionBtn(controls,'下架',()=>openHide(item),'danger');
    if(item.state==='hidden'){
      actionBtn(controls,'恢复',()=>preview(item,'restore'));
    }
    tr.insertCell().append(controls);fragment.append(tr);
  }
  $('rows').replaceChildren(fragment);
  $('empty').hidden=rows.length>0;
  if(!rows.length){
    const filtered=!!(query||source||status);
    $('emptyTitle').textContent=lookup?'内容库没有收录此路径':filtered?'没有符合条件的内容':'尚无'+kinds[kind];
    $('emptyText').textContent=filtered?'可以更换关键词或清除筛选。':'在 '+names[site]+' 新建一份草稿，确认后再发布。';
    $('emptyAction').textContent=filtered?'清除筛选':'新建'+kinds[kind];
    $('emptyAction').onclick=filtered?reset:()=>edit();
  }
}
function reset(){
  lookup='';
  $('search').value=$('source').value=$('status').value='';page=0;render();
}
async function load(){
  window.tdContentSync?.clear();
  if($('sourceDialog').open)$('sourceDialog').close();
  const n=++generation;
  const switched=site!==$('site').value;
  site=$('site').value;
  if(site==='beacon')kind='article';
  $('checkSource').hidden=kind!=='article';
  data=null;editing=null;hideTarget=null;pending=null;
  if(switched)reset();
  updateLocation();
  $('rows').replaceChildren();$('domain').textContent=$('count').textContent='';
  $('pages').hidden=$('empty').hidden=true;
  for(const b of document.querySelectorAll('[data-kind]')){
    b.hidden=site==='beacon'&&b.dataset.kind==='product';b.querySelector('b').textContent='';
    b.setAttribute('aria-pressed',b.dataset.kind===kind);
  }
  $('new').textContent='＋ 新建'+kinds[kind];
  lock(true);message('正在读取 '+names[site]+' 的内容…');
  try{
    const result=await api('?site='+site);
    if(n!==generation)return;
    if(result.site!==site||!Array.isArray(result.items))throw Error('站点不匹配，请刷新重试。');
    const origin=new URL(result.origin);
    const host=$('site').selectedOptions[0].dataset.host;
    if(origin.protocol!=='https:'||origin.origin!==result.origin||(host&&host!==origin.host))throw Error('站点网址不匹配，请核对。');
    data={...result,origin:origin.origin};
    if(result.name)names[site]=result.name;
    data.items.forEach(validItem);
    $('domain').textContent=origin.hostname;
    if(lookup)$('search').value=lookup;
    message();render();
  }catch(e){if(n===generation){data=null;message(e.message,true);}}
  finally{if(n===generation)lock(false);}
}
function markChanged(){
  changed=true;$('publish').disabled=true;
  clearTimeout(reviewTimer);
  reviewTimer=setTimeout(checkSEO,140);
  message('有未保存的修改，请先保存草稿。',false,'draftStatus');
}
let reviewTimer;
function checkSEO(){
  if($('editor').hidden)return;
  const article=kind==='article';
  const heading=$('title').value.trim();
  const suffix=heading.split(/\s*[|–—]\s*|\s+-\s+/).at(-1);
  const title=(article&&$('seo_title').value.trim())||
    (heading&&suffix.toLowerCase()!==names[site].toLowerCase()?heading+' | '+names[site]:heading);
  const description=$('description').value.trim();
  const url=$('address').textContent;
  const noindex=article&&$('robots').value==='noindex';
  $('indexStatus').textContent=noindex?'noindex':'允许收录';
  $('indexStatus').classList.toggle('attention',noindex);
  $('snippetUrl').textContent=url;
  $('snippetTitle').textContent=title||'填写标题后在这里预览';
  $('snippetText').textContent=description||'填写 SEO 描述，概括页面能解决的问题。';
  $('snippetCount').textContent='搜索标题 '+Array.from(title).length+' 字符　描述 '+Array.from(description).length+' 字符';
  const flags=$('seoFlags');
  flags.replaceChildren();
  function flag(field,label){
    const button=element('button',label+' ↗','link');
    button.type='button';
    button.onclick=()=>{$(field).focus({preventScroll:true});$(field).scrollIntoView({block:'center'});};
    flags.append(button);
  }
  if(!heading)flag('title','补充页面标题');
  else if(data.items.some(i=>i.id!==editing?.id&&i.title?.trim().toLowerCase()===heading.toLowerCase()))flag('title','本站已有同名页面，请核对');
  if(!description)flag('description','补充 SEO 描述');
  if(noindex)flag('robots','已请求搜索引擎不收录，确认是否保留');
  const canonical=article&&$('canonical').value.trim();
  if(canonical&&canonical!==url)flag('canonical','规范网址与本页不同，请核对');
  if((uploaded||$('image').value.trim())&&!$('imageAlt').value.trim())flag('imageAlt','补充主图说明');
  const body=$('body').value.trim();
  if(!body)flag('body','补充正文');
  else if(article&&format==='html'){
    // Template contents stay inert. Never mount or execute the edited markup.
    const template=document.createElement('template');
    template.innerHTML=body;
    const doc=template.content;
    if(doc.querySelector('h1'))flag('body','页面已有主标题，核对正文中的 H1');
    if(!doc.querySelector('h2'))flag('body','正文没有 H2，检查是否需要分节');
    const missing=doc.querySelectorAll('img:not([alt])').length;
    if(missing)flag('body',missing+' 张正文图片缺少 alt 属性');
  }
  if(!flags.childElementCount)flags.append(element('span','当前检查项未发现问题'));
  $('checkLink').textContent='检查'+(flags.querySelectorAll('button').length||'');
}
function canPublish(){
  return !!editing?.id&&!editing.import_missing&&(editing.dirty||editing.state==='draft')&&!changed;
}
function updateCounts(){
  for(const counter of document.querySelectorAll('[data-count]')){
    const field=$(counter.dataset.count);
    counter.textContent=field.value.length.toLocaleString('en-US')+' / '+field.maxLength.toLocaleString('en-US');
  }
}
function applyFormat(value){
  format=value;
  $('format').value=format;
  $('body').classList.toggle('source',value==='html');
  $('body').spellcheck=value!=='html';
  $('body').placeholder=value==='html'?'<p>正文内容</p>':'输入文字，用空行划分段落';
  $('bodyHint').textContent=value==='html'?
    '仅填写正文 HTML 片段。可用段落、标题 h2–h6、链接、图片、表格和列表。不允许脚本、表单或嵌入页面。保存时会校验标签。':
    '每行以 “## ” 开头表示小标题，以 “- ” 开头表示列表项，空行分段。';
}
$('format').onchange=()=>{
  if($('format').value===format)return;
  if($('body').value.trim()&&!confirm('切换格式只改变正文的解析方式，现有文字和代码不会自动转换。请在发布前预览。确认切换？')){
    $('format').value=format;return;
  }
  applyFormat($('format').value);markChanged();
};
function codeProblem(key){
  const text=$(key).value.trim();
  if(!text)return '';
  if(key==='jsonld'){
    let doc;
    try{doc=JSON.parse(text);}catch(e){return 'JSON-LD 格式错误，请检查括号、逗号及双引号。'+e.message;}
    const list=Array.isArray(doc)?doc:[doc];
    if(!list.length||list.some(v=>!v||typeof v!=='object'||Array.isArray(v)||(!v['@type']&&!v['@graph'])))return '请填写含有 @type 或 @graph 的对象，或由此类对象组成的数组。';
    if(list.some(v=>v['@context']&&!/^https:\/\/schema\.org\/?$/.test(v['@context'])))return 'JSON-LD 的 @context 只支持 https://schema.org。';
    return '';
  }
  const rules=text.replace(/\/\*[\s\S]*?\*\//g,'').trim();
  if(/@|url\s*\(|<\/?style\b/i.test(rules))return 'CSS 只允许文章范围的规则，不允许外部网址、@ 规则或 style 标签。';
  const parts=rules.matchAll(/([^{}]+)\{([^{}]+)\}/g);
  let end=0;
  for(const rule of parts){
    if(rule.index!==end||!rule[1].trim())return '请检查 CSS 选择器和花括号。';
    const declarations=rule[2].split(';').map(v=>v.trim()).filter(Boolean);
    if(!declarations.length||declarations.some(v=>!/^[-a-zA-Z]+\s*:\s*\S/.test(v)))return '请按「属性: 值;」填写 CSS 声明。';
    end=rule.index+rule[0].length;
  }
  return end===rules.length?'':'请检查 CSS 选择器和花括号。';
}
function validateCode(key){
  const issue=codeProblem(key);
  message(issue,true,key==='css'?'cssError':'jsonError');
  $(key).setAttribute('aria-invalid',String(!!issue));
  return !issue;
}
for(const key of ['css','jsonld'])$(key).onblur=()=>validateCode(key);
function showImage(value){
  uploaded=value.startsWith('data:image/webp;base64,')?value:'';
  $('image').value=uploaded?'':value;
  $('photo').hidden=!uploaded;
  if(uploaded)$('photo').src=uploaded;else $('photo').removeAttribute('src');
  $('fileNote').textContent=uploaded?'已选择 WebP 图片。填写网址可替换图片。':'在浏览器内转为 300 KB 以下的 WebP。';
}
async function edit(item,previewDraft=false){
  if(busy||!data||item&&!editable(item))return;
  lock(true);
  try{
    const value=item?validItem((await api('/item?'+new URLSearchParams({site,id:item.id}))).item):null;
    if(value&&(value.id!==item.id||value.kind!==kind||value.source!==item.source||value.path!==item.path))throw Error('内容已改变，请重新选择。');
    if(originalArticle(value)&&(value.import_missing||!value.body?.trim())){
      message('原站正文尚未完整导入，已关闭编辑，原页面不会被覆盖。',true);
      if(value.state==='published'){
        const a=element('a','查看原文 ↗');a.href=route(value.path);a.target='_blank';a.rel='noopener noreferrer';
        $('notice').append(a);
      }
      $('notice').scrollIntoView({block:'nearest'});return;
    }
    if(previewDraft&&value.revision!==item.revision)throw Error('内容已变化，请刷新列表后重新预览。');
    editing=value;changed=false;
    $('editForm').reset();
    const article=kind==='article',original=originalArticle(value);
    for(const key of ['title','description','body','sku','specs',...articleFields])$(key).value=value?.[key]||'';
    $('editorNav').hidden=$('format').hidden=$('seoTitleLabel').hidden=!article;
    for(const field of ['articleSeo','codeSection'])$(field).disabled=$(field).hidden=!article;
    $('originalNotice').hidden=!original;
    $('openOriginal').hidden=!original||value.overridden||value.state!=='published';
    if(!$('openOriginal').hidden)$('openOriginal').href=route(value.path);
    else $('openOriginal').removeAttribute('href');
    $('importInfo').textContent=original?value.import_info||'请检查原站专有组件、链接和图片是否完整。':'';
    $('robots').value=value?.robots==='noindex'?'noindex':'index';
    applyFormat(article&&value?.format==='html'?'html':'text');
    updateCounts();
    for(const key of ['css','jsonld'])validateCode(key);
    $('slug').value=value?.slug||value?.path.split('/').filter(Boolean).pop()||'';
    $('slug').readOnly=!!value;
    $('editorHeading').textContent=(value?'编辑':'新建')+kinds[kind];
    $('editBrand').textContent=names[site]+' · '+data.origin;
    $('productFields').hidden=kind!=='product';
    showImage(value?.image||'');$('imageAlt').value=value?.image_alt||'';
    $('publish').disabled=!canPublish();
    $('library').hidden=true;$('editor').hidden=false;
    message(original?'正在编辑原站文章。保存不会改变线上页面。':'保存草稿不会改变线上页面。',false,'draftStatus');
    updateAddress();checkSEO();window.scrollTo(0,0);
  }catch(e){message(e.message,true);$('notice').scrollIntoView({block:'nearest'});}
  finally{lock(false);if(!$('editor').hidden)$('title').focus({preventScroll:true});}
  if(previewDraft&&editing&&canPublish())await preview(editing,'publish');
}
function closeEditor(){
  const previous=editing;
  changed=false;editing=null;uploaded='';
  $('editor').hidden=true;$('library').hidden=false;
  $('editForm').reset();$('photo').removeAttribute('src');
  render();
  if(previous){
    const editButton=Array.from($('rows').querySelectorAll('[data-edit-id]')).find(b=>b.dataset.editId===String(previous.id));
    if(editButton){
      editButton.focus({preventScroll:true});
      editButton.scrollIntoView({block:'center'});
    }else $('search').focus();
  }
}
function upsert(item){
  const index=data.items.findIndex(r=>r.id===item.id);
  if(index<0)data.items.unshift(item);
  else data.items[index]=item;
}
$('editForm').onsubmit=async e=>{
  e.preventDefault();
  if(busy||$('editor').hidden||editing?.import_missing)return;
  const url=$('image').value.trim();
  const image=url||uploaded;
  if(url){
    let parsed;
    try{parsed=new URL(url);}catch{}
    if(!/^https:\/\//i.test(url)||parsed?.protocol!=='https:'||parsed.username||parsed.password||url.length>2048||/[\s\\<>"']/.test(url)){
      return message('请填写不含账号和密码的有效 HTTPS 图片网址。',true,'draftStatus');
    }
  }
  if(image&&!$('imageAlt').value.trim())return message('请补充图片说明。',true,'draftStatus');
  const payload={site,id:editing?.id||'',revision:editing?.revision??0,kind,slug:$('slug').value.trim(),image,image_alt:$('imageAlt').value.trim()};
  for(const key of ['title','description','body','sku','specs'])payload[key]=$(key).value.trim();
  if(!payload.title||!payload.description||!payload.body)return message('标题、SEO 描述和正文不能只含空白。',true,'draftStatus');
  if(!originalArticle(editing)&&(payload.slug.length>115||!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(payload.slug)||['index','page','feed','category','tag','admin','preview','search','archive','author'].includes(payload.slug))){
    return message('网址后缀须为 115 字以内的小写英文、数字和短横线，不能使用系统保留地址。',true,'draftStatus');
  }
  if(kind==='article'){
    payload.sku=payload.specs='';
    payload.format=format;
    payload.robots=$('robots').value;
    for(const key of articleFields)payload[key]=$(key).value.trim();
    for(const key of ['canonical','og_image']){
      if(!payload[key])continue;
      let parsed;
      try{parsed=new URL(payload[key]);}catch{}
      if(!/^https:\/\/[^/]/i.test(payload[key])||!parsed||parsed.username||parsed.password||
         /[\s\\<>"']/.test(payload[key])||(key==='canonical'&&(parsed.origin!==data.origin||payload[key].includes('#')))){
        $(key).focus();
        return message(key==='canonical'?'规范网址应为本站的完整 HTTPS 地址，不能带页内锚点。':'请填写有效的 HTTPS 分享图片网址。',true,'draftStatus');
      }
    }
    for(const key of ['css','jsonld']){
      if(!validateCode(key)){
        $(key).focus();return message('请先修正代码区的错误，再保存草稿。',true,'draftStatus');
      }
    }
  }
  if(payload.specs.split('\n').some(line=>line.trim()&&!/^[^:：]+[:：]\s*\S/.test(line.trim())))return message('规格每行请填写「名称: 数值」，避免页面遗漏规格。',true,'draftStatus');
  const focused=document.activeElement;
  lock(true);message('正在保存草稿…',false,'draftStatus');
  try{
    const item=validItem((await api('/save',payload)).item);
    if(item.source!==(editing?.source||'desk')||item.kind!==kind||editing&&(item.id!==editing.id||item.path!==editing.path||item.revision<=editing.revision))throw Error('保存结果不匹配，请刷新核对。');
    upsert(item);editing=item;changed=false;showImage(item.image??image);
    $('slug').readOnly=true;updateAddress();checkSEO();$('publish').disabled=!canPublish();
    $('editorHeading').textContent='编辑'+kinds[kind];
    message('草稿已保存，线上页面没有改变。',false,'draftStatus');
  }catch(e){message((e.status===409?'当前输入已保留，请在刷新前复制修改。':'')+e.message,true,'draftStatus');}
  finally{
    lock(false);
    if(document.activeElement===document.body&&focused?.form===$('editForm'))focused.focus({preventScroll:true});
  }
};
$('file').onchange=async()=>{
  const file=$('file').files[0];if(!file)return;
  lock(true);message('正在压缩图片…',false,'draftStatus');
  let bitmap;
  try{
    if(!['image/jpeg','image/webp','image/png'].includes(file.type))throw Error('请选择 JPG、PNG 或 WebP 图片。');
    bitmap=await createImageBitmap(file);
    const canvas=document.createElement('canvas');
    const ctx=canvas.getContext('2d');
    const scale=Math.min(1,1600/Math.max(bitmap.width,bitmap.height));
    for(let ratio=scale;ratio>scale/16;ratio*=0.75){
      canvas.width=Math.max(1,Math.round(bitmap.width*ratio));
      canvas.height=Math.max(1,Math.round(bitmap.height*ratio));
      ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);
      const uri=canvas.toDataURL('image/webp',0.84);
      if(uri.startsWith('data:image/webp;base64,')&&uri.length<300000){
        showImage(uri);markChanged();message('图片已压缩，请核对并保存草稿。',false,'draftStatus');return;
      }
    }
    throw Error('图片无法压缩到限制内，请尝试更小的图片。');
  }catch(e){message('图片未替换。'+e.message,true,'draftStatus');}
  finally{bitmap?.close();$('file').value='';lock(false);}
};
$('image').oninput=()=>{
  if(!uploaded)return;
  const useURL=!!$('image').value.trim();
  $('photo').hidden=useURL;
  $('fileNote').textContent=useURL?'保存时将使用图片网址，清空网址可恢复已上传图片。':'将使用已上传的 WebP 图片。';
};
$('removeImage').onclick=()=>{showImage('');$('imageAlt').value='';markChanged();};
$('slug').oninput=updateAddress;
$('editForm').oninput=e=>{
  if(e.target===$('file')||e.target===$('format'))return;
  if(['css','jsonld'].includes(e.target.id)&&e.target.getAttribute('aria-invalid')==='true')validateCode(e.target.id);
  updateCounts();markChanged();
};
$('back').onclick=()=>{if(!busy&&(!changed||confirm('放弃尚未保存的修改？'))){closeEditor();message();}};
// Fragment history can restore another site's URL without reloading the library.
for(const link of $('editorNav').querySelectorAll('a'))link.onclick=e=>{
  e.preventDefault();
  const section=$(link.hash.slice(1));
  section.focus({preventScroll:true});section.scrollIntoView();
};
window.addEventListener('keydown',e=>{
  if($('editor').hidden||e.isComposing||e.altKey||e.shiftKey||!(e.ctrlKey||e.metaKey)||e.key.toLowerCase()!=='s')return;
  e.preventDefault();
  if(changed&&!busy&&!e.repeat&&!$('review').open)$('editForm').requestSubmit($('save'));
});
window.addEventListener('beforeunload',e=>{if(changed){e.preventDefault();e.returnValue='';}});
function openHide(item){
  if(busy)return;
  hideTarget=item;$('hideTarget').textContent=names[site]+' · '+route(item.path);
  $('redirect').value='';message('',false,'hideError');$('hideDialog').showModal();
}
$('hideForm').onsubmit=e=>{
  e.preventDefault();
  preview(hideTarget,'hide',$('redirect').value.trim());
};
$('cancelHide').onclick=()=>$('hideDialog').close();
$('hideDialog').oncancel=e=>{if(busy)e.preventDefault();};
function expireReview(){
  if(!pending||busy)return;
  pending=null;$('verified').checked=false;$('verified').disabled=$('confirm').disabled=true;
  $('validUntil').textContent='预览已过期';
  message('预览已过期。请返回重新预览、核对并确认。',true,'confirmError');
}
async function preview(item,action,redirect=''){
  if(busy||!item||item.site!==site||changed||action==='publish'&&item.import_missing)return;
  const err=action==='hide'?'hideError':$('editor').hidden?'notice':'draftStatus';
  lock(true);message('正在准备预览…',false,err);
  try{
    const url=route(item.path);
    const destination=redirect?route(redirect):'';
    if(redirect&&(!/^\/(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]*$/.test(redirect)||redirect.length>500))throw Error('请填写已上线的本站路径，保留原有末尾斜杠。');
    if(destination.replace(/\/$/,'')===url.replace(/\/$/,''))throw Error('不能跳转到当前页面。');
    const request={site,id:item.id,revision:item.revision,action,redirect};
    const started=Date.now();
    const result=await api('/preview',request);
    if(!result.token||typeof result.html!=='string'||new URL(result.url,data.origin).href!==url)throw Error('目标网址不一致，请刷新后重试。');
    const normalized=result.redirect?new URL(result.redirect,data.origin):null;
    if(normalized&&normalized.origin!==data.origin)throw Error('请使用同一站点的网址。');
    if((normalized?.href||'')!==destination)throw Error('跳转目标发生改变，请重新核对。');
    expires=result.expires??started+600000;
    if(!Number.isFinite(expires)||expires<=Date.now())throw Error('预览已过期。请核对电脑时间后重新预览。');
    if($('hideDialog').open)$('hideDialog').close();
    pending={...request,token:result.token};
    const previous=item.dirty&&action!=='publish';
    $('reviewTitle').textContent='确认'+actions[action]+' · '+(result.previewTitle||(previous?'上次发布的页面':item.title));
    $('reviewSite').textContent=names[site];$('reviewUrl').textContent=url;
    let effect;
    if(action==='revert')effect='撤销云端覆盖，恢复原站 HTML。工作台草稿仍保留，不会删除原站文件。';
    else if(action==='hide')effect='下架当前线上页面';
    else if(action==='restore')effect='恢复上次发布的版本';
    else if(originalArticle(item))effect='保留原网址，使用本站文章模板覆盖展示，原站文件保留';
    else effect=item.state==='hidden'?'发布当前草稿并重新上线':'发布当前草稿';
    $('reviewAction').textContent=effect+(previous&&action!=='revert'?'，草稿修改不会上线':'');
    $('reviewRedirect').textContent=destination?'302 临时跳转至 '+destination:
      action==='hide'?'原网址显示本站 404 页面，返回 HTTP 404':item.redirect?'移除原跳转 '+route(item.redirect):'不跳转';
    $('validUntil').textContent='预览有效至 '+new Date(expires).toLocaleTimeString('zh-CN',{hour12:false})+'（本地时间）';
    $('confirm').textContent='确认'+actions[action];$('confirm').classList.toggle('danger',action==='hide'||action==='revert');
    $('verified').checked=false;message('',false,'confirmError');
    $('frame').srcdoc=result.html;
    message('',false,err);$('review').showModal();
    clearTimeout(expiryTimer);expiryTimer=setTimeout(expireReview,expires-Date.now());
  }catch(e){message(e.message,true,err);}
  finally{lock(false);}
}
$('verified').onchange=()=>{$('confirm').disabled=!$('verified').checked||busy||!pending;};
$('review').oncancel=e=>{if(busy)e.preventDefault();};
$('review').onclose=()=>{clearTimeout(expiryTimer);pending=null;$('frame').removeAttribute('srcdoc');$('confirm').disabled=true;};
$('dismiss').onclick=()=>$('review').close();
$('confirm').onclick=async()=>{
  if(!pending||busy||!$('verified').checked||pending.site!==site)return;
  if(Date.now()>=expires)return expireReview();
  const request=pending;
  lock(true);
  try{
    const result=await api('/confirm',{...request,confirmed:true});
    const item=validItem(result.item);
    if(item.id!==request.id||item.revision<=request.revision||item.state!==(request.action==='hide'?'hidden':'published')||
       (request.action==='revert'&&item.overridden))throw Error('更新结果不一致，请刷新核对。');
    $('review').close();upsert(item);closeEditor();
    message(result.message||'已'+actions[request.action]+'。');
  }catch(e){
    pending=null;message(e.message+' 请先核对线上状态，再重新预览。',true,'confirmError');
  }finally{lock(false);}
};
$('publish').onclick=()=>{if(canPublish())preview(editing,'publish');};
const sourceFields={title:'页面标题',description:'SEO 描述',seo_title:'搜索标题',robots:'收录设置',canonical:'规范网址',og_image:'分享图片',body:'正文 HTML 源码'};
let scan;
function currentScan(s){
  return scan===s&&$('sourceDialog').open&&s.generation===generation&&s.site===site&&site===$('site').value&&kind==='article';
}
function scanStatus(s){
  const status=$('sourceStatus'),meter=$('sourceProgress');
  const title=s.stopped?'已停止':s.finished?'检查完成':'正在检查';
  const counts=['新增 '+s.new,'变更 '+s.changed,'未变 '+s.same,'受保护 '+s.blocked,'失败 '+s.failed,'跳过 '+s.skipped];
  if(s.imported)counts.push('已导入 '+s.imported);
  status.textContent=title+' '+s.done+' / '+s.total+'　'+counts.join(' · ');
  if(s.finished&&!s.new&&!s.changed&&!s.stopped){
    status.textContent+=s.failed||s.blocked||s.skipped?'。没有可导入的结果，部分页面未能核对。':
      s.total?'。未发现新增或变更的文章。':'。未找到可检查的文章。';
  }
  meter.max=s.total||1;meter.value=s.done;
}
function inspectResult(s,path,result){
  if(result.site!==s.site||result.path!==path||!['new','changed','same','blocked'].includes(result.status))
    throw Error('站点、路径或检查结果不一致，请重新检查。');
  const item=s.items.get(path.replace(/\/$/,''));
  if(item&&(!originalArticle(item)||item.overridden||item.dirty||item.state!=='published')){
    const reason=!originalArticle(item)?'已有工作台内容':item.overridden?'已有云端覆盖':item.state==='hidden'?'文章已下架':'有未发布修改';
    return {...result,status:'blocked',reason:result.reason||reason+'，不能导入。'};
  }
  return result;
}
function sourceDiff(preview,type='article'){
  const diff=element('div','','source-diff');
  const before=preview.before,after=preview.after;
  const fields=type==='product'?{...sourceFields,body:'产品说明',sku:'型号',specs:'规格与参数',image:'产品图片',image_alt:'图片说明'}:sourceFields;
  for(const [key,label] of Object.entries(fields)){
    const previous=before?.[key]||'',latest=after[key]||'';
    if(previous===latest&&key!=='body')continue;
    const section=element('div','','source-field');
    section.append(element('strong',label+(previous===latest?'（未变）':'')));
    for(const [name,text] of [['工作台原值',previous],['官网当前值',latest]]){
      if(!before&&name==='工作台原值')continue;
      const cell=element('div');
      const value=element('pre',text||'（空）');
      if(key==='body'){value.tabIndex=0;value.setAttribute('aria-label',name+' · '+label);}
      cell.append(element('small',name),value);section.append(cell);
    }
    diff.append(section);
  }
  return diff;
}
function sourceRow(s,result){
  const {path,title,status,reason,fields}=result;
  const row=element('section','','source-row'),head=element('div','','between');
  row.dataset.path=path;row.dataset.status=status;
  const tag=element('span',({new:'新增',changed:'有变更',blocked:'受保护',failed:'检查失败'})[status],'source-tag');
  const info=element('div','','source-info'),link=element('a',path+' ↗');
  link.href=route(path);link.target='_blank';link.rel='noopener noreferrer';
  if(title)info.append(element('strong',title));
  info.append(link);
  head.append(tag,info);row.append(head);
  const note=element('p',reason||fields?.join('、')||'',status==='failed'?'source-error':'muted');
  row.append(note);$('sourceList').append(row);
  if(!['new','changed'].includes(status))return;
  const review=element('button','核对差异','source-review'),panel=element('div');
  review.setAttribute('aria-expanded','false');head.append(review);row.append(panel);
  function collapse(){
    review.setAttribute('aria-expanded','false');review.textContent='核对差异';panel.replaceChildren();
    if(s.collapse===collapse)s.collapse=null;
  }
  review.onclick=async()=>{
    if(!currentScan(s)||s.importing||!s.finished||s.previewing)return;
    if(s.collapse===collapse){collapse();return;}
    s.collapse?.();s.collapse=collapse;
    s.previewing=true;$('sourceList').disabled=true;review.textContent='读取中…';
    try{
      const r=inspectResult(s,path,await api('/inspect',{site:s.site,path,preview:true},s.read.signal));
      if(!currentScan(s))return;
      if(r.status!==status||typeof r.after?.body!=='string'||!Number.isInteger(r.revision)||typeof r.fingerprint!=='string'||!r.fingerprint)
        throw Error(r.reason||'文章状态已改变，请关闭后重新检查。');
      const check=element('input','','source-verified');check.type='checkbox';
      const label=element('label','','check');
      label.append(check,'我已核对 '+names[s.site]+' 的网址和内容，仅导入这一篇');
      const submit=element('button','确认导入','source-import primary');submit.disabled=true;
      check.onchange=()=>{submit.disabled=!check.checked;};
      const controls=element('div','','between source-confirm');
      controls.append(label,submit);
      panel.append(sourceDiff(r),controls);
      review.setAttribute('aria-expanded','true');review.textContent='收起';
      submit.onclick=async()=>{
        if(!currentScan(s)||s.importing||!check.checked||s.collapse!==collapse)return;
        s.importing=true;$('sourceClose').disabled=$('sourceList').disabled=true;submit.textContent='导入中…';
        try{
          const imported=await api('/import-source',{site:s.site,path,revision:r.revision,fingerprint:r.fingerprint,confirmed:true});
          if(!currentScan(s))return;
          if(imported.site!==s.site||imported.path!==path||imported.ok!==true)throw Error('导入结果不一致，请关闭后刷新核对。');
          s.imported++;scanStatus(s);collapse();review.remove();
          row.dataset.status='imported';tag.textContent='已导入';note.textContent='内容库已更新，官网未改动。';
        }catch(e){
          if(!currentScan(s))return;
          collapse();panel.append(element('p',e.message+' 请重新核对后再导入。','source-error'));
        }finally{
          s.importing=false;
          if(scan===s)$('sourceClose').disabled=$('sourceList').disabled=false;
        }
      };
    }catch(e){
      if(!currentScan(s))return;
      collapse();panel.append(element('p',e.message,'source-error'));
    }finally{
      s.previewing=false;
      if(scan===s)$('sourceList').disabled=false;
    }
  };
}
$('checkSource').onclick=async()=>{
  if(busy||!data||kind!=='article'||scan||site!==$('site').value)return;
  const s=scan={site,generation,read:new AbortController(),search:new AbortController(),
    items:new Map(data.items.map(item=>[item.path.replace(/\/$/,''),item])),
    done:0,new:0,changed:0,blocked:0,same:0,failed:0,skipped:0,total:0,imported:0};
  $('sourceHeading').textContent='检查官网更新 · '+names[site];
  $('sourceList').replaceChildren();$('sourceList').disabled=true;
  $('sourceStatus').textContent='正在读取官网文章列表…';
  $('sourceProgress').hidden=$('sourceStop').hidden=$('sourceClose').disabled=false;
  $('sourceProgress').removeAttribute('value');
  $('sourceDialog').showModal();
  const {signal}=s.search;
  try{
    const result=await api('/discover',{site:s.site},signal);
    if(!currentScan(s)||signal.aborted)return;
    if(result.site!==s.site||!Array.isArray(result.paths))throw Error('官网列表与当前站点不一致，请重试。');
    const paths=[...new Set(result.paths)];
    for(const path of paths)route(path);
    s.total=paths.length;s.skipped=result.skipped||0;scanStatus(s);
    let next=0;
    async function worker(){
      while(currentScan(s)&&!signal.aborted&&next<paths.length){
        const path=paths[next++];
        try{
          const r=inspectResult(s,path,await api('/inspect',{site:s.site,path},signal));
          if(!currentScan(s)||signal.aborted)return;
          if(r.status!=='same')sourceRow(s,r);
          s[r.status]++;
        }catch(e){
          if(!currentScan(s)||signal.aborted)return;
          sourceRow(s,{path,status:'failed',reason:e.message});s.failed++;
        }
        s.done++;scanStatus(s);
      }
    }
    await Promise.all([worker(),worker()]);
  }catch(e){
    if(currentScan(s)&&!signal.aborted)s.error=e.message;
  }finally{
    if(currentScan(s)){
      s.finished=true;$('sourceList').disabled=false;$('sourceStop').hidden=true;
      if(s.error){$('sourceProgress').hidden=true;$('sourceStatus').textContent='检查失败 · '+s.error;}
      else scanStatus(s);
    }
  }
};
$('sourceStop').onclick=()=>{if(scan&&!scan.finished){scan.stopped=true;scan.search.abort();}};
$('sourceClose').onclick=()=>{if(!scan?.importing)$('sourceDialog').close();};
$('sourceDialog').oncancel=e=>{if(scan?.importing)e.preventDefault();};
$('sourceDialog').onclose=()=>{
  if(!scan)return;
  const s=scan;scan=null;s.search.abort();s.read.abort();$('sourceList').replaceChildren();
  if(s.generation===generation&&s.site===site&&site===$('site').value)load();
};
$('site').onchange=load;
$('refresh').onclick=load;
$('new').onclick=()=>edit();
for(const b of document.querySelectorAll('[data-kind]'))b.onclick=()=>{kind=b.dataset.kind;reset();};
for(const id of ['search','source','status'])$(id).oninput=()=>{if(id==='search')lookup='';page=0;render();};
function turnPage(delta){
  page+=delta;render();
  $('rows').querySelector('a,button')?.focus({preventScroll:true});
  $('rows').closest('table').scrollIntoView({block:'start'});
}
$('prev').onclick=()=>turnPage(-1);$('next').onclick=()=>turnPage(1);
load();
