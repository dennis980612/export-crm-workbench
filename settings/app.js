'use strict';
(()=>{
 const $=id=>document.getElementById(id),el=(tag,t='')=>{const e=document.createElement(tag);e.textContent=t;return e};
 const keys=['orbit','meadow','beacon'],labels={operations:'经营汇总',crm:'客户管理',mail:'邮箱',development:'客户开发',web:'网站管理',seo:'搜索工具',assistant:'AI 助手'};
 const defaults=()=>Object.entries(labels).map(([id,title])=>({id,title,show:true}));
 let state,registry,revision,site=keys.includes(new URLSearchParams(location.search).get('site'))?new URLSearchParams(location.search).get('site'):'orbit',pending=0,dirty=false;
 const b=()=>state.profiles[site],icon=id=>state.images[id]||'/nav-assets/mark.svg';
 function note(text,error=false){$('result').textContent=text;$('result').classList.toggle('error',error)}
 function draw(){
  $('sampleName').textContent=state.name;$('sampleBrand').textContent=b().name;
  $('logoSample').src=icon('logo');$('quoteLogo').src=icon(site);
  $('quoteName').textContent=b().seller||b().name;$('quoteTag').textContent=b().tagline;
  $('amount').textContent=b().currency+' 1,250.00';
  $('prefs').style.setProperty('--custom',b().color);
  $('siteNote').textContent='当前编号 '+site+' · '+window.tdBrands[site].host;
  $('navSample').replaceChildren(...b().modules.filter(m=>m.show&&(site!=='beacon'||['web','seo'].includes(m.id))).map(m=>el('span',m.title)));
  $('pick').selectedOptions[0].textContent=b().name||site;
 }
 function changed(){dirty=true;draw();note('外观有修改，请保存设置。站点接入参数请单独导出。')}
 function menu(){
  const list=b().modules;
  $('options').replaceChildren();
  list.forEach((m,i)=>{
   if(site==='beacon'&&!['web','seo'].includes(m.id))return;
   const row=el('div'),box=el('input'),text=el('input');row.className='option';box.type='checkbox';box.checked=m.show;
   box.setAttribute('aria-label','显示'+labels[m.id]);box.onchange=()=>{m.show=box.checked;changed()};
   text.type='text';text.value=m.title;text.maxLength=20;text.setAttribute('aria-label',labels[m.id]+'名称');
   text.oninput=()=>{m.title=text.value;changed()};row.append(box,text);
   for(const dir of [-1,1]){
    const button=el('button',dir===1?'↓':'↑');
    let j=i+dir;
    while(list[j]&&site==='beacon'&&!['web','seo'].includes(list[j].id))j+=dir;
    button.disabled=!list[j];button.setAttribute('aria-label',(dir===1?'下移':'上移')+labels[m.id]);
    button.onclick=()=>{[list[i],list[j]]=[list[j],list[i]];menu();changed()};
    row.append(button);
   }
   $('options').append(row);
  });
 }
 function picture(target,key,label){
  const line=el('div'),left=el('div'),right=el('div'),img=el('img'),file=el('input'),choose=el('button','更换'),clear=el('button','移除');
  img.src=icon(key);img.alt='';file.type='file';file.accept='image/png,image/jpeg,image/webp';file.id='upload-'+key;file.hidden=true;
  left.className=right.className='tools';left.append(img,el('span',label));right.append(choose,clear,file);line.className='line asset';line.append(left,right);$(target).append(line);
  choose.setAttribute('aria-label','更换'+label);clear.setAttribute('aria-label','移除'+label);choose.onclick=()=>file.click();
  clear.onclick=()=>{delete state.images[key];img.src=icon(key);changed()};
  file.onchange=async()=>{
   const f=file.files[0];file.value='';if(!f)return;
   if(f.size>5242880||!['image/png','image/jpeg','image/webp'].includes(f.type))return note('请使用 5 MB 以内的 PNG、JPEG 或 WebP。',true);
   pending++;choose.disabled=clear.disabled=true;
   try{
    const bmp=await createImageBitmap(f);
    try{
     const c=el('canvas'),scale=Math.min(1,(key==='icon'?64:240)/Math.max(bmp.width,bmp.height));
     c.width=Math.max(1,Math.round(scale*bmp.width));c.height=Math.max(1,Math.round(scale*bmp.height));
     c.getContext('2d').drawImage(bmp,0,0,c.width,c.height);
     state.images[key]=img.src=c.toDataURL('image/png');changed();
    }finally{bmp.close()}
   }catch{note('图片无法读取，原设置保留。',true)}
   finally{choose.disabled=clear.disabled=false;pending--}
  };
 }
 function select(){
  $('pick').replaceChildren(...keys.map(k=>new Option(state.profiles[k].name,k)));$('pick').value=site;
  $('product').value=state.name;$('product').oninput=()=>{state.name=$('product').value;changed()};
  for(const [id,key] of Object.entries({label:'name',seller:'seller',tagline:'tagline',accent:'color',currency:'currency'})){
   $(id).value=b()[key];$(id).oninput=()=>{b()[key]=$(id).value;changed()};
  }
  $('brandLogo').replaceChildren();picture('brandLogo',site,'品牌 Logo');
  $('icons').replaceChildren();picture('icons','logo','工作台 Logo');picture('icons','icon','浏览器图标');
  $('fields').replaceChildren(...b().fields.map((v,i)=>{
   const l=el('label','字段 '+(i+1)),f=el('input');f.maxLength=32;f.value=v;f.oninput=()=>{b().fields[i]=f.value;changed()};l.append(f);return l;
  }));
  $('sellerInfo').hidden=$('quote').hidden=$('prodDir').hidden=site==='beacon';
  $('code').value=site;$('service').hidden=site==='beacon';
  for(const id of ['host','provider','emailDomains','industry','gsc','article','productPrefix','sitemap']){
   const key=id==='productPrefix'?'product':id;
   $(id).value=registry[site][key]||'';
   $(id).oninput=()=>{const value=$(id).value.trim();registry[site][key]=id==='emailDomains'?value.split(/[,，]/).map(x=>x.trim()).filter(Boolean):value;note('请点「导出三站 brands.json」，域名变动需要重新部署。')};
  }
  menu();draw();
 }
 function saveFile(payload,name){
  const url=URL.createObjectURL(new Blob([JSON.stringify(payload,null,2)],{type:'application/json'}));
  const a=el('a');a.href=url;a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(url),1500);
 }
 function tab(id){
  for(const button of $('modes').children){
   const on=button.dataset.tab===id;button.setAttribute('aria-pressed',on);$(button.dataset.tab).hidden=!on;
  }
 }
 async function send(check=false,values=state){
  const res=await fetch('/api/preferences'+(check?'?check=1':''),{method:'POST',redirect:'error',headers:{'Content-Type':'application/json','X-ExportCRM':'1'},body:JSON.stringify({...values,revision})});
  if(!res.headers.get('content-type')?.includes('application/json'))throw Error('登录已失效，请重新登录。');
  const data=await res.json();if(!res.ok)throw Error(data.error||'未能保存。');return data;
 }
 async function init(){
  const response=await fetch('/api/preferences',{cache:'no-store',redirect:'error'});
  if(!response.ok)throw Error();
  const data=await response.json();revision=data.revision;registry=data.registry;
  const profiles={};
  for(const k of keys){
   const v=data.brands[k];
   profiles[k]={name:v.name,seller:v.seller||v.name,tagline:v.tagline||'',currency:v.currency||'USD',color:v.color||'#13745c',
    fields:v.fields||(k==='orbit'?['规格','型号','材质','尺寸','数量']:['图纸','材料','表面处理','首单数量','年用量']),modules:v.modules||defaults()};
  }
  state={name:data.name,images:data.images,profiles};
  $('controls').hidden=false;$('apply').disabled=false;
  $('resetMenu').onclick=()=>{b().modules=defaults();menu();changed()};
  $('pick').onchange=()=>{site=$('pick').value;select()};
  for(const button of $('modes').children)button.onclick=()=>tab(button.dataset.tab);
  tab('identity');select();note('设置仅应用到本实例。外观文件含品牌资料，请私下保存。');
  $('apply').onclick=async()=>{
   if(pending)return;
   $('apply').disabled=true;$('controls').inert=true;
   try{
    await send();dirty=false;
    location.replace('/settings?site='+site+'&saved=1');
   }catch(e){note(e.message,true);$('apply').disabled=false;$('controls').inert=false}
  };
  if(new URLSearchParams(location.search).has('saved'))note('已保存。其他已打开的页面请刷新以应用设置。');
  $('download').onclick=()=>saveFile(state,'export-crm-appearance.json');
  $('load').onclick=()=>$('file').click();
  $('file').onchange=async()=>{
   const f=$('file').files[0];$('file').value='';if(!f||pending)return;
   try{
    if(f.size>1900000)throw Error();
    const next=JSON.parse(await f.text()),normalized=await send(true,next);
    if(!confirm('将导入文件中的外观替换当前预览，点击保存后才生效。继续吗？'))return;
    state=normalized;select();changed();
   }catch{note('配置无效，原设置未改动。',true)}
  };
  $('exportDomains').onclick=()=>{
   for(const key of keys)Object.assign(registry[key],{name:state.profiles[key].name,seller:state.profiles[key].seller});
   saveFile(registry,'brands.json');
  };
  window.addEventListener('beforeunload',event=>{if(dirty){event.preventDefault();event.returnValue=''}});
 }
 init().catch(()=>note('请先完成数据库初始化，或重新登录后再试。',true));
})();
