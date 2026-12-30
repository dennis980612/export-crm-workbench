(()=>{
'use strict';
const $=id=>document.getElementById(id);
const sites={orbit:window.tdBrands?.orbit?.name||'Orbit',meadow:window.tdBrands?.meadow?.name||'Meadow',beacon:window.tdBrands?.beacon?.name||'Beacon'};
const kinds={drop:'页面骤降',rank:'关键词掉排名',rise:'上升机会',zero:'归零异常'};
const modes={cloud:'云端同步',desktop:'桌面同步',setup:'尚未连接'};
const params=new URLSearchParams(location.search);
const bing=params.get('engine')==='bing';
const service=bing?'Bing Webmaster Tools':'Google Search Console';
const reports={queries:'热门搜索词',pages:'热门页面',daily:'逐日表现',crawl:'抓取与收录'};
const pageSize=40;
let days=params.get('days')==='28'?'28':'7',kind='all',page=0,data=null,version=0;
let panel=bing&&Object.hasOwn(reports,location.hash.slice(1))?location.hash.slice(1):'alerts',reportPage=0,poll;
$('site').value=Object.hasOwn(sites,params.get('site'))?params.get('site'):'orbit';
const getSite=()=>$('site').value;
const brand=()=>window.tdBrands?.[getSite()]||{host:getSite()+'.example.invalid',gsc:''};
const el=(tag,text,cls='')=>{
  const n=document.createElement(tag);n.textContent=text;n.className=cls;return n;
};
function message(id,text='',error=false){
  const n=$(id);n.hidden=!text;n.textContent=text;n.classList.toggle('error',error);
}
function links(){
  const site=getSite();
  const base='/gsc-alerts?site='+site+'&days='+days;
  $('googleEngine').href=base;
  $('googleConnect').hidden=bing;
  $('googleConnect').href='/seo?site='+site+'&tool=queries#connect';
  $('bingEngine').href=base+'&engine=bing';
  const section=panel!=='alerts'?'#'+panel:$('bingSetup').open?'#bingSetup':$('indexSetup').open?'#indexSetup':'';
  history.replaceState(null,'',bing?base+'&engine=bing'+section:base);
  $('website').href='https://'+brand().host+'/';
  $('openGsc').hidden=!bing&&!brand().gsc;
  $('openGsc').href=bing?'https://www.bing.com/webmasters/':'https://search.google.com/search-console/performance/search-analytics?resource_id='+encodeURIComponent(brand().gsc);
  for(const tool of ['pages','queries'])$(tool).href='/seo?site='+site+'&tool='+tool;
  for(const button of $('periods').children)button.setAttribute('aria-pressed',button.dataset.days===days);
}
function pageLink(key){
  try{
    if(!/^https?:\/\//i.test(key)&&!/^\/(?!\/)/.test(key))return;
    const url=new URL(key,$('website').href);
    const host=brand().host;
    if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.port||!(url.hostname===host||url.hostname.endsWith('.'+host)))return;
    url.protocol='https:';
    return url.href;
  }catch{return;}
}
function readable(key){
  try{return decodeURI(key);}catch{return key;}
}
function screenResults(result){
  for(const period of Object.values(result.windows||{})){
    if(!Array.isArray(period?.events))continue;
    const count=period.events.length;
    period.events=period.events.filter(e=>e&&Object.hasOwn(kinds,e.kind)&&typeof e.key==='string'&&e.key.trim()&&
      (e.dimension==='query'||e.dimension==='page'&&pageLink(e.key)||bing&&['site','crawl'].includes(e.dimension))&&Array.isArray(e.reasons)&&e.reasons.every(r=>typeof r==='string'));
    if(period.events.length<count)period.note=[period.note,'已排除站点不匹配或格式异常的记录，请核对数据来源。'].filter(Boolean).join(' ');
  }
}
function metric(cell,name,event,label){
  cell.dataset.label=label;
  const before=event.before?.[name],after=event.after?.[name];
  const rank=name==='position';
  const format=n=>Number.isFinite(n)&&(!rank||n>0)?n.toLocaleString('zh-CN',{maximumFractionDigits:rank?2:0}):'—';
  const a=format(before),b=format(after);
  if(a==='—'&&b==='—'){cell.textContent='—';return;}
  const tone=a===b||a==='—'||b==='—'?'':(rank?after<before:after>before)?'better':'worse';
  cell.append(el('span',a),el('span',' → ','arrow'),el('strong',b,tone));
}
function row(event){
  const tr=document.createElement('tr'),cell=tr.insertCell();
  tr.dataset.kind=event.kind;
  const scope={crawl:'抓取与收录',site:'全站变化'};
  const tag=el('span',event.sync?'同步异常':scope[event.dimension]||kinds[event.kind],'tag');
  cell.append(tag);
  const href=event.dimension==='page'&&pageLink(event.key);
  const title=el(href?'a':'strong',href?readable(event.key).replace(/^https:\/\//i,''):event.key,'target');
  if(href){
    title.href=href;title.target='_blank';title.rel='noopener noreferrer';
    title.title=href;title.append(' ↗');
  }
  cell.append(title);
  if(event.dimension==='crawl'){
    const change=tr.insertCell();change.colSpan=3;
    change.className='crawl-change';
    change.textContent=event.key+'　'+format(event.before?.value)+' → '+format(event.after?.value);
  }else{
    metric(tr.insertCell(),'impressions',event,'曝光次数');
    metric(tr.insertCell(),'clicks',event,'点击次数');
    metric(tr.insertCell(),'position',event,'平均排名');
  }
  const why=tr.insertCell();
  for(const reason of event.reasons)why.append(el('p',reason));
  return tr;
}
function dates(start,end){return start&&end?start+' 至 '+end:'暂无完整日期';}
const format=value=>Number.isFinite(value)&&value>=0?value.toLocaleString('zh-CN',{maximumFractionDigits:2}):'—';
const dateLabel=value=>/^\d{4}-\d{2}-\d{2}$/.test(value)?value:'—';
function renderReport(){
  const weekly=panel==='queries'||panel==='pages';
  const columns=panel==='crawl'?{date:'日期',inIndex:'收录页',crawled:'已抓取',errors:'抓取错误',blocked:'已拦截',code4xx:'4xx',code5xx:'5xx',inLinks:'入站链接'}:
    {...weekly?{key:panel==='queries'?'搜索词':'网址'}:{date:'日期'},impressions:'曝光',clicks:'点击',ctr:'点击率',...weekly?{position:'平均排名'}:{}};
  const entries=Array.isArray(data[panel])?data[panel]:[];
  const term=$('bingSearch').value.toLowerCase().trim();
  const valid=entries.filter(r=>dateLabel(r.date)!=='—'&&(!weekly||typeof r.key==='string'&&r.key.trim()&&(panel!=='pages'||pageLink(r.key))));
  const date=weekly&&valid.reduce((latest,r)=>r.date>latest?r.date:latest,'');
  const rows=valid.filter(r=>(!weekly||r.date===date)&&(!term||readable(weekly?r.key:r.date).toLowerCase().includes(term)));
  $('bingReportTitle').textContent=sites[getSite()]+' · Bing '+reports[panel];
  $('bingCaption').textContent=weekly?'周报日期 '+(date||'—')+' · 仅列出 Bing 返回的热门记录':panel==='crawl'?
    '收录页和入站链接为当日统计值，不跨日相加。':'每日搜索数据 · 点击率为点击次数除以曝光次数。';
  $('bingSearch').placeholder=weekly?'筛选'+columns.key:'按日期筛选，例如 2026-12';
  const last=Math.max(0,Math.ceil(rows.length/pageSize)-1);
  reportPage=Math.min(last,reportPage);
  $('bingTotal').textContent=rows.length?'共 '+rows.length+' 条':term?'没有符合条件的记录。':'暂无已同步的记录。';
  $('bingRows').closest('table').hidden=!rows.length;
  const head=el('tr','');
  for(const title of Object.values(columns))head.append(el('th',title));
  $('bingHead').replaceChildren(head);
  $('bingRows').replaceChildren(...rows.slice(reportPage*pageSize,(reportPage+1)*pageSize).map(r=>{
    const tr=el('tr','');
    for(const [field,name] of Object.entries(columns)){
      const cell=tr.insertCell();cell.dataset.label=name;
      if(field==='key'&&panel==='pages'){
        const a=el('a',readable(r.key),'bing-link');a.href=pageLink(r.key);a.rel='noopener noreferrer';a.target='_blank';cell.append(a);
      }else if(field==='key'||field==='date')cell.textContent=r[field];
      else if(field==='ctr')cell.textContent=r.impressions>0&&Number.isFinite(r.clicks)?(100*r.clicks/r.impressions).toFixed(2)+'%':'—';
      else cell.textContent=field==='position'&&!r.position?'—':format(r[field]);
    }
    return tr;
  }));
  $('bingReport').dataset.view=panel;
  $('bingPager').hidden=!last;
  $('bingPage').textContent=(reportPage+1)+' / '+(last+1);
  $('bingPrev').disabled=!reportPage;$('bingNext').disabled=reportPage===last;
}
const indexLabels={ok:'已接收',validating:'对方待验证',retry:'将自动重试',failed:'等待手动重试'};
function indexStatus(info){
  $('indexSetup').hidden=!info;
  if(!info)return;
  $('indexState').textContent=sites[getSite()]+' · '+(info.enabled?'已启用':'未启用');
  $('indexInfo').textContent=info.enabled?'正式发布、下架或恢复后通知搜索引擎。已接收不保证收录。':
    '验证文件是本站专用的公开令牌，与 Bing API Key 分开。'+(info.key?'请确认下方网址能直接打开验证文件。若网址不可用，请先下载并放在官网根目录。':'先生成本站验证文件，再验证启用。');
  $('indexActivity').textContent='待通知 '+format(info.pending)+' · 失败 '+format(info.failed)+' · '+(indexLabels[info.lastStatus]||'未提交')+
    (info.lastAt&&Number.isFinite(Date.parse(info.lastAt))?' · '+new Date(info.lastAt).toLocaleString('zh-CN'):'');
  message('indexError',info.issue||'',true);
  const verified=/^[a-f0-9]{32}$/.test(info.key)&&info.url==='https://'+brand().host+'/'+info.key+'.txt'&&info.url;
  $('indexPrepare').hidden=!!info.key;
  $('indexDownload').hidden=$('indexUrl').hidden=info.enabled||!verified;
  $('indexUrl').href=verified||'';$('indexUrl').textContent=verified||'';
  $('indexEnable').hidden=info.enabled||!verified;
  $('indexDisable').hidden=!info.enabled;
  $('indexRetry').hidden=!info.enabled||!info.failed;
}
function configureBing(){
  const connected=data.connected,available=connected&&!!data.url;
  $('bingOptions').hidden=false;
  $('bingTabs').hidden=!available&&!data.updated;
  const n=Object.keys(sites).filter(s=>data.verified?.[s]).length;
  const total=window.tdBrands?Object.keys(sites).filter(id=>window.tdBrands[id]?.host&&!window.tdBrands[id].host.endsWith('.invalid')).length:3;
  $('bingState').textContent=connected?'已匹配 '+n+'/'+total+' · 更换或断开':'未连接 · 设置';
  $('bingConnect').textContent=connected?'验证并更换':'验证并连接';
  $('bingDisconnect').hidden=!connected;
  $('bingSites').replaceChildren(...Object.entries(sites).map(([site,name])=>{
    const mapped=data.verified?.[site];
    return el('div',name+' · '+(mapped||'未匹配'),mapped?'':'warn');
  }));
  $('bingSites').hidden=!connected;
  if(!available)$('bingSetup').open=true;
  const state=data.busy?'已排队或正在同步':!connected?'未连接':available?'已连接':'本站未匹配';
  $('mode').textContent=sites[getSite()]+' · Bing · '+state+(!available&&data.updated?' · 仅显示历史数据':'');
  $('refresh').hidden=!available;
  indexStatus(data.indexNow);
}
function render(){
  links();
  if(bing){
    $('bingReport').hidden=!data||$('bingTabs').hidden||panel==='alerts';
    $('comparison').hidden=!data||$('bingTabs').hidden||panel!=='alerts';
    for(const button of $('bingTabs').children)button.setAttribute('aria-pressed',button.dataset.bingTab===panel);
    if(!$('bingReport').hidden)renderReport();
  }
  const report=data?.mode==='setup'?null:data?.windows?.[days];
  const available=Array.isArray(report?.events);
  const issue=data?.issue||(!bing&&data?.mode==='setup'?'尚未接入当前站点的 Search Console。':'');
  if(bing)message('weekInfo',available&&!report.note?'页面与搜索词 · '+(report.weekEnd&&report.weekPriorEnd?
    '周报日期 '+report.weekPriorEnd+' → '+report.weekEnd:'暂无可对比的完整周报'):'');
  message('issue',issue,true);
  const partial=available&&(!report.start||!report.end||!report.priorStart||!report.priorEnd);
  message('note',report?.note||(partial?'对比日期不完整，请核对同步情况。':''));
  $('prior').textContent='上期　'+dates(report?.priorStart,report?.priorEnd);
  $('current').textContent='本期　'+dates(report?.start,report?.end);
  const events=available?[...report.events]:[];
  if(issue)events.unshift({kind:'zero',sync:true,key:sites[getSite()]+' · '+service,reasons:[issue]});
  for(const b of $('categories').children){
    const k=b.dataset.kind,count=k==='all'?events.length:events.filter(e=>e.kind===k).length;
    b.setAttribute('aria-pressed',k===kind);
    b.querySelector('b').textContent=available||count?count:'—';
  }
  const query=$('search').value.trim().toLowerCase();
  const filtered=events.filter(e=>(kind==='all'||kind===e.kind)&&(!query||
    [e.key,readable(e.key),...e.reasons].some(text=>text.toLowerCase().includes(query))));
  const last=Math.max(0,Math.ceil(filtered.length/pageSize)-1);
  page=Math.min(page,last);
  $('rows').replaceChildren(...filtered.slice(page*pageSize,(page+1)*pageSize).map(row));
  $('count').textContent=available||events.length?'共 '+filtered.length+' 条':'';
  $('page').textContent=(page+1)+' / '+(last+1);
  $('prev').disabled=page===0;$('next').disabled=page===last;
  $('pagination').hidden=!last;
  $('results').hidden=!filtered.length;
  $('empty').hidden=!!filtered.length||!data;
  const filters=!!query||kind!=='all';
  $('clearFilters').hidden=!filters;
  if(!$('empty').hidden){
    const incomplete=!available||issue||!bing&&report.note||partial;
    $('emptyTitle').textContent=filters?'没有符合筛选条件的预警':incomplete?'当前数据不足以判断变化':'当前周期未发现达到阈值的变化';
    $('emptyHint').textContent=filters?'试试其他类型或搜索词。':incomplete?'请核对同步情况和对比日期，数据不全时不能排除异常。':
      bing?'仅反映有足够数据的对比项。请结合上方各数据源的日期和提示判断。':'仅反映本次已获取的页面和搜索词，可查看明细或调整阈值。';
  }
}
function settings(open){
  $('settingsPanel').hidden=!open;
  $('settingsToggle').setAttribute('aria-expanded',open);
  if(!open)return;
  $('settingsTitle').textContent=sites[getSite()]+(bing?' · Bing':' · Google')+' · 预警阈值';
  for(const input of $('thresholds').elements)if(!input.disabled)input.value=data.settings[input.name];
}
function lock(value,writing){
  $('site').disabled=value&&writing;
  for(const id of ['reload','refresh','thresholds','saveSettings','cancelSettings'])$(id).disabled=value;
  $('settingsToggle').disabled=value||!data||bing&&(!data.connected||!data.url||data.busy);
  if(bing){
    for(const field of document.querySelectorAll('#bingOptions button,#bingKey'))field.disabled=value;
    $('refresh').disabled=value||!!data?.busy;
  }
  $('comparison').setAttribute('aria-busy',value);
}
async function bingRequest(site,op,values){
  const endpoint='/api/bing';
  let note='';
  if(op){
    const action=op==='connect'?{op,key:values}:op==='disconnect'?{op}:{site,op,...(op==='settings'?{settings:values}:{})};
    const saved=await fetch(endpoint,{method:'POST',cache:'no-store',redirect:'error',
      headers:{'Content-Type':'application/json','X-ExportCRM':'1'},body:JSON.stringify(action)});
    const result=await saved.json();
    if(!saved.ok||result.error){
      if(op==='connect')throw Error('未能验证 Bing API Key。请核对密钥、已验证站点及登录状态，原连接不会被替换。');
      throw Error(result.error||'操作未完成，请重新加载后核对。');
    }
    note=op==='connect'?'密钥已加密保存。已匹配站点将依次同步，请核对下方三个站点。':result.message||'操作完成。';
  }
  const response=await fetch(endpoint+'?site='+site,{cache:'no-store',redirect:'error'});
  const report=await response.json();
  if(!response.ok||report.error)throw Error(report.error||'无法读取 Bing 数据，请重试。');
  if(report.site!==site||typeof report.connected!=='boolean'||!report.settings)throw Error('站点或数据不匹配，请重新加载。');
  return {report,note};
}
async function load(op,values){
  const site=getSite(),run=++version;
  clearTimeout(poll);
  if(!op){
    data=null;settings(false);render();
    $('mode').textContent=service;$('updated').textContent='';
    $('refresh').hidden=true;
    if(bing){
      $('bingOptions').hidden=$('bingTabs').hidden=true;
      $('bingRows').replaceChildren();
    }
  }
  lock(true,!!op);
  message('status',op==='refresh'?'正在同步 '+sites[site]+' 的搜索表现…':
    op==='settings'?'正在保存本站阈值…':op?'正在验证并更新设置…':'正在读取 '+sites[site]+' 的搜索表现…');
  try{
    let result,notice='';
    if(bing){
      const saved=await bingRequest(site,op,values);
      result=saved.report;notice=saved.note;
    }else{
      const options={cache:'no-store',redirect:'error'};
      if(op)Object.assign(options,{method:'POST',headers:{'Content-Type':'application/json','X-ExportCRM':'1'},
        body:JSON.stringify({site,op,settings:values})});
      const response=await fetch('/api/gsc-alerts'+(op?'':'?site='+site),options);
      result=await response.json();
      if(!response.ok||result.error)throw Error(result.error||'无法获取搜索数据，请重试。');
      if(result.site!==site||!result.settings||!Object.hasOwn(modes,result.mode))throw Error('站点或数据不匹配，请重新加载。');
    }
    if(run!==version||site!==getSite())return;
    screenResults(result);
    data=result;
    if(bing)configureBing();
    else{
      $('mode').textContent=sites[site]+' · '+modes[result.mode];
      $('refresh').hidden=result.mode!=='cloud';
    }
    const time=new Date(result.updated);
    $('updated').textContent=result.updated&&Number.isFinite(time.getTime())?
      '最近更新 '+time.toLocaleString('zh-CN',{hour12:false})+'（本地时间）':'暂无更新时间';
    if(op==='settings')settings(false);
    message('status',notice||(op==='settings'?'已保存 '+sites[site]+' 的预警阈值。':''));
    page=0;render();
    if(bing)schedulePoll();
    else document.dispatchEvent(new CustomEvent('gsc:loaded',{detail:data}));
  }catch(e){
    if(run!==version||site!==getSite())return;
    const failure=e instanceof SyntaxError||e instanceof TypeError?'无法读取响应，请重新登录或稍后重试。':e.message;
    message('status',failure+(op?' 当前仍显示上次读取的数据。':''),true);
  }finally{if(run===version)lock(false,false);}
}
$('site').onchange=()=>{
  kind='all';$('search').value='';page=0;
  if(bing){
    $('bingKey').value=$('bingSearch').value='';
    $('bingRows').replaceChildren();reportPage=0;
  }else document.dispatchEvent(new CustomEvent('gsc:site',{detail:getSite()}));
  load();
};
for(const b of $('periods').children)b.onclick=()=>{days=b.dataset.days;page=0;render();};
for(const b of $('categories').children)b.onclick=()=>{kind=b.dataset.kind;page=0;render();};
$('search').oninput=()=>{page=0;render();};
$('clearFilters').onclick=()=>{kind='all';$('search').value='';page=0;render();};
$('prev').onclick=()=>{page--;render();};
$('next').onclick=()=>{page++;render();};
$('reload').onclick=()=>load();
$('refresh').onclick=()=>{if(data?.site===getSite()&&(bing?data.connected&&data.url:data.mode==='cloud'))load('refresh');};
$('settingsToggle').onclick=()=>settings($('settingsPanel').hidden);
$('cancelSettings').onclick=()=>settings(false);
$('settings').onsubmit=e=>{
  e.preventDefault();
  if(!data||data.site!==getSite()||$('saveSettings').disabled||!e.target.reportValidity())return;
  const values=Object.fromEntries([...$('thresholds').elements].filter(input=>!input.disabled).map(input=>[input.name,input.valueAsNumber]));
  load('settings',values);
};
function schedulePoll(){
  clearTimeout(poll);
  if(!data?.busy||document.hidden)return;
  poll=setTimeout(()=>{
    if($('bingKey').value||document.activeElement===$('bingKey'))schedulePoll();
    else load();
  },20000);
}
$(bing?'bingEngine':'googleEngine').setAttribute('aria-current','page');
if(bing){
  $('pages').hidden=$('queries').hidden=true;
  $('openGsc').textContent='打开 Bing 站长工具 ↗';
  $('categories').querySelector('[data-kind=drop]').firstChild.nodeValue='下降与抓取 ';
  $('bingSetup').open=location.hash==='#bingSetup';
  $('indexSetup').open=location.hash==='#indexSetup';
  $('bingSetup').ontoggle=()=>{
    if(!$('bingSetup').open)$('bingKey').value='';
    links();
  };
  $('indexSetup').ontoggle=links;
  for(const name of ['crawlDrop','errorRise']){
    const field=$('settings').elements[name];
    field.disabled=field.parentElement.hidden=false;
  }
  for(const button of $('bingTabs').children)button.onclick=()=>{
    reportPage=0;$('bingSearch').value='';panel=button.dataset.bingTab;render();
  };
  $('bingSearch').oninput=()=>{reportPage=0;renderReport();};
  $('bingPrev').onclick=()=>{reportPage--;renderReport();};
  $('bingNext').onclick=()=>{reportPage++;renderReport();};
  $('bingForm').onsubmit=e=>{
    e.preventDefault();
    const input=$('bingKey'),key=input.value.trim();input.value='';
    if(!key){message('status','请输入有效的 Bing API Key。',true);input.focus();return;}
    load('connect',key);
  };
  $('bingDisconnect').onclick=()=>{
    if(confirm('断开后，三个站点均会停止 Bing 自动同步，并移除工作台保存的密钥。保留已同步数据、设置和绑定。不会撤销微软账号的密钥，也不影响 Google 或 IndexNow。'))load('disconnect');
  };
  $('indexDownload').onclick=()=>{
    if(!data?.indexNow?.key||data.site!==getSite())return;
    const a=document.createElement('a'),key=data.indexNow.key;
    a.download=key+'.txt';a.href=URL.createObjectURL(new Blob([key],{type:'text/plain'}));a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),1000);
  };
  for(const op of ['indexPrepare','indexEnable','indexDisable','indexRetry'])$(op).onclick=()=>{
    if(op==='indexDisable'&&!confirm('停用 '+sites[getSite()]+' 的 IndexNow 自动通知，并清除本站待提交和失败的通知？已发出的通知无法撤回。'))return;
    load(op);
  };
  document.addEventListener('visibilitychange',schedulePoll);
  window.addEventListener('pagehide',()=>{$('bingKey').value='';clearTimeout(poll)});
}else window.gscAlerts={getSite,reload:()=>load()};
load();
})();
