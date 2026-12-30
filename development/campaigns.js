'use strict';
const $=id=>document.getElementById(id);
const params=new URLSearchParams(location.search);
const site=params.get('site')==='meadow'?'meadow':'orbit';
const statuses={pending:'待启用',archived:'历史归档',active:'已排程',paused:'已暂停',done:'已结束',cancelled:'已取消',queued:'待发送',sending:'提交中',sent:'已接受',failed:'未发送',unknown:'待核实',skipped:'已跳过'};
let previewData,approved,revision=0,working=false;
$('site').value=site;
$('manage').href='/cloud-mail?site='+site;
$('back').href='/outreach?kind=prospect&site='+site;
$('pick').href=$('book').href='/prospects?site='+site;
$('book').hash='import';
$('editor').addEventListener('focusin',({target})=>{
  if(target.matches('textarea')&&target.getBoundingClientRect().bottom>innerHeight)
    target.scrollIntoView({block:'center'});
});
function el(tag,text,cls=''){
  const item=document.createElement(tag);item.textContent=text||'';item.className=cls;return item;
}
async function api(path,payload){
  const options=payload?{method:'POST',headers:{'Content-Type':'application/json','X-ExportCRM':'1'},body:JSON.stringify(payload)}:{};
  const response=await fetch(path.startsWith('/api/')?path:'/api/campaigns'+path,options);
  const result=await response.json();
  if(!response.ok)throw Error(result.error||'操作未完成。');
  return result;
}
function note(message='',error=false,id='notice'){
  $(id).hidden=!message;$(id).textContent=message;$(id).classList.toggle('error',error);
}
function pacing(min,max){
  return max>min?'每封随机间隔 '+min+'–'+max+' 分钟':'固定间隔 '+min+' 分钟';
}
function values(){
  const active=$('useFollow').checked;
  return {site,account:$('account').value,recipients:$('recipients').value,subject:$('subject').value,body:$('body').value,
          start:$('start').value,end:$('end').value,batch_size:+$('batchSize').value,limit:+$('limit').value,
          interval:+$('interval').value,interval_max:$('intervalMode').value==='random'?+$('intervalMax').value:null,
          follow_days:active?+$('followDays').value:0,follow_subject:active?$('followSubject').value:'',follow_body:active?$('followBody').value:''};
}
function updateInterval(){
  const random=$('intervalMode').value==='random',min=$('interval'),max=$('intervalMax');
  $('intervalTo').hidden=max.hidden=max.disabled=!random;
  min.setAttribute('aria-label',random?'最短间隔（分钟）':'固定间隔（分钟）');
  min.max=random?'1439':'1440';
  max.setCustomValidity(random&&max.value&&+max.value<=+min.value?'最长间隔应大于最短间隔。':'');
}
let savedDraft,draftRevision=0;
function protectDraft(e){
  if(JSON.stringify(values())===savedDraft)return;
  e.preventDefault();
  e.returnValue=true;
}
function follow(){
  const enabled=$('useFollow').checked;
  $('followFields').hidden=!enabled;
  for(const key of ['followSubject','followBody','followDays']){
    $(key).disabled=!enabled;
    $(key).required=enabled;
  }
}
function invalidate(){
  revision++;previewData=approved=null;
  $('proof').hidden=$('excluded').hidden=true;
  $('confirm').checked=$('confirmFollow').checked=false;
  $('schedule').disabled=true;
  note('填写完成后，请预览每位收件人的邮件。',false,'summary');
}
function allow(){
  $('schedule').disabled=working||!approved?.account||!previewData?.rows.length||!$('confirm').checked||
    (approved.follow_days>0&&!$('confirmFollow').checked);
}
function previewDays(rows){
  const dates=new Map();
  rows.forEach((row,index)=>{
    const day=row.due.slice(0,10),time=row.due.slice(11,19);
    if(!dates.has(day))dates.set(day,{index,first:time,count:0});
    const group=dates.get(day);
    group.count++;group.last=time;
  });
  $('previewDay').replaceChildren(...Array.from(dates,([date,g])=>{
    const option=new Option(date+' · '+g.count+' 人 · '+g.first+(g.count===1?'':' – '+g.last),date);
    option.dataset.index=g.index;
    return option;
  }));
  $('previewDays').hidden=dates.size<2;
}
function sample(){
  const index=$('people').selectedIndex;
  const r=previewData?.rows[index];
  if(!r)return;
  $('recipientInfo').replaceChildren(el('div',[r.name,r.company].filter(Boolean).join(' · ')),el('strong',r.email));
  const fill=s=>s.replace(/\{\{ *(name|company|email) *\}\}/g,(_,k)=>r[k]);
  $('previewDay').value=r.due.slice(0,10);
  $('prevPerson').disabled=index===0;
  $('nextPerson').disabled=index===previewData.rows.length-1;
  $('slot').textContent=(index+1)+' / '+previewData.rows.length+'　首封预计 '+r.due.slice(0,19)+
    (index&&r.delay_seconds?' · 间隔至少 '+r.delay_seconds+' 秒':'');
  $('sampleSubject').textContent=fill(approved.subject);
  $('sampleBody').textContent=fill(approved.body);
  $('second').hidden=$('approveSecond').hidden=!approved.follow_days;
  $('followWhen').textContent='第二封 · 首封实际发送 '+approved.follow_days+' 天后，未见回复才追发';
  $('secondSubject').textContent=fill(approved.follow_subject);
  $('secondBody').textContent=fill(approved.follow_body);
}
$('editor').oninput=invalidate;
$('interval').oninput=$('intervalMax').oninput=updateInterval;
$('intervalMode').onchange=()=>{invalidate();updateInterval();};
$('account').onchange=invalidate;
$('useFollow').onchange=()=>{invalidate();follow();};
$('people').onchange=sample;
function showPerson(index){
  if(!previewData?.rows[index])return;
  $('people').selectedIndex=index;
  sample();
}
$('previewDay').onchange=()=>showPerson(+$('previewDay').selectedOptions[0].dataset.index);
$('prevPerson').onclick=()=>showPerson($('people').selectedIndex-1);
$('nextPerson').onclick=()=>showPerson($('people').selectedIndex+1);
$('confirm').onchange=$('confirmFollow').onchange=allow;
$('editor').onsubmit=async e=>{
  e.preventDefault();
  invalidate();
  const ticket=revision,payload=values();
  $('preview').disabled=true;
  try{
    const result=await api('/preview',payload);
    if(ticket!==revision)return;
    approved=payload;previewData=result;
    const eligible=result.rows.length;
    note('本批首封 '+eligible+' 人，排除 '+result.issues.length+' 条。'+
         (result.deferred?'另有 '+result.deferred+' 人超出本批上限，未排程。':'')+
         (eligible?'\n'+pacing(approved.interval,approved.interval_max)+'，每日最多 '+approved.limit+' 封。\n首轮预计至 '+result.rows.at(-1).due.slice(0,19)+'。':'请核对导入名单。')+
         (approved.follow_days?'第二封仅在符合条件时安排，可能顺延首轮时间。':''),false,'summary');
    $('excluded').hidden=!result.issues.length;
    $('issueCount').textContent='查看排除原因（'+result.issues.length+'）';
    $('issues').replaceChildren(...result.issues.map(r=>el('li',(r.email||'第 '+r.line+' 行')+'　'+r.reason)));
    $('people').replaceChildren(...result.rows.map((r,i)=>new Option('第 '+(i+1)+' 位 · '+r.email,i)));
    $('proof').hidden=!eligible;
    $('submitHint').textContent=payload.account?'计划保存后仍需单独启用。将由 '+payload.account+' 逐封发送。':'当前仅供预览，请添加并同步开发邮箱。';
    if(eligible){previewDays(result.rows);sample();}
  }catch(error){if(ticket===revision)note(error.message,true,'summary');}
  finally{$('preview').disabled=false;if(ticket===revision)$('summary').scrollIntoView({block:'nearest'});}
};
$('draft').onclick=async()=>{
  const saved=values();
  $('draft').disabled=true;
  try{
    const result=await api('/draft',{...saved,revision:draftRevision});
    draftRevision=result.revision;
    savedDraft=JSON.stringify(saved);
    note(savedDraft===JSON.stringify(values())?result.message:'草稿已保存，之后的修改尚未保存。');
  }
  catch(e){note(e.message,true);}
  finally{$('draft').disabled=false;}
};

let templates=[];
function selectedTemplate(){
  return templates.find(t=>t.id===+$('templateChoice').value);
}
function templateText(){
  const {subject,body,follow_days,follow_subject,follow_body}=values();
  return {subject,body,follow_days,follow_subject,follow_body};
}
function showTemplate(){
  const saved=selectedTemplate(),content=saved||templateText();
  $('templateName').value=saved?.name||'';
  $('applyTemplate').hidden=$('deleteTemplate').hidden=$('renameTemplate').hidden=!saved;
  $('saveTemplate').classList.toggle('primary',!saved);
  $('saveTemplate').textContent=saved?'用当前信件更新':'保存新模板';
  const preview=$('templatePreview');
  preview.replaceChildren(el('small',saved?'已保存的首封':'当前编辑的首封'),
    el('h3',content.subject||'未填主题'),el('p',content.body||'请先在写信页填写正文。'));
  if(content.follow_days)preview.append(el('small','第二封 · 等待 '+content.follow_days+' 天'),
    el('h3',content.follow_subject),el('p',content.follow_body));
  note('',false,'templateNote');
}
async function library(id){
  const result=await api('/api/mail-templates?site='+site);
  templates=result.templates;
  $('templateChoice').replaceChildren(new Option('新增 · 当前编辑的信件',''),
    ...templates.map(t=>new Option(t.name,t.id)));
  $('templateChoice').value=id??templates[0]?.id??'';
  showTemplate();
}
async function openLibrary(create){
  $('openTemplates').disabled=$('newTemplate').disabled=true;
  try{
    await library(create?'':undefined);
    if(working)return;
    $('libraryTitle').textContent=$('site').selectedOptions[0].text+' · 开发信模板';
    $('library').showModal();
    if(!selectedTemplate())$('templateName').focus();
  }catch(e){note(e.message,true);}
  finally{$('openTemplates').disabled=$('newTemplate').disabled=false;}
}
async function writeTemplate(operation){
  const saved=selectedTemplate();
  const payload={site,id:saved?.id,revision:saved?.revision};
  if(operation==='create'||operation==='rename')payload.name=$('templateName').value.trim();
  if(operation==='create'||operation==='update')Object.assign(payload,templateText());
  if(operation==='update'&&!confirm('用写信页当前的信件覆盖模板「'+saved.name+'」？'))return;
  if(operation==='delete'){
    if(!confirm('删除模板「'+saved.name+'」？已保存的草稿与发送计划不受影响。'))return;
    payload.confirmed=true;
  }
  $('library').inert=true;
  try{
    const result=await api('/api/mail-templates/'+operation,payload);
    await library(operation==='delete'?'':result.id);
    note(({create:'新模板已保存。',update:'模板内容已更新。',rename:'已更改模板名称。',delete:'模板已删除。'})[operation],false,'templateNote');
  }catch(e){note(e.message,true,'templateNote');}
  finally{$('library').inert=false;}
}
$('openTemplates').onclick=()=>openLibrary(false);
$('newTemplate').onclick=()=>openLibrary(true);
$('templateChoice').onchange=showTemplate;
$('closeTemplates').onclick=()=>$('library').close();
$('library').oncancel=e=>{if($('library').inert)e.preventDefault();};
$('saveTemplate').onclick=()=>writeTemplate(selectedTemplate()?'update':'create');
$('renameTemplate').onclick=()=>writeTemplate('rename');
$('deleteTemplate').onclick=()=>writeTemplate('delete');
$('applyTemplate').onclick=()=>{
  const t=selectedTemplate();
  if(!t||working)return;
  if(['subject','body','followSubject','followBody'].some(id=>$(id).value)&&
     !confirm('用模板「'+t.name+'」替换当前编辑的首封与第二封内容？'))return;
  $('subject').value=t.subject;
  $('body').value=t.body;
  $('useFollow').checked=!!t.follow_days;
  $('followDays').value=t.follow_days||2;
  $('followSubject').value=t.follow_subject;
  $('followBody').value=t.follow_body;
  follow();invalidate();$('library').close();
  note('已应用模板「'+t.name+'」，请重新预览并确认。',false,'summary');
};
$('schedule').onclick=async()=>{
  if(working||$('schedule').disabled||!approved||!previewData)return;
  if(JSON.stringify(values())!==JSON.stringify(approved)){invalidate();return;}
  const title='为 '+approved.account+' 创建 '+previewData.rows.length+' 人的计划？启用前不会发信。';
  const when=approved.start.replace('T',' ')+' 起，每日 '+approved.end+' 结束，'+pacing(approved.interval,approved.interval_max)+'，每日上限 '+approved.limit+' 封。';
  if(!confirm(title+'\n'+when+(approved.follow_days?'\n包含 '+approved.follow_days+' 天未见回复时的第二封。':'')))return;
  working=true;allow();$('fields').disabled=$('site').disabled=true;
  try{
    const result=await api('/schedule',{...approved,confirmed:true,confirm_follow:$('confirmFollow').checked,token:previewData.token});
    savedDraft=JSON.stringify(approved);
    invalidate();
    $('queueFind').value=$('queueView').value=$('queueRound').value='';
    note(result.message,false,'feedback');
    await refresh();
    $('queue').scrollIntoView({block:'nearest'});
  }catch(e){
    invalidate();
    note(e.message+' 请先核对发送记录，再重新预览。',true,'summary');
  }
  finally{working=false;$('fields').disabled=$('site').disabled=false;allow();}
};
async function act(payload){
  if(working)return;
  working=true;
  try{
    const result=await api('/action',{site,...payload});
    invalidate();
    note(result.message,false,'feedback');
    await refresh();
  }catch(e){note(e.message,true,'feedback');}
  finally{working=false;allow();}
}
function reviewPlan(b){
  const people=b.rows.filter(r=>r.state==='queued');
  $('planTiming').textContent=site+' · '+b.account+' · '+people.length+' 人\n北京时间 '+b.start.replace('T',' ')+' 开始，每日 '+b.end_time+' 结束，'+pacing(b.spacing,b.spacing_max)+'，每日上限 '+b.daily_cap+' 封。';
  $('planMessages').replaceChildren(el('h3',b.subject),el('p',b.body));
  if(b.follow_days)$('planMessages').append(el('h3',b.follow_days+' 天后未回复时 · '+b.follow_subject),el('p',b.follow_body));
  $('planPeople').replaceChildren(...people.map(r=>el('li',[r.email,r.name,r.company,r.due].filter(Boolean).join(' · '))));
  $('readyFirst').checked=$('readySecond').checked=false;
  $('readySecondLabel').hidden=!b.follow_days;
  $('activate').disabled=true;
  $('readyFirst').onchange=$('readySecond').onchange=()=>{
    $('activate').disabled=!$('readyFirst').checked||!!b.follow_days&&!$('readySecond').checked;
  };
  $('activate').onclick=()=>{
    if($('activate').disabled)return;
    $('activation').close();
    act({action:'activate',id:b.id,count:people.length,confirmed:true,enable:true,confirm_follow:$('readySecond').checked});
  };
  $('dismissPlan').onclick=()=>$('activation').close();
  $('activation').showModal();
  $('planPreview').scrollTop=0;
}
let queueData=[];
const queueView=$('queueView'),query=$('queueFind');
if([...queueView.options].some(o=>o.value===params.get('view')))queueView.value=params.get('view');
function matching(b,r,term){
  const view=queueView.value;
  const round=$('queueRound').value;
  if(round&&(round==='follow')!==!!r.follow)return false;
  if(view==='pending'&&(!['pending','active'].includes(b.state)||r.state!=='queued'))return false;
  if(view==='attention'&&!['failed','unknown'].includes(r.state)&&!(b.state==='paused'&&['queued','sending'].includes(r.state)))return false;
  if(view&&!['pending','attention'].includes(view)&&r.state!==view)return false;
  return !term||[r.email,r.name,r.company,r.note,b.account,b.subject,b.follow_subject,b.note].some(t=>t?.toLowerCase().includes(term));
}
function target(b,r){
  const row=el('div','','target');
  const person=el('span',r.email);
  const name=[r.name,r.company].filter(Boolean).join(' · ');
  if(name)person.append(el('small',name));
  row.append(person,el('span',r.follow?'第二封':'首封'),
    el('span',(r.attempted?'提交 ':'计划 ')+(r.attempted||r.due).slice(0,19)),
    el('span',statuses[r.state],['failed','unknown'].includes(r.state)?'warn':''),el('span',r.note));
  if(['active','paused'].includes(b.state)&&r.state==='queued'&&!r.attempted){
    const btn=el('button','跳过此封','btn');
    btn.dataset.action='skip';
    btn.onclick=()=>{
      const who=r.email+' 的'+(r.follow?'第二封':'首封');
      if(confirm('跳过发给 '+who+'？'+(!r.follow&&b.follow_days?'该收件人也不会生成第二封。':'')+'其他人不受影响。'))
        act({action:'skip',id:b.id,delivery_id:r.id});
    };
    row.append(btn);
  }
  return row;
}
function draw(batches){
  queueData=batches;
  const list=document.createDocumentFragment();
  const term=query.value.trim().toLowerCase();
  const expanded=new Set([...$('queue').querySelectorAll('details[open]')].map(d=>d.dataset.id));
  let plans=0,total=0;
  for(const b of batches){
    const rows=b.rows.filter(r=>matching(b,r,term));
    if(!rows.length)continue;
    plans++;total+=rows.length;
    const box=el('article','','batch'),head=el('div','','between'),info=el('div',''),tools=el('div','','tools');
    const count=s=>rows.filter(r=>r.state===s).length;
    info.append(el('strong',b.subject+'　·　'+statuses[b.state]),el('small',b.account+'　'+b.start.replace('T',' ')+' 至每日 '+b.end_time+'　'+pacing(b.spacing,b.spacing_max)+'，每日最多 '+b.daily_cap+' 封'));
    if(b.follow_days)info.append(el('small','第二封　'+b.follow_subject+' · 未见回复等待 '+b.follow_days+' 天'));
    if(b.note)info.append(el('p',b.note,'warn'));
    if(b.state==='pending'){
      const activate=el('button','核对并启用','btn primary');
      activate.onclick=()=>reviewPlan(b);tools.append(activate);
    }
    for(const [op,text] of [['pause','暂停'],['resume','恢复'],['cancel','取消剩余']]){
      if(!['pending','active','paused'].includes(b.state)||op==='pause'&&b.state!=='active'||op==='resume'&&b.state!=='paused')continue;
      const btn=el('button',text,'btn');btn.dataset.action=op;
      btn.onclick=()=>{if(op==='pause'||confirm(text+'计划「'+b.subject+'」？'))act({action:op,id:b.id,confirmed:true});};
      tools.append(btn);
    }
    head.append(info,tools);box.append(head);
    const details=el('details',''),items=el('div','','targets');
    details.append(el('summary',['queued','sending','sent','skipped','failed','unknown','cancelled'].filter(k=>count(k)).map(k=>statuses[k]+' '+count(k)).join('　')+'　查看明细'));
    details.dataset.id=b.id;
    const more=el('button','','btn load-more');
    more.type='button';
    function loadMore(){
      const start=items.childElementCount;
      items.append(...rows.slice(start,start+50).map(r=>target(b,r)));
      const left=rows.length-items.childElementCount;
      more.hidden=!left;
      more.textContent='再显示 '+Math.min(50,left)+' 封 · 剩余 '+left+' 封';
      if(start)items.scrollTop=items.children[start].offsetTop;
    }
    more.onclick=loadMore;
    details.ontoggle=()=>{if(details.open&&!items.childElementCount)loadMore();};
    details.open=expanded.has(b.id)||!!term||queueView.value==='attention';
    details.append(items,more);box.append(details);list.append(box);
  }
  if(!plans)list.append(el('p',batches.length?'当前筛选没有匹配项。':'还没有发送计划。导入联系人和保存草稿都不会发信。'));
  $('queueCount').textContent=plans+' 份计划 · '+total+' 封';
  $('queue').replaceChildren(list);
}
queueView.onchange=()=>{
  const locationParams=new URLSearchParams(location.search);
  if(queueView.value)locationParams.set('view',queueView.value);
  else locationParams.delete('view');
  history.replaceState(null,'','/campaigns?'+locationParams+'#queue');
  draw(queueData);
};
$('queueRound').onchange=query.oninput=()=>draw(queueData);
function records(data){
  $('stopCount').textContent='不再联系名单 · '+data.stops.length;
  $('stops').replaceChildren(...data.stops.map(s=>el('li',s.email+' · '+s.created)));
  draw(data.batches);
}
async function refresh(){
  try{records(await api('?site='+site));}
  catch(e){note(e.message,true,'feedback');}
}
$('block').onclick=()=>{
  const email=prompt('输入不再联系的邮箱。两个品牌均会排除该地址，未开始的发送会跳过。');
  if(email&&confirm('将 '+email+' 列为不再联系？'))act({action:'block',email});
};
$('refresh').onclick=refresh;
// Keep the current account and sidebar in sync if the user cancels navigation.
$('site').addEventListener('change',()=>{
  const next=$('site').value;
  $('site').value=site;
  location.href='/campaigns?site='+next;
},true);
window.addEventListener('pageshow',e=>{
  if(e.persisted){
    $('site').value=site;
    invalidate();
    refresh();
  }
});
async function load(){
  const data=await api('?site='+site);
  const select=$('account');
  select.add(new Option(data.accounts.length?'选择开发邮箱':'尚未添加开发邮箱',''));
  for(const account of data.accounts)select.add(new Option(account,account));
  select.disabled=!data.accounts.length;
  $('accountHint').textContent=data.accounts.length?'只显示成功同步且已启用的客户开发邮箱。':'可先预览或保存草稿。发信前请点「管理邮箱 → 添加邮箱」，用途选「客户开发」，完成首次同步。';
  const d=new Date(Date.now()+8*3600000);d.setUTCDate(d.getUTCDate()+1);d.setUTCHours(9,0,0,0);
  $('start').value=d.toISOString().slice(0,16);
  const saved=data.draft;draftRevision=data.revision;
  if(saved){
    for(const k of ['subject','body','recipients','start','end','interval','limit'])$(k).value=saved[k]??'';
    $('batchSize').value=saved.batch_size??500;
    $('intervalMode').value=saved.interval_max>saved.interval?'random':'fixed';
    $('intervalMax').value=saved.interval_max||Math.min(1440,+$('interval').value+2);
    $('useFollow').checked=!!saved.follow_days;
    $('followDays').value=saved.follow_days||2;
    $('followSubject').value=saved.follow_subject||'';
    $('followBody').value=saved.follow_body||'';
    note('已载入本品牌上次保存的草稿，不会自动发送。');
  }
  const preferred=params.get('account')||saved?.account;
  if(data.accounts.includes(preferred))select.value=preferred;
  // Handoff parameters belong to this visit only. A reload must restore the saved draft.
  const route=new URL(location.href);
  route.searchParams.delete('account');
  route.searchParams.delete('selected');
  history.replaceState(null,'',route);
  savedDraft=JSON.stringify(values());
  if(params.get('selected')==='1'){
    $('recipients').value='';
    try{
      const key='prospects:'+site;
      const raw=sessionStorage.getItem(key);
      sessionStorage.removeItem(key);
      const ids=JSON.parse(raw||'[]');
      if(!Array.isArray(ids)||!ids.length)throw Error();
      const result=await api('/api/prospects/selected',{site,ids});
      $('recipients').value=result.text;
      note('已从开发名单带入 '+ids.length+' 位联系人，请核对正文与收件人。');
    }catch{
      note('未能带入所选名单。收件人已留空，请重新勾选或手动填写。已保存的草稿未改动。',true);
    }
  }
  updateInterval();follow();records(data);
  window.addEventListener('beforeunload',protectDraft);
  if(location.hash==='#queue')document.querySelector('.records').scrollIntoView();
  $('draft').disabled=$('fields').disabled=false;
}
load().catch(e=>note(e.message,true));
