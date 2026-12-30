'use strict';
const $ = id => document.getElementById(id);
const sites = {orbit:window.tdBrands?.orbit?.name||'Orbit', meadow:window.tdBrands?.meadow?.name||'Meadow', beacon:window.tdBrands?.beacon?.name||'Beacon'};
const statuses = {todo: '待处理', doing: '进行中', done: '已完成'};
const kinds = {manual: '手动添加', review: '定期复盘', alert: '异常提醒'};
const fmt = n => n.toLocaleString('en-US');
const rate = (c,i) => i > 0 ? (100*c/i).toFixed(2)+'%' : '—';
let state, selected, editing, poll, saving = false, days = 7;
let endDate='', earlier=[];
const metricsBySite=new Map();
const compareSites=new Set();
const initial=new URLSearchParams(location.search);
const initialSite=initial.get('site')?.toLowerCase();
let focused=Object.hasOwn(sites,initialSite)?initialSite:'';
let engine=['bing','compare'].includes(initial.get('engine'))?initial.get('engine'):'google';
let bing, bingIndex=new Map(), bingRequest, bingFailed=false, syncingBing=false, bingPoll;
const activeSite=()=>location.hash==='#data'?$('tableSite').value:focused;
const bingLink=(id,section='')=>'/gsc-alerts?site='+id+'&engine=bing'+section;
const bingDay=(id,d)=>bingIndex.get(id+d);
const onBoth=(id,d)=>daily.get(id+d)?.source==='GSC'&&bingIndex.has(id+d);
function dashboardUrl(site,detail=''){
  const query=new URLSearchParams();
  if(site)query.set('site',site);
  if(detail)query.set('detail',detail);
  if(engine!=='google')query.set('engine',engine);
  return '/'+(query.size?'?'+query:'');
}
function setFocus(site) {
  focused=site;
  $('panelSite').value=site;
  $('siteFilter').value=site;
  if(site)$('tableSite').value=site;
  history.replaceState(null,'',dashboardUrl(site)+location.hash);
  render();
}
const shift=(iso,n)=>new Date(Date.parse(iso)+86400000*n).toISOString().slice(0,10);
let dates = [], daily = new Map(), rangeRows = [];
const day = (site,d) => (engine==='bing'?bingIndex:daily).get(site + d);
function node(tag, text, cls) {
  const el = document.createElement(tag);
  if (text != null) el.textContent = text;
  if (cls) el.className = cls;
  return el;
}
function notice(message, error=false) {
  $('notice').textContent = message;
  $('notice').hidden = !message;
  $('notice').classList.toggle('error', error);
}
async function request(url, options) {
  const r = await fetch(url, {cache:'no-store',redirect:'error',...options});
  const isJSON = r.headers.get('content-type')?.includes('application/json');
  const result = isJSON ? await r.json() : await r.text();
  if (!r.ok) throw new Error(result.error || '操作失败，请确认登录状态后重试。');
  if(!isJSON&&!url.startsWith('/api/brief/')&&!url.startsWith('/api/site-brief?'))throw Error('无法读取云端响应，请重新登录。');
  return result;
}
// The alerts strip and the search panel share one read, even on a direct Bing link.
window.tdBingHome=(force=false)=>{
  if(!force&&bingRequest)return bingRequest;
  const read=request('/api/bing/home').then(data=>{
    if(!Array.isArray(data.daily)||!data.sync||typeof data.connected!=='boolean')throw Error();
    if(read!==bingRequest)return bingRequest;
    bing=data;
    bingIndex=new Map(data.daily.map(r=>[r.site+r.date,r]));
    bingFailed=false;
    clearTimeout(bingPoll);
    if(Object.values(data.sync).some(s=>s.busy))bingPoll=setTimeout(()=>{
      if(!document.hidden)window.tdBingHome(true).catch(()=>{});
    },65000);
    if(force)window.dispatchEvent(new CustomEvent('bing-home',{detail:data}));
    return data;
  }).catch(err=>{
    if(read===bingRequest)bingFailed=true;
    throw err;
  }).finally(()=>{
    if(read===bingRequest&&engine!=='google')render();
  });
  bingRequest=read;
  return read;
};
async function syncBing(){
  if(syncingBing||!bing?.connected)return;
  const site=activeSite();
  syncingBing=true;setBusy();
  try{
    const result=await request('/api/bing',{method:'POST',headers:{'Content-Type':'application/json','X-ExportCRM':'1'},
      body:JSON.stringify({op:'refresh',...(site?{site}:{})})});
    notice(result.message||'Bing 已加入同步队列。');
    await window.tdBingHome(true);
  }catch(e){notice(e.message||'请稍后重新加载 Bing 数据。',true);}
  finally{syncingBing=false;setBusy();}
}
function setBusy() {
  const other=engine!=='google',id=activeSite();
  const pending=other?syncingBing||(id?bing?.sync[id]?.busy:Object.values(bing?.sync||{}).some(s=>s.busy)):state?.busy;
  const unavailable=other?!bing?.connected||bingFailed||id&&!bing.sync[id]?.url:!state?.authorized;
  $('sync').disabled = saving || !state || !!pending || !!unavailable;
  $('sync').querySelector('span').textContent = pending?'同步中…':other?'同步 Bing':'同步三站';
  $('sync').title=other?'同步 '+(sites[id]||'三站')+' 的 Bing 数据':'同步三站 Google 数据';
  $('sync').setAttribute('aria-label',other?$('sync').title:'同步三站');
  for (const id of ['saveTask','backup','toggleDone','file']) $(id).disabled = saving;
  $('importBtn').disabled=saving||!$('importSummary').dataset.valid;
}
async function refresh() {
  clearTimeout(poll);
  try {
    state = await request('/api/state',{priority:'high'});
    daily = new Map(state.daily.map(r => [r.site + r.date, r]));
    $('app').hidden = false;
    render();
    if (state.busy) poll = setTimeout(refresh, 3000);
    setBusy();
    return true;
  } catch {
    notice('未能刷新云端数据，请重新打开工作台。', true);
  }
}
async function post(name, payload={}, dialog) {
  if (saving) return;
  saving = true;
  setBusy();
  clearTimeout(poll);
  const form = payload instanceof FormData;
  const headers = {'X-ExportCRM': '1'};
  if (!form) headers['Content-Type'] = 'application/json';
  if (dialog) dialog.querySelector('.error').textContent = '';
  if (name === 'sync') {
    $('sync').querySelector('span').textContent = '同步中…';
    notice('正在同步三个站点，请稍候。');
  }
  try {
    const result = await request('/api/' + name, {method:'POST', headers, body:form ? payload : JSON.stringify(payload)});
    dialog?.close();
    if (name === 'task' && dialog) {
      $('taskSearch').value='';
      if ($('siteFilter').value) $('siteFilter').value = payload.site;
      if ($('statusFilter').value === 'open' && payload.status === 'done') {
        $('statusFilter').value = 'done';
      } else if (!['open',''].includes($('statusFilter').value)) {
        $('statusFilter').value = payload.status;
      }
      selected = payload.id ?? result.id;
    }
    notice(result.message);
  } catch (e) {
    if (dialog?.open) dialog.querySelector('.error').textContent = e.message;
    else notice(e.message, true);
  } finally {
    saving = false;
    await refresh();
    setBusy();
  }
}
function render() {
  if (!state) return;
  const isData = location.hash === '#data';
  $('manager').hidden = !isData;
  const detail=new URLSearchParams(location.search).get('detail');
  if (isData && !focused && Object.hasOwn(sites,detail)) $('tableSite').value=detail;
  if (!isData && detail) history.replaceState(null,'',dashboardUrl(focused));
  $('panelSite').hidden=isData;
  const active=activeSite(),compare=engine==='compare';
  $('app').dataset.engine=engine;
  for(const b of $('engines').children)b.setAttribute('aria-pressed',b.dataset.engine===engine);
  $('scaleLabel').textContent=compare?'实线 Google · 虚线 Bing':focused?'虚线为上期':'独立刻度 · 虚线为本站上期';
  $('bingTools').hidden=engine==='google';
  if(engine!=='google'){
    if(!bingRequest)window.tdBingHome().catch(()=>{});
    $('bingLink').href=bingLink(active||'orbit',bing?.connected?'':'#bingSetup');
    $('bingLink').textContent=bing?.connected?'Bing 数据与设置 ↗':'接入 Bing API Key ↗';
    $('retryBing').hidden=!bingFailed;
    $('bingStatus').textContent=bingFailed?'未能更新 Bing 数据，请重新加载。':!bing?'正在读取 Bing 数据…':
      !bing.connected?(bing.daily.length?'Bing 已断开，仅显示上次同步的历史数据。':'尚未接入 Bing。接入后可查看已验证站点的搜索和收录数据。'):
      compare?'仅对比同一站点、同一天都有记录的 GSC 和 Bing 数据，不含手动导入。':'Bing Webmaster Tools · 收录数量以最近一次抓取统计为准。';
  }
  setBusy();
  window.dispatchEvent(new Event('panel-site'));
  $('siteFilter').hidden=!!focused;
  $('business').hidden=isData||focused==='beacon';
  $('workflow').classList.toggle('tasks-only',!!focused);
  $('salesBrand').href='/crm'+(active&&active!=='beacon'?'?site='+active:'');
  $('overview').hidden = isData;
  $('heading').textContent = isData ? '数据管理' : '搜索表现';
  const series=engine==='google'?state.daily:bing?.daily||[];
  rangeRows=active?series.filter(row=>row.site===active):series;
  // Use the most recent common day when the two sources publish at different times.
  const last=endDate||(compare&&rangeRows.findLast(r=>onBoth(r.site,r.date))?.date)||rangeRows.at(-1)?.date;
  dates=last ? Array.from({length:days},(_,i)=>shift(last,i+1-days)) : [];
  earlier=dates.map(d=>shift(d,-days));
  const shortDate=d=>d.replaceAll('-','.');
  const tail=d=>shortDate(d.slice(last.slice(0,4)===dates[0].slice(0,4)?5:0));
  $('period').textContent=last ? shortDate(dates[0])+(days>1?' – '+tail(last):'') : '自选日期';
  $('custom').title='自选日期';
  const sameYear=last && earlier[0].slice(0,4)===last.slice(0,4);
  const prevDate=d=>sameYear?d.slice(5):d;
  $('baseline').textContent=compare?'按可比日期汇总':last?'与 '+prevDate(earlier[0])+(days===1?'':' 至 '+prevDate(earlier.at(-1)))+' 对比':'等待首次同步';
  $('baseline').title=last&&!compare?earlier[0]+' 至 '+earlier.at(-1):'';
  $('custom').disabled=!rangeRows.length;
  $('custom').setAttribute('aria-pressed',!!endDate);
  document.querySelectorAll('.ranges [data-days]').forEach(b=>b.setAttribute('aria-pressed',!endDate && +b.dataset.days===days));
  const warnings = [];
  if (engine!=='bing'&&!state.authorized) warnings.push(compare?'尚未配置 Google 只读授权。':'尚未配置 Google 只读授权，可先导入 CSV。');
  if (engine!=='bing'&&!state.scheduled) warnings.push('尚未启用定时同步。');
  const sources=engine==='google'?['Google']:engine==='bing'?['Bing']:['Google','Bing'];
  for (const [id,name] of Object.entries(sites)) {
    if (!isData && focused && id!==focused) continue;
    for(const source of sources){
      const info=source==='Google'?state.sync[id]:bing?.sync[id];
      if(source==='Bing'&&!bing?.connected)continue;
      if(info?.error)warnings.push(name+' '+source+' · '+(source==='Bing'?info.error:'同步失败，仅显示云端记录。'));
      else if(info?.last_success&&info.last_success.slice(0,10)<shift(today(),-1))warnings.push(name+' '+source+' 自 '+info.last_success.slice(0,10)+' 后未更新。');
    }
  }
  $('warning').hidden = !warnings.length;
  $('warning').replaceChildren(node('span',warnings.join(' ')));
  if (!isData) {
    const link = node('a','查看数据管理');
    link.href = '#data';
    $('warning').append(link);
    const empty=engine!=='google'&&!bing?.daily.length;
    $('cards').hidden=$('baseline').parentElement.hidden=empty;
    if(!empty)drawCards();
    else{
      $('cards').replaceChildren();
      if(bing?.connected&&!bingFailed)$('bingStatus').textContent='已接入 Bing，暂无每日搜索数据。';
    }
    if(salesSite!==focused)drawSales();
    showTasks();
  } else {
    showData();
  }
}

function identity(id) {
  return node('span',sites[id],'site-name '+id);
}

// Each plot owns its scale. An absent day breaks the line.
function drawPlot(plot,id,rows,metric,previous) {
  const metricLabel=metric==='clicks'?'点击':'曝光';
  const compare=engine==='compare';
  plot.setAttribute('aria-label',sites[id]+(compare?' Google 与 Bing':'')+' 每日'+metricLabel+'，左右键查看每日数值');
  const max=Math.max(1,...rows.map(r=>r?.[metric]||0),...previous.map(r=>r?.[metric]||0));
  const scale=10**Math.floor(Math.log10(max/3));
  const step=Math.max(1,Math.ceil(max/(3*scale))*scale);
  const ticks=Math.ceil(max/step);
  const peak=ticks*step;
  const svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  const width=Math.max(160,plot.clientWidth-40);
  const height=parseFloat(getComputedStyle(plot).gridTemplateRows)||130;
  svg.setAttribute('viewBox','0 0 '+width+' '+height);
  svg.setAttribute('preserveAspectRatio','none');
  svg.setAttribute('aria-hidden','true');
  const add=(tag,attrs)=>{
    const el=document.createElementNS(svg.namespaceURI,tag);
    for(const [key,v] of Object.entries(attrs)) el.setAttribute(key,v);
    svg.append(el);return el;
  };
  const x=i=>days===1?width/2:5+(width-10)*i/(days-1);
  const y=value=>height-6-(height-12)*value/peak;
  const axis=node('div',null,'plot-y'), labels=node('div',null,'plot-x');
  for(let i=0;i<=ticks;i++){
    const value=peak-step*i;
    axis.append(node('span',fmt(value)));
    add('path',{d:'M0 '+y(value)+'H'+width,class:i===ticks?'floor':'rule'});
  }
  const labelCount=Math.min(dates.length,plot.clientWidth<430?4:7);
  for(let i=0;i<labelCount;i++){
    const j=labelCount===1?0:Math.round((days-1)*i/(labelCount-1));
    const tick=node('span',dates[j].slice(5).replace('-','/'));
    tick.style.left=(x(j)*100/width)+'%';
    labels.append(tick);
  }
  plot.replaceChildren();
  plot.onkeydown=plot.onblur=null;
  if(!rows.some(Boolean)){
    plot.append(node('p',compare?'所选日期没有可比记录':'本站在所选日期没有记录','empty-plot'));return;
  }
  function line(values,style) {
    let path='';
    values.forEach((r,i)=>{
      if(r)path+=(values[i-1]?'L':'M')+x(i).toFixed(2)+' '+y(r[metric]).toFixed(2);
    });
    add('path',{d:path,class:style+' '+id});
  }
  if(previous.length){
    line(previous,'prior');
    previous.forEach((r,i)=>{
      if(r&&!previous[i-1]&&!previous[i+1])add('circle',{cx:x(i),cy:y(r[metric]),r:5,class:'prior-dot'});
    });
  }
  line(rows,'series');
  rows.forEach((r,i)=>{
    if(r && (days<=14||(!rows[i-1]&&!rows[i+1]))) add('circle',{cx:x(i),cy:y(r[metric]),r:3.3,class:'sample '+id});
  });
  const guide=add('line',{class:'guide',y1:0,y2:height-4,visibility:'hidden'});
  const tip=node('div',null,'readout');
  tip.hidden=true; tip.setAttribute('aria-live','polite');
  let pos=days-1;
  function focus(i){
    pos=Math.min(days-1,Math.max(0,i));
    guide.setAttribute('x1',x(pos));guide.setAttribute('x2',x(pos));guide.setAttribute('visibility','visible');
    tip.classList.toggle('at-start',pos>=(days-1)*0.5);
    tip.hidden=false;
    tip.replaceChildren(node('b',(compare?dates[pos]:sites[id])+' · '+metricLabel));
    function valueRow(day,value,style){
      const row=node('div',null,style);
      row.append(node('span',day),node('strong',value?fmt(value[metric]):'无记录'));
      tip.append(row);
    }
    valueRow(compare?'Google':dates[pos],rows[pos],'now');
    if(previous.length)valueRow(compare?'Bing':earlier[pos],previous[pos],'then');
  }
  function hide(){tip.hidden=true;guide.setAttribute('visibility','hidden');}
  svg.onpointermove=svg.onpointerdown=e=>{
    const bounds=svg.getBoundingClientRect();
    if(e.type==='pointerdown')plot.focus({preventScroll:true});
    focus(Math.round(((e.clientX-bounds.left)*width/bounds.width-5)/(width-10)*(days-1)));
  };
  svg.onpointerleave=e=>{ if(e.pointerType!=='touch')hide(); };
  plot.onblur=hide;
  plot.onkeydown=e=>{
    if(!['ArrowLeft','ArrowRight','Escape'].includes(e.key))return;
    e.preventDefault();
    if(e.key==='Escape')hide();else focus(pos+(e.key==='ArrowRight'?1:-1));
  };
  plot.append(axis,svg,labels,tip);
}
function totals(rows) {
  const clicks=rows.reduce((n,r)=>n+r.clicks,0), impressions=rows.reduce((n,r)=>n+r.impressions,0);
  return [impressions,clicks,impressions?100*clicks/impressions:null];
}
function change(value,previous,index) {
  if (value==null||previous==null) return node('span','—','delta');
  const d=value-previous;
  let amount;
  if(index===2) amount=Math.abs(d).toFixed(2);
  else if(index===0 && previous>0) {
    const percent=100*Math.abs(d)/previous;
    amount=percent<0.05?'<0.1%':percent.toFixed(1)+'%';
  }
  else amount=fmt(Math.abs(d));
  const flat=index===2?Math.abs(d)<0.005:d===0;
  const delta=node('span',flat?'持平':(d>0?'↑ ':'↓ ')+amount,'delta '+(flat?'':d>0?'rise':'fall'));
  if(index===2 && !flat) {
    delta.append(node('span',' 个百分点','unit-full'),node('span',' pp','unit-short'));
  }
  delta.title='上期 '+(index===2?previous.toFixed(2)+'%（变化单位为百分点）':fmt(previous));
  return delta;
}
let cardsWidth=0;
new ResizeObserver(()=>{
  if($('cards').clientWidth&&$('cards').clientWidth!==cardsWidth)drawCards();
}).observe($('cards'));
function drawCards() {
  cardsWidth=$('cards').clientWidth;
  $('cards').replaceChildren();
  $('cards').classList.toggle('single',!!focused);
  for(const id of focused?[focused]:Object.keys(sites)) {
    const compare=engine==='compare';
    const rows=dates.map(d=>compare&&!onBoth(id,d)?null:day(id,d)), actual=rows.filter(Boolean);
    const old=compare?dates.map(d=>onBoth(id,d)?bingDay(id,d):null):earlier.map(d=>day(id,d)).filter(Boolean);
    const complete=actual.length===days && old.length===days;
    const values=totals(actual), prior=totals(old.filter(Boolean));
    const panel=$('sitePanel').content.firstElementChild.cloneNode(true);
    panel.classList.add(id);
    panel.dataset.site=id;
    panel.setAttribute('aria-label',sites[id]);
    panel.querySelector('h2').append(identity(id));
    panel.querySelector('.metricTabs').setAttribute('aria-label',sites[id]+' 趋势指标');
    const metrics=panel.querySelector('.metrics');
    if(compare){
      metrics.className='engine-totals';
      for(const text of ['平台','曝光','点击','点击率'])metrics.append(node('small',text));
      for(const [label,stats] of [['Google',values],['Bing',prior]]){
        metrics.append(node('span',label));
        for(const v of [fmt(stats[0]),fmt(stats[1]),rate(stats[1],stats[0])])metrics.append(node('b',actual.length?v:'—'));
      }
      metrics.append(node('small','可比日期 '+actual.length+'/'+days+' 天',complete?'coverage':'coverage warn'));
    }else for(const [i,label] of ['曝光','点击','点击率'].entries()) {
      const cell=node('div');
      const value=i===2?rate(values[1],values[0]):fmt(values[i]);
      cell.append(node('small',label),node('b',actual.length?value:'—'));
      if(complete) cell.append(change(values[i],prior[i],i));
      metrics.append(cell);
    }
    if(!compare&&!complete)metrics.append(node('small',actual.length<days?'本期记录 '+actual.length+'/'+days+' 天，暂停对比':'上期记录不足，暂停对比','incomplete'));
    const info=(engine==='google'?state:bing)?.sync[id]||{};
    const stamp=panel.querySelector('.site-sync');
    if(compare){
      const latest=series=>series.findLast(r=>r.site===id&&r.source!=='CSV')?.date.slice(5)||'—';
      stamp.textContent='截至 · Google '+latest(state.daily)+' / Bing '+latest(bing.daily);
    }else stamp.textContent=info.error?'同步异常':(info.last_success?'同步于 '+info.last_success.slice(5,16):'尚未同步');
    stamp.classList.toggle('warn',!!info.error);
    const link=panel.querySelector('.details-link');
    link.title='查看 '+sites[id]+' 逐日明细';
    const review=panel.querySelector('.site-review');
    review.hidden=engine!=='google';
    review.disabled=!dates.length;
    review.onclick=async()=>{
      const query=new URLSearchParams({site:id,start:dates[0],end:dates.at(-1)});
      review.disabled=true;
      try{
        const text=await request('/api/site-brief?'+query);
        if(!review.isConnected)return;
        openBrief(sites[id]+' 搜索复盘',text,id+'-'+query.get('start')+'-'+query.get('end'),
                  '只使用本站云端搜索数据，不含邮件和客户资料。修改仅用于本次复制或下载。');
      }catch(e){notice(e.message,true);}
      finally{review.disabled=false;}
    };
    const keywords=panel.querySelector('.keyword-link'),pages=panel.querySelector('.pages-link');
    keywords.href=engine==='bing'?bingLink(id,'#queries'):'/seo?site='+id+'&tool=queries';
    pages.href=engine==='google'?'/seo?site='+id+'&tool=pages':bingLink(id,compare?'#queries':'#pages');
    if(compare){
      keywords.textContent='Google 搜索词';
      pages.textContent='Bing 搜索词';
    }else if(engine==='bing'){
      const index=node('a','已收录 '+(Number.isSafeInteger(info.inIndex)?fmt(info.inIndex)+' 页':'—'),'text-link');
      index.href=bingLink(id,'#crawl');
      index.title='收录与抓取'+(info.crawlDate?' · '+info.crawlDate:'');
      keywords.before(index);
    }
    link.onclick=()=>{
      $('tableSite').value=id;
      if(!focused) history.replaceState(null,'',dashboardUrl('',id));
    };
    const previous=panel.querySelector('.previous');
    previous.parentElement.hidden=compare;
    previous.disabled=!complete;
    previous.checked=complete&&compareSites.has(id);
    previous.setAttribute('aria-label',sites[id]+' 对比上期');
    previous.parentElement.title=complete?'用虚线显示本站前一个等长周期':'两期都有完整数据后可对比';
    previous.onchange=()=>{
      if(previous.checked) compareSites.add(id);
      else compareSites.delete(id);
      choose(metricsBySite.get(id));
    };
    const tabs=panel.querySelectorAll('[data-metric]');
    function choose(metric) {
      metricsBySite.set(id,metric);
      for(const button of tabs)button.setAttribute('aria-pressed',button.dataset.metric===metric);
      drawPlot(panel.querySelector('.trendPlot'),id,rows,metric,compare||previous.checked?old:[]);
    }
    for(const button of tabs)button.onclick=()=>choose(button.dataset.metric);
    $('cards').append(panel);
    choose(metricsBySite.get(id)||'impressions');
  }
}
function today() {
  const now = new Date();
  return new Date(now - now.getTimezoneOffset()*60000).toISOString().slice(0,10);
}
const task = () => state.tasks.find(t => t.id === selected);
function showTasks() {
  const site = focused || $('siteFilter').value, status = $('statusFilter').value;
  const now=today(),q=$('taskSearch').value.trim().toLowerCase();
  const list=state.tasks.filter(t=>{
    if (site && t.site!==site) return false;
    if (q && ![t.title,t.note,t.evidence,t.action].some(v=>(v||'').toLowerCase().includes(q))) return false;
    if (status==='due') return t.status!=='done' && t.due && t.due<=now;
    return !status || (status==='open'?t.status!=='done':t.status===status);
  });
  list.sort((a,b) => (a.status==='done')-(b.status==='done')
    || (a.due||'9999-12-31').localeCompare(b.due||'9999-12-31')
    || (b.kind==='alert')-(a.kind==='alert'));
  if (!list.some(t => t.id===selected)) selected = list[0]?.id;
  $('tasks').after($('detail'));
  $('tasks').replaceChildren();
  $('count').textContent = list.length+' 条';
  $('detail').hidden = !list.length;
  $('tasks').hidden = !list.length;
  $('empty').hidden = !!list.length;
  const overdue = t => t.status !== 'done' && t.due && t.due < now;
  for (const t of list) {
    const b = node('button',null,'task '+t.site);
    b.dataset.id = t.id;
    const due=overdue(t)?'已逾期':t.due===now && t.status!=='done'?'今天到期':statuses[t.status];
    b.setAttribute('aria-controls','detail');
    b.append(node('span',sites[t.site],'task-site'),node('strong',t.title),
      node('span',due,'state '+(overdue(t)?'overdue':t.status)),$('art').content.cloneNode(true));
    b.onclick = () => {
      if (selected===t.id && !$('detail').hidden) {
        b.setAttribute('aria-expanded','false');
        b.setAttribute('aria-pressed','false');
        $('detail').hidden=true;
        return;
      }
      selected = t.id;
      showDetail();
      if (matchMedia('(max-width:720px)').matches) $('detail').scrollIntoView({block:'nearest'});
    };
    $('tasks').append(b);
  }
  if (list.length) showDetail();
}
function showDetail() {
  $('detail').hidden=false;
  const t = task();
  const list=$('tasks');
  for(const el of list.querySelectorAll('.task')){
    const active=+el.dataset.id===selected;
    el.setAttribute('aria-pressed',active);
    el.setAttribute('aria-expanded',active);
    if(active) el.after($('detail'));
  }
  $('who').textContent = sites[t.site];
  $('who').className = 'sr-only';
  $('kind').textContent = kinds[t.kind];
  $('when').textContent = t.due ? t.due+' 截止' : '未设期限';
  $('headline').textContent = t.title;
  for (const [id,value] of [['evidence',t.evidence],['action',t.action],['memo',t.note]]) {
    $(id).textContent = value || '';
    $(id).hidden = $(id).previousElementSibling.hidden = !value;
  }
  $('toggleDone').querySelector('span').textContent = t.status === 'done' ? '重新打开' : '标记完成';
}
function detailRows(site){
  const result=[];
  for(const date of dates.slice().reverse()){
    const google=daily.get(site+date);
    const row=(r,source)=>result.push([date,sites[site],...(r?[fmt(r.impressions),fmt(r.clicks),rate(r.clicks,r.impressions)]:['—','—','—']),source]);
    if(engine==='google')row(google,google?.source||'—');
    if(engine==='compare')row(google?.source==='GSC'?google:null,'Google');
    if(engine!=='google')row(bingDay(site,date),'Bing');
  }
  return result;
}
function showData() {
  const site=$('tableSite').value;
  const google=engine==='google',compare=engine==='compare';
  const connections=[];
  if(engine!=='bing')connections.push(state.authorized?'Google 已授权':'Google 未授权');
  if(!google)connections.push(bing?.connected?'Bing 已接入':'Bing 未接入');
  if(google)connections.push(state.scheduled?'已设置定时任务':'手动同步');
  $('connections').textContent=connections.join(' · ');
  $('lastBackup').textContent = state.last_backup ? '上次备份　'+state.last_backup : '暂无备份';
  $('sources').replaceChildren();
  for (const [id,name] of Object.entries(sites)) {
    const group = node('button',null,id);
    group.type='button';
    group.setAttribute('aria-pressed',id===site);
    group.onclick=()=>setFocus(id);
    group.append(identity(id));
    for(const [label,data] of [['Google',state],['Bing',bing]]){
      if(!compare&&engine!==label.toLowerCase())continue;
      const info=data?.sync[id]||{};
      const last=data?.daily.findLast(r=>r.site===id&&(!compare||r.source!=='CSV'));
      group.append(node('span',label+(last?' 截至 '+last.date:' 暂无数据')),
        node('small',info.last_success?'上次成功　'+info.last_success:'暂无同步成功记录'));
      if(info.error)group.append(node('span','上次尝试 '+(info.last_attempt||'')+'　'+info.error,'warn'));
    }
    $('sources').append(group);
  }
  $('openImport').hidden=$('exportAll').hidden=$('exportSite').hidden=!google;
  $('exportRange').hidden=!google||!dates.length;
  $('exportEngines').hidden=google||!dates.length;
  if(google){
    $('exportSite').href='/api/export.csv?site='+site;
    if (dates.length) $('exportRange').href='/api/export.csv?'+new URLSearchParams({site,start:dates[0],end:dates.at(-1)});
  }else $('exportEngines').textContent=compare?'导出对比 CSV':'导出 Bing CSV';
  $('tableHint').textContent=compare?'同日分行列出两端原始数据。缺少任一来源时，该日不计入首页对比。':
    google?'缺失日期用横线表示。打包下载会生成三个独立 CSV，每个文件只包含一个站点的历史数据。':'缺失日期用横线表示，仅导出当前站点选定日期的 Bing 记录。';
  const tbody = $('table').tBodies[0];
  tbody.replaceChildren();
  for(const cells of detailRows(site)){
    const tr=tbody.insertRow();
    for(const value of cells)tr.insertCell().textContent=value;
  }
  if (!dates.length) {
    const cell = tbody.insertRow().insertCell();
    cell.colSpan = 6;
    cell.textContent = google?'暂无数据，请同步或导入 CSV。':'本站尚无 Bing 数据。';
  }
}
$('exportEngines').onclick=()=>{
  if(engine==='google'||!dates.length)return;
  const site=$('tableSite').value,rows=[['统计日期','站点','曝光','点击','点击率','来源']];
  if(engine==='compare')rows[0].push('计入对比');
  for(const cells of detailRows(site)){
    if(engine==='compare')cells.push(onBoth(site,cells[0])?'是':'否');
    rows.push(cells);
  }
  const csv=rows.map(row=>row.map(v=>v==='—'?'':v.replaceAll(',','')).join(',')).join('\r\n');
  const link=node('a');link.download=site+'-'+engine+'-'+dates[0]+'-'+dates.at(-1)+'.csv';
  link.href=URL.createObjectURL(new Blob(['\ufeff',csv],{type:'text/csv;charset=utf-8'}));
  link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000);
};
function edit(t) {
  editing = t;
  $('editorTitle').textContent = t ? '编辑待办' : '新建待办';
  $('taskSite').value = t?.site || $('siteFilter').value || 'orbit';
  $('taskSite').disabled = !!focused || (!!t && t.kind !== 'manual');
  $('title').value = t?.title || '';
  $('note').value = t?.note || '';
  $('due').value = t?.due || '';
  $('status').value = t?.status || 'todo';
  $('editor').querySelector('.error').textContent = '';
  $('editor').showModal();
  $('title').focus();
}
$('taskForm').onsubmit = e => {
  e.preventDefault();
  const site=$('taskSite').value;
  if(editing && editing.site!==site && !confirm('确认把待办从 '+sites[editing.site]+' 移到 '+sites[site]+'？'))return;
  post('task',{id:editing?.id,revision:editing?.revision??0,original_site:editing?.site,site,title:$('title').value.trim(),
    note:$('note').value,due:$('due').value,status:$('status').value},$('editor'));
};
$('toggleDone').onclick = () => {
  const {id,revision,site,title,note,due,status} = task();
  post('task',{id,revision,site,original_site:site,title,note,due,status:status==='done' ? 'todo' : 'done'});
};
function openBrief(title,text,file,hint) {
  $('briefTitle').textContent=title;
  $('briefHint').textContent=hint;
  $('text').value=text;
  $('copyStatus').textContent='';
  $('download').dataset.file=file;
  if(!$('brief').open)$('brief').showModal();
  $('text').setSelectionRange(0,0);
  $('text').scrollTop=0;
}
$('openBrief').onclick = async () => {
  const id = selected;
  try {
    const text = await request('/api/brief/'+id);
    if (id !== selected) return;
    openBrief('任务简报',text,'brief-'+id,
      '不包含待办备注。请核对标题和内容，删除敏感信息后再分享。修改仅用于本次复制或下载。');
  } catch (e) { notice(e.message,true); }
};
$('copy').onclick = async () => {
  try {
    await navigator.clipboard.writeText($('text').value);
    $('copyStatus').textContent = '已复制到本机剪贴板。';
  } catch {
    $('text').select();
    $('copyStatus').textContent = '已选中全文，请手动复制。';
  }
};
$('download').onclick = () => {
  const link = node('a');
  link.href = URL.createObjectURL(new Blob([$('text').value],{type:'text/markdown;charset=utf-8'}));
  link.download = 'ExportCRM-'+$('download').dataset.file+'.md';
  link.click();
  setTimeout(()=>URL.revokeObjectURL(link.href),3000);
};
$('openImport').onclick = () => {
  $('importForm').reset();
  $('importSite').value=$('tableSite').value;
  $('importSummary').textContent='';
  delete $('importSummary').dataset.valid;
  $('importBtn').disabled=true;
  $('importer').querySelector('.error').textContent = '';
  $('importer').showModal();
};
let previewId=0,importReview=null;
$('importer').onclose=()=>{++previewId;importReview=null;};
$('importSite').onchange=$('file').onchange = async () => {
  const id=++previewId,site=$('importSite').value;
  importReview=null;
  const file=$('file').files[0];
  const error=$('importer').querySelector('.error');
  error.textContent='';
  delete $('importSummary').dataset.valid;
  $('importBtn').disabled=true;
  $('importSummary').textContent=file?'正在核对数据…':'';
  if (!file) return;
  try {
    const info=await request('/api/import?preview=1',{method:'POST',headers:{'X-ExportCRM':'1'},body:new FormData($('importForm'))});
    if (id!==previewId || file!==$('file').files[0]) return;
    if(site!==$('importSite').value||!info.token||!Array.isArray(info.sites)||info.sites.length!==1||info.sites[0]!==site)
      throw Error('预览与所选站点不一致，请重新选择文件。');
    importReview={site,file,token:info.token};
    $('importSummary').textContent=info.sites.map(id=>sites[id]).join('、')+' · '+info.start+' 至 '+info.end+
      '\n新增 '+info.added+' 行，覆盖 '+info.replaced+' 行，保持不变 '+info.unchanged+' 行。';
    $('importSummary').dataset.valid='1';
    $('importBtn').disabled=saving;
  } catch(e) {
    if (id!==previewId || file!==$('file').files[0]) return;
    $('importSummary').textContent='';
    error.textContent=e.message;
  }
};
$('importForm').onsubmit = e => {
  e.preventDefault();
  if ($('importBtn').disabled||!importReview||importReview.file!==$('file').files[0]||importReview.site!==$('importSite').value)return;
  const payload=new FormData(e.target);
  payload.set('token',importReview.token);
  post('import',payload,$('importer'));
};
$('newTask').onclick = () => edit();
$('editTask').onclick = () => edit(task());
$('backup').onclick = () => post('backup');
$('sync').onclick = () => engine==='google'?post('sync'):syncBing();
$('retryBing').onclick=()=>window.tdBingHome(true).catch(()=>{});
for(const b of $('engines').children)b.onclick=()=>{
  engine=b.dataset.engine;
  history.replaceState(null,'',dashboardUrl(focused,new URLSearchParams(location.search).get('detail'))+location.hash);
  render();
};
$('siteFilter').onchange = $('statusFilter').onchange = $('taskSearch').oninput = showTasks;
$('tableSite').onchange=()=>setFocus($('tableSite').value);
$('panelSite').onchange=()=>setFocus($('panelSite').value);
for (const select of ['siteFilter','tableSite','taskSite','panelSite']) {
  for (const [id,name] of Object.entries(sites)) $(select).add(new Option(name,id));
}
$('panelSite').value=$('siteFilter').value=focused;
if(focused)$('tableSite').value=focused;
document.querySelectorAll('.ranges [data-days]').forEach(b=>b.onclick = () => {
  endDate='';
  days = +b.dataset.days;
  render();
});
$('custom').onclick=()=>{
  const first=rangeRows[0].date, last=rangeRows.at(-1).date;
  $('availableDays').textContent='现有记录　'+first+' 至 '+last;
  for (const id of ['rangeStart','rangeEnd']) {
    $(id).min=first; $(id).max=last;
  }
  const clamp=d=>d<first?first:d>last?last:d;
  $('rangeStart').value=clamp(dates[0]);
  $('rangeEnd').value=clamp(dates.at(-1));
  $('calendarDialog').querySelector('.error').textContent='';
  $('calendarDialog').showModal();
};
$('rangeForm').onsubmit=e=>{
  e.preventDefault();
  const first=$('rangeStart').value,last=$('rangeEnd').value;
  const length=1+(Date.parse(last)-Date.parse(first))/86400000;
  if (!Number.isInteger(length)||length<1||length>366) {
    $('calendarDialog').querySelector('.error').textContent='结束日期不能早于开始日期，单次可查看 1 至 366 天。';
    return;
  }
  endDate=last; days=length;
  $('calendarDialog').close();render();
};
document.querySelectorAll('.close').forEach(b=>b.onclick = () => b.closest('dialog').close());
window.addEventListener('hashchange',()=>{ render(); window.scrollTo(0,0); });
let salesRequest=0,salesSite;
$('moreSales').onclick=()=>{
  const open=$('sales').classList.toggle('expanded');
  $('moreSales').setAttribute('aria-expanded',String(open));
  $('moreSales').textContent=open?'收起明细':'展开明细';
};
$('refreshSales').onclick=()=>drawSales();
async function monthlySales(id,seq,group,metric,summary){
  const data=await summary;
  if(seq!==salesRequest||data?.site!==id||data.month!==businessDay().slice(0,7))return;
  const row=node('div',null,'monthly-sales'),base='/operations?site='+id+'&view=';
  const yuan=value=>value==null?'—':'¥'+String(value).replace(/\B(?=(\d{3})+(?!\d))/g,',');
  row.append(
    metric('本月销售额',yuan(data.sales),base+'overview','本月已登记订单，折合人民币'),
    metric('本月成交单',data.orders,base+'orders','本月已登记订单数'),
    metric('已核算毛利',yuan(data.profit),base+'finance','本月已核算 '+data.covered+' / '+data.orders+' 单，未填成本不计入毛利'),
    metric('待补录',data.pending,base+'orders&filter=pending','全部已成交但未登记的订单',true)
  );
  if(data.covered<data.orders)row.children[2].firstChild.append(' · '+data.covered+'/'+data.orders);
  group.append(row);
}
async function drawSales() {
  const seq=++salesRequest;
  const sales=$('sales');
  const selectedSite=focused;
  $('workTitle').textContent='今日业务';
  if(salesSite!==selectedSite)sales.replaceChildren();
  salesSite=selectedSite;
  $('salesHint').hidden=true;
  if(selectedSite==='beacon'){
    sales.removeAttribute('aria-busy');
    $('refreshSales').disabled=false;
    return;
  }
  $('refreshSales').disabled=true;
  sales.setAttribute('aria-busy','true');
  try {
    const ids=selectedSite?[selectedSite]:['orbit','meadow'];
    const summaries=new Map(ids.map(id=>[id,request('/api/operations?site='+id+'&summary=1').catch(()=>null)]));
    const data=await request('/api/sales-overview'+(selectedSite?'?focus='+selectedSite:''));
    if(seq!==salesRequest)return;
    const groups=document.createDocumentFragment();
    for(const id of ids){
      const row=data[id], group=node('section',null,'sales-group '+id);
      const title=node('div',null,'between');
      title.append(identity(id),node('small',row.failed?'邮箱同步异常':row.last_mail?'邮箱同步于 '+row.last_mail.slice(5,16):'邮箱未同步',row.failed?'warn':''));
      function metric(label,count,href,hint,warning=false){
        const link=node('a');
        link.href=href;
        link.title=hint;
        const amount=count==null?'连接':fmt(count);
        link.setAttribute('aria-label',sites[id]+' · '+label+' '+amount+' · '+hint);
        link.append(node('small',label),node('b',amount,warning&&count?'warn':''));
        return link;
      }
      const now=row.followup_split.today,late=row.followup_split.late;
      const links=node('div',null,'work-primary');
      const mailFor=period=>'/followups?site='+id+'&time='+period;
      const crmFor=period=>'/followups?site='+id+'&crm='+period+'#crm-dates';
      const crm=Number.isInteger(row.crm_today)&&Number.isInteger(row.crm_late);
      links.append(
        crm?metric('CRM 到期',row.crm_today+row.crm_late,crmFor('due'),'客户与询盘 · 今天 '+row.crm_today+' 条，逾期 '+row.crm_late+' 条',true):
          metric('到期询盘',row.due,'/crm?site='+id+'&view=due','今天到期和已逾期的询盘',true),
        metric(crm?'今日邮件':'今日跟进',now.editor+now.customer,mailFor('today'),'统计当天需跟进的邮件'),
        metric(crm?'逾期邮件':'逾期跟进',late.editor+late.customer,mailFor('late'),'未完成的逾期邮件',true),
        metric('发送待核',row.queue.attention,'/campaigns?site='+id+'&view=attention#queue','需要核对的发信计划',true)
      );
      const detail=node('div',null,'work-more');
      if(crm)detail.append(
        metric('今日 · CRM',row.crm_today,crmFor('today'),'今天到期的客户与询盘'),
        metric('逾期 · CRM',row.crm_late,crmFor('late'),'未完成的逾期客户与询盘')
      );
      const inbox=metric('收件',row.inbox,'/mail?site='+id,'本品牌收件箱索引');
      if(row.unread && !row.failed && row.inbox!=null){
        const unread=node('span',fmt(row.unread)+' 未读','unread-total');
        unread.title='近 30 天云端索引';
        inbox.append(unread);
      }
      detail.append(
        metric('在办询盘',row.active,'/crm?site='+id+'&view=kanban','打开商机看板'),
        inbox,
        metric('开发名单',row.prospect_count,'/prospects?site='+id,'本品牌全部已导入联系人'),
        metric('待发邮件',row.queue.queued,'/campaigns?site='+id+'&view=pending#queue','已确认计划中的待发邮件')
      );
      for(const [period,label] of [['today','今日'],['late','逾期']]){
        const counts=row.followup_split[period];
        detail.append(
          metric(label+' · 编辑',counts.editor,mailFor(period)+'&purpose=editor',label+'的外链投稿'),
          metric(label+' · 客户',counts.customer,mailFor(period)+'&purpose=sales',label+'的询盘与客户开发')
        );
      }
      group.append(title,links,detail);
      if(row.reviewMail){
        const review=node('a',fmt(row.reviewMail)+' 封新来信待核对 →','review-mail');
        review.href='/crm?site='+id+'&view=register&panel=review';
        group.append(review);
      }
      monthlySales(id,seq,group,metric,summaries.get(id));
      groups.append(group);
    }
    sales.replaceChildren(groups);
  } catch {
    if(seq===salesRequest){
      $('salesHint').textContent=sales.childElementCount?'刷新失败，仍显示上次读取的业务数据。':'业务数据暂不可用，请点击刷新重试。';
      $('salesHint').hidden=false;
    }
  } finally {
    if(seq===salesRequest){
      sales.removeAttribute('aria-busy');
      $('refreshSales').disabled=false;
    }
  }
}
const businessDay=()=>new Date(Date.now()+8*3600000).toISOString().slice(0,10);
let salesDay=businessDay();
refresh().then(loaded => { if (loaded) notice(''); });
// Let the browser issue the primary data request first, without waiting for its response.
requestAnimationFrame(()=>{
  if(location.hash!=='#data'&&salesSite!==focused)drawSales();
});
function refreshSalesDates(){
  if(document.hidden||!state||location.hash==='#data')return;
  salesDay=businessDay();
  drawSales();
}
function resumeDashboard(){
  refreshSalesDates();
  if(!document.hidden&&engine!=='google')window.tdBingHome(true).catch(()=>{});
}
document.addEventListener('visibilitychange',resumeDashboard);
window.addEventListener('pageshow',e=>{if(e.persisted)resumeDashboard();});
setInterval(()=>{
  if(salesDay!==businessDay())refreshSalesDates();
},60000);
