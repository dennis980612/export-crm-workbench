'use strict';
const $=id=>document.getElementById(id);
const limit=500, pageSize=50, selected=new Set();
const eligible=new Set();
const statusLabels={ready:'待联系',contacted:'已有往来',queued:'已排程',sent:'服务器已接受',unknown:'待核实',blocked:'不再联系',other:'不可选'};
const previewLabels={rows:'新增',multiple:'多邮箱',existing:'名单已有',duplicate:'表内重复',invalid:'无效'};
let records=[], filtered=[], page=0, only=false, busy=false;
let previousFilters;
let draft=null, tab='rows', previewPage=0;
$('site').value=new URLSearchParams(location.search).get('site')==='meadow'?'meadow':'orbit';
function node(tag,text,cls=''){
  const el=document.createElement(tag);
  el.textContent=text;
  el.className=cls;
  return el;
}
function notice(text='',error=false){
  $('notice').textContent=text;
  $('notice').hidden=!text;
  $('notice').classList.toggle('error',error);
}
function issue(text=''){
  $('error').textContent=text;
  $('error').hidden=!text;
}
async function api(url,payload){
  const options=payload?{method:'POST',headers:{'Content-Type':'application/json','X-ExportCRM':'1'},body:JSON.stringify(payload)}:{cache:'no-store'};
  const response=await fetch(url,options);
  const data=await response.json();
  if(!response.ok)throw new Error(data.error||'操作失败，请重新核对。');
  return data;
}
function state(reason){
  if(!reason)return 'ready';
  if(/不再联系|退订|退信/.test(reason))return 'blocked';
  if(reason.includes('排程'))return 'queued';
  if(reason.includes('已接受'))return 'sent';
  if(reason.includes('待核实'))return 'unknown';
  if(/往来|已联系/.test(reason))return 'contacted';
  return 'other';
}
function selection(){
  // At most 500 selected IDs, even when the filtered list contains 10,000 contacts.
  let checked=0;
  for(const id of selected)if(eligible.has(id))checked++;
  const all=$('selectAll');
  all.checked=!!eligible.size && checked===eligible.size;
  all.indeterminate=checked>0&&!all.checked;
  const outside=selected.size-checked;
  all.disabled=busy||!eligible.size||outside+eligible.size>limit;
  all.title=outside+eligible.size>limit?'超过 500 人，请使用「选择本页」或按顺序追加。':'';
  const remaining=Math.min(eligible.size-checked,limit-selected.size);
  $('eligible').textContent='筛选内已选 '+checked+' / '+eligible.size+' 人'+(remaining?' · 还可选 '+remaining+' 人':'');
  $('batchPick').hidden=only;
  $('pickCount').disabled=$('pickMore').disabled=busy||!remaining;
  $('pickCount').max=remaining||1;
  if(remaining&&$('pickCount').valueAsNumber>remaining)$('pickCount').value=remaining;
  $('outside').hidden=busy||!outside;
  $('outsideCount').textContent='筛选外已选 '+outside+' 人，写信时会一并带入。';
  $('selectedCount').textContent='已选 '+selected.size+' / '+limit;
  $('selectPage').disabled=busy||!remaining||!filtered.slice(page*pageSize,(page+1)*pageSize).some(r=>!r.reason&&!selected.has(r.id));
  $('compose').disabled=$('clear').disabled=busy||!selected.size;
  $('selectedOnly').disabled=busy||(!selected.size&&!only);
  $('selectedOnly').setAttribute('aria-pressed',only);
  $('selectedOnly').textContent=only?'返回名单':'仅看已选';
}
function render(){
  const q=$('search').value.trim().toLowerCase(),status=$('status').value;
  const segment=$('segment').value;
  filtered=records.filter(r=>(!only||selected.has(r.id))&&(!status||state(r.reason)===status)
    && (!segment||segment==='none'&&!r.segment||segment==='group:'+r.segment)
    && (!q||[r.name,r.company,r.email,r.note,r.segment].some(value=>value?.toLowerCase().includes(q))));
  eligible.clear();
  for(const row of filtered)if(!row.reason)eligible.add(row.id);
  drawPage();
}
function drawPage(){
  $('exportList').disabled=busy||!filtered.length;
  const total=Math.ceil(filtered.length/pageSize);
  page=Math.min(page,Math.max(0,total-1));
  $('count').textContent=filtered.length+' / '+records.length+' 人';
  $('pages').hidden=total<=1;
  $('pageInfo').textContent=(page+1)+' / '+total+' 页';
  $('prev').disabled=!page;
  $('next').disabled=page>=total-1;
  const fragment=document.createDocumentFragment();
  for(const row of filtered.slice(page*pageSize,(page+1)*pageSize)){
    const tr=node('tr',''),box=node('input','');
    box.type='checkbox';box.checked=selected.has(row.id);box.disabled=!!row.reason||busy;
    box.setAttribute('aria-label','选择 '+row.email);
    box.onchange=()=>{
      if(box.checked&&selected.size>=limit){
        box.checked=false;notice('一次最多选择 500 人。',true);return;
      }
      if(box.checked)selected.add(row.id);else selected.delete(row.id);
      if(only)render();else selection();
    };
    tr.insertCell().append(box);
    const person=tr.insertCell();
    const edit=node('button',row.name||row.email,'person-link');
    edit.title='编辑资料';edit.disabled=busy;edit.onclick=()=>editContact(row);
    person.append(edit);
    if(row.name)person.append(node('small',row.email));
    const company=tr.insertCell();
    company.textContent=row.company||'—';
    if(row.segment)company.append(node('small',row.segment,'group-name'));
    const statusCell=tr.insertCell(),code=state(row.reason);
    statusCell.append(node('span',statusLabels[code],code));
    if(row.reason)statusCell.title=row.reason;
    if(code==='other'||code==='contacted'||/退订|退信/.test(row.reason))statusCell.append(node('small',row.reason));
    tr.insertCell().textContent=(row.created||'').slice(0,10);
    const action=tr.insertCell();
    if(code!=='blocked'){
      const button=node('button','不再联系','block');
      button.disabled=busy;
      button.onclick=()=>block(row);
      action.append(button);
    }
    fragment.append(tr);
  }
  $('rows').replaceChildren(fragment);
  $('empty').hidden=!!filtered.length||busy;
  $('emptyTitle').textContent=records.length?'没有符合条件的联系人':'尚未导入开发名单';
  $('hint').textContent=records.length?'可清除搜索和状态筛选后重试。':'可以直接粘贴 Excel 表格或上传 CSV，无需先配置邮箱。';
  $('emptyAction').textContent=records.length?'清除筛选':'导入名单';
  $('emptyAction').onclick=records.length?reset:openImport;
  selection();
}
function reset(){
  page=0;only=false;
  $('search').value=$('status').value=$('segment').value='';
  render();
}
function setBusy(value){
  busy=value;
  $('site').disabled=$('openImport').disabled=value;
  render();
}
async function load(note='',group=''){
  const site=$('site').value;
  const importing=location.hash==='#import';
  history.replaceState(null,'','/prospects?site='+site);
  $('outreach').href='/outreach?site='+site+'&kind=prospect';
  $('campaigns').href='/campaigns?site='+site;
  records=[];
  setBusy(true);notice('正在读取云端名单…');
  try{
    const result=await api('/api/prospects?site='+site);
    if(result.site!==site||!Array.isArray(result.rows))throw Error('品牌或名单数据不匹配。');
    records=result.rows;
    const saved=group?'group:'+group:$('segment').value;
    const groups=[...new Set(records.map(r=>r.segment).filter(Boolean))].sort((a,b)=>a.localeCompare(b));
    $('groups').replaceChildren(...groups.map(g=>new Option(g,g)));
    $('segment').replaceChildren(new Option('全部分组',''),new Option('未分组','none'),...groups.map(g=>new Option(g,'group:'+g)));
    if([...$('segment').options].some(o=>o.value===saved))$('segment').value=saved;
    const valid=new Set(records.filter(r=>!r.reason).map(r=>r.id));
    for(const id of selected)if(!valid.has(id))selected.delete(id);
    notice(note);
    if(importing && $('importDialog'))openImport();
  }catch(e){selected.clear();notice((note?note+' ':'')+'名单读取失败，请刷新页面。',true);}
  finally{setBusy(false)}
}
async function block(row){
  if(busy||!confirm('将 '+row.email+' 在两个品牌中标为不再联系？其待发送任务将跳过。已提交的邮件无法撤回。'))return;
  setBusy(true);
  try{
    await api('/api/campaigns/action',{site:$('site').value,action:'block',email:row.email});
    selected.delete(row.id);
    await load('已将 '+row.email+' 标为不再联系。');
  }catch(e){notice(e.message,true);setBusy(false)}
}
function choose(rows,on,count=Infinity){
  let skipped=0;
  for(const row of rows){
    if(row.reason||selected.has(row.id)===on)continue;
    if(!on)selected.delete(row.id);
    else if(selected.size<limit){
      selected.add(row.id);
      if(--count===0)break;
    }else skipped++;
  }
  if(skipped)notice('最多选择 500 人，本页另有 '+skipped+' 人未选中。',true);
  if(only)render();else drawPage();
}
$('selectAll').onchange=()=>choose(filtered,$('selectAll').checked);
$('selectPage').onclick=()=>choose(filtered.slice(page*pageSize,(page+1)*pageSize),true);
$('pickMore').onclick=()=>{
  if(!$('pickCount').reportValidity())return;
  choose(filtered,true,$('pickCount').valueAsNumber);
};
$('dropOutside').onclick=()=>{
  for(const id of selected)if(!eligible.has(id))selected.delete(id);
  selection();
};
$('selectedOnly').onclick=()=>{
  if(!only){
    previousFilters={page,q:$('search').value,status:$('status').value,segment:$('segment').value};
    page=0;$('search').value=$('status').value=$('segment').value='';
  }else{
    page=previousFilters.page;
    $('search').value=previousFilters.q;
    $('status').value=previousFilters.status;
    $('segment').value=previousFilters.segment;
  }
  only=!only;render();
  document.querySelector('.ledger').scrollTop=0;
};
$('clear').onclick=()=>{selected.clear();if(only)$('selectedOnly').click();else drawPage()};
$('site').addEventListener('change',event=>{
  const current=new URLSearchParams(location.search).get('site');
  if(selected.size&&current!==$('site').value&&!confirm('切换品牌会清空已选的 '+selected.size+' 位联系人，确认切换？')){
    $('site').value=current;
    event.stopImmediatePropagation();
  }
},true);
$('site').onchange=()=>{selected.clear();reset();load()};
$('search').oninput=$('segment').onchange=$('status').onchange=()=>{page=0;render();document.querySelector('.ledger').scrollTop=0};
function navigate(delta){
  page+=delta;drawPage();document.querySelector('.ledger').scrollTop=0;
  if(matchMedia('(max-width:800px)').matches)document.querySelector('.filters').scrollIntoView();
}
$('prev').onclick=()=>navigate(-1);
$('next').onclick=()=>navigate(1);
let handingOff=false;
$('compose').onclick=()=>{
  if(!selected.size||selected.size>limit||busy)return;
  if(!$('outside').hidden&&!confirm($('outsideCount').textContent+'确认带入全部 '+selected.size+' 人？'))return;
  const site=$('site').value;
  try{
    sessionStorage.setItem('prospects:'+site,JSON.stringify([...selected]));
    handingOff=true;
    location.href='/campaigns?site='+site+'&selected=1';
  }catch{handingOff=false;notice('浏览器无法保存本次选择，请允许本地会话存储。',true);}
};
$('template').onclick=()=>{
  const a=document.createElement('a');
  a.download='ExportCRM-'+$('site').value+'-prospects.csv';
  a.href=URL.createObjectURL(new Blob(['\ufeff邮箱,姓名,公司\r\n'],{type:'text/csv;charset=utf-8'}));
  a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000);
};
if($('getTemplate'))$('getTemplate').onclick=$('template').onclick;
function downloadCSV(name,rows){
  function field(value){
    let s=String(value??'');
    if(/^\s*[=+@-]/.test(s)||/^[\t\n\r]/.test(s))s="'"+s;
    return '"'+s.replaceAll('"','""')+'"';
  }
  const csv=rows.map(row=>row.map(field).join(',')).join('\r\n')+'\r\n';
  const a=document.createElement('a');
  a.href=URL.createObjectURL(new Blob(['\ufeff',csv],{type:'text/csv;charset=utf-8'}));
  a.download='ExportCRM-'+$('site').value+'-'+name+'.csv';
  a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000);
}
$('exportList').onclick=()=>downloadCSV('contacts',[
  ['邮箱','姓名','公司','分组','联系状态','说明','导入日期','内部备注'],
  ...filtered.map(r=>[r.email,r.name,r.company,r.segment,statusLabels[state(r.reason)],r.reason,r.created,r.note])
]);
function editContact(row){
  $('contactAddress').textContent=row.email;
  $('contactName').value=row.name;$('contactCompany').value=row.company;
  $('contactGroup').value=row.segment;$('contactNote').value=row.note;
  const fields=['contactName','contactCompany','contactGroup','contactNote'];
  const initial=fields.map(id=>$(id).value);
  profileChanged=()=>fields.some((id,i)=>$(id).value!==initial[i]);
  $('profileError').hidden=true;
  $('profile').onsubmit=async event=>{
    event.preventDefault();
    if($('saveProfile').disabled)return;
    $('closeProfile').disabled=$('saveProfile').disabled=true;
    try{
      const result=await api('/api/prospects/update',{site:$('site').value,id:row.id,email:row.email,revision:row.revision,
        name:$('contactName').value,company:$('contactCompany').value,segment:$('contactGroup').value,note:$('contactNote').value});
      $('contactDialog').close();
      await load(result.message);
    }catch(e){$('profileError').hidden=false;$('profileError').textContent=e.message;}
    finally{$('closeProfile').disabled=$('saveProfile').disabled=false;}
  };
  $('contactDialog').showModal();
}
let profileChanged=()=>false;
$('closeProfile').onclick=()=>{
  if(!profileChanged()||confirm('放弃未保存的联系人资料？'))$('contactDialog').close();
};
$('contactDialog').oncancel=e=>{
  e.preventDefault();
  if(!$('saveProfile').disabled)$('closeProfile').click();
};
let choices={},choiceRows=[];
$('saveIssues').onclick=()=>{
  if(!draft?.token)return;
  const issues=[...draft.multiple,...draft.existing,...draft.duplicate,...draft.invalid].sort((a,b)=>a.line-b.line);
  downloadCSV('skipped',[['行号','邮箱','跳过原因'],...issues.map(r=>[r.line,r.email,r.reason])]);
};
function invalidate(){
  draft=null;
  $('previewArea').hidden=$('confirmImport').disabled=true;
  $('confirmImport').textContent='确认导入';
  issue();
}
function resetChoices(){
  choices={};choiceRows=[];
  invalidate();
}
function resetMapping(){
  resetChoices();
  $('mapping').hidden=true;
  $('mapToggle').textContent='手动匹配列';
  $('mapToggle').setAttribute('aria-expanded','false');
  for(const select of $('mapping').querySelectorAll('select'))select.replaceChildren();
}
function openImport(){
  resetMapping();
  $('keepDetails').checked=true;
  $('file').value=$('paste').value=$('batchGroup').value='';
  $('encoding').textContent='UTF-8 或 GB18030';
  $('importTitle').textContent='导入开发名单 · '+$('site').selectedOptions[0].text;
  $('importDialog').showModal();
  $('importDialog').querySelector('.import-scroll').scrollTop=0;
}
function lockImport(value){
  for(const key of ['preview','file','paste','closeImport','mapToggle','mapping','batchGroup','keepDetails'])$(key).disabled=value;
  $('previewArea').inert=value;
  $('reviewChoices').disabled=value;
  $('confirmImport').disabled=value||!draft?.token||!draft.rows.length;
}
$('importDialog').addEventListener('focusin',e=>{
  if(e.target.matches('#paste,#batchGroup'))e.target.scrollIntoView({block:'center'});
});
$('openImport').onclick=openImport;
window.addEventListener('hashchange',()=>{
  if(location.hash!=='#import'||busy||document.querySelector('dialog[open]'))return;
  history.replaceState(null,'',location.pathname+location.search);
  openImport();
});
const importChanged=()=>$('paste').value.trim()||$('batchGroup').value.trim();
$('closeImport').onclick=()=>{
  if(!importChanged()||confirm('放弃本次尚未导入的名单和分组？'))$('importDialog').close();
};
$('importDialog').oncancel=e=>{
  e.preventDefault();
  if(!$('preview').disabled)$('closeImport').click();
};
$('importDialog').onclose=()=>{
  resetChoices();$('paste').value=$('file').value='';
  $('previewRows').replaceChildren();
};
$('paste').oninput=resetMapping;
$('batchGroup').oninput=invalidate;
$('keepDetails').onchange=invalidate;
$('mapping').onchange=resetChoices;
const columnIds={email:'colEmail',name:'colName',company:'colCompany'};
async function showMapping(){
  resetChoices();
  const result=await api('/api/prospects/columns',{site:$('site').value,text:$('paste').value});
  $('hasHeader').checked=result.header;
  for(const [key,id] of Object.entries(columnIds)){
    const select=$(id);
    select.replaceChildren(new Option(key==='email'?'请选择':'不导入',''));
    result.fields.forEach((field,i)=>select.add(new Option((i+1)+' · '+(field||'空列'),i)));
    select.value=result.suggested[key]??'';
  }
  $('mapping').hidden=false;
  $('mapToggle').textContent='恢复自动匹配';
  $('mapToggle').setAttribute('aria-expanded','true');
  $('mapping').scrollIntoView({block:'start'});
}
$('mapToggle').onclick=async()=>{
  if(!$('mapping').hidden)return resetMapping();
  lockImport(true);
  try{await showMapping();}
  catch(e){issue(e.message);}
  finally{lockImport(false);}
};
function mapping(){
  if($('mapping').hidden)return null;
  const selected={header:$('hasHeader').checked};
  for(const [key,id] of Object.entries(columnIds))selected[key]=$(id).value===''?null:Number($(id).value);
  return selected;
}
$('file').onchange=async()=>{
  const file=$('file').files[0];if(!file)return;
  const invalid=message=>{
    $('file').value='';
    issue(message+($('paste').value?' 原名单仍保留，确认导入将使用原名单。':''));
    $('error').scrollIntoView({block:'nearest'});
  };
  if(file.size>2*1024*1024)return invalid('文件超过 2 MB，请拆分后导入。');
  lockImport(true);
  try{
    const bytes=await file.arrayBuffer();
    let encoding='utf-8',text;
    try{text=new TextDecoder(encoding,{fatal:true}).decode(bytes)}
    catch{encoding='gb18030';text=new TextDecoder(encoding,{fatal:true}).decode(bytes)}
    if(!text.trim()||text.includes('\0'))throw Error();
    // Read-only parsing must succeed before replacing a pasted list or its approval.
    try{await api('/api/prospects/columns',{site:$('site').value,text});}
    catch(e){return invalid(e.message);}
    resetMapping();
    $('encoding').textContent=encoding.toUpperCase();
    $('paste').value=text;
  }catch{invalid('无法读取名单，请将文件另存为 UTF-8 或 GB18030 编码的 CSV。')}
  finally{lockImport(false)}
};
function choiceStatus(){
  const dirty=!draft.token;
  $('choiceLine').hidden=!dirty&&tab!=='multiple'&&!draft.multiple.length;
  $('choiceStatus').textContent=dirty?'邮箱选择已更改，请重新预览后确认。':
    draft.multiple.length?'有 '+draft.multiple.length+' 行含多个邮箱。请在「多邮箱」中选择，未选的行将跳过。':'已按你的选择重新核对，可改选或跳过。';
  $('reviewChoices').hidden=!dirty;
}
function drawPreview(){
  const multiple=tab==='multiple',valid=tab==='rows',rows=multiple?choiceRows:draft[tab];
  choiceStatus();
  for(const b of $('counts').children)b.setAttribute('aria-pressed',b.dataset.kind===tab);
  const heads=valid?['邮箱','姓名','公司']:multiple?['行号','公司','选择一个邮箱']:['行号','邮箱','跳过原因'];
  const header=node('tr','');
  for(const h of heads)header.append(node('th',h));
  $('previewHead').classList.toggle('issues',!valid);
  $('previewHead').classList.toggle('multiple',multiple);
  $('previewHead').replaceChildren(header);
  $('previewRows').replaceChildren();
  for(const row of rows.slice(previewPage*pageSize,(previewPage+1)*pageSize)){
    const tr=$('previewRows').insertRow();
    if(multiple){
      tr.insertCell().textContent=row.line;
      tr.insertCell().textContent=row.company||'—';
      const cell=tr.insertCell();
      cell.setAttribute('role','radiogroup');
      cell.setAttribute('aria-label','第 '+row.line+' 行选择邮箱');
      for(const email of [...row.candidates,'']){
        const label=node('label',''),input=node('input','');
        input.type='radio';input.name='pick-'+row.line;input.value=email;
        input.checked=(choices[row.line]||'')===email;
        label.append(input,node('span',email||'跳过此行'));
        cell.append(label);
      }
      cell.onchange=e=>{
        if(e.target.value)choices[row.line]=e.target.value;
        else delete choices[row.line];
        draft.token=null;
        $('saveIssues').hidden=$('confirmImport').disabled=true;
        $('confirmImport').textContent='确认导入';
        choiceStatus();
        e.target.closest('label').scrollIntoView({block:'nearest'});
      };
      continue;
    }
    for(const value of valid?[row.email,row.name,row.company]:[row.line,row.email,row.reason])tr.insertCell().textContent=value||'—';
    if(valid&&row.note){
      const details=node('details','');
      details.append(node('summary','内部备注'),node('div',row.note));
      tr.cells[0].append(details);
    }
  }
  const pages=Math.ceil(rows.length/pageSize);
  $('previewPages').hidden=pages<=1;
  $('previewPrev').disabled=!previewPage;
  $('previewNext').disabled=previewPage>=pages-1;
  $('previewPage').textContent=(previewPage+1)+' / '+pages;
  $('previewRows').closest('.table-wrap').scrollTop=0;
}
$('previewPrev').onclick=()=>{previewPage--;drawPreview()};
$('previewNext').onclick=()=>{previewPage++;drawPreview()};
function importInput(){
  return {site:$('site').value,text:$('paste').value,mapping:mapping(),segment:$('batchGroup').value,
          choices:{...choices},keep_details:$('keepDetails').checked};
}
$('reviewChoices').onclick=$('preview').onclick=async()=>{
  invalidate();
  const input=importInput();
  if(!input.text.trim())return issue('请先粘贴名单或选择文件。');
  lockImport(true);
  try{
    const result=await api('/api/prospects/preview',input);
    const fields=result.matched||{};
    $('matchedFields').textContent=[['邮箱',fields.email],['姓名',fields.name],['公司',fields.company]]
      .filter(([,v])=>v).map(([k,v])=>k+' ← '+v).join('　');
    draft={input,token:result.token,rows:result.rows,multiple:[],existing:[],duplicate:[],invalid:[]};
    $('saveIssues').hidden=!result.issues.length;
    for(const item of result.issues){
      const kind=['multiple','existing','duplicate'].includes(item.kind)?item.kind:'invalid';
      draft[kind].push(item);
    }
    if(!Object.keys(choices).length)choiceRows=draft.multiple;
    $('counts').replaceChildren();
    for(const [key,name] of Object.entries(previewLabels)){
      const count=key==='multiple'?choiceRows.length:draft[key].length;
      if(key==='multiple'&&!count)continue;
      const b=node('button',name+' '+count);
      b.dataset.kind=key;b.disabled=!count;
      b.onclick=()=>{tab=key;previewPage=0;drawPreview()};
      $('counts').append(b);
    }
    tab=draft.multiple.length?'multiple':Object.keys(previewLabels).find(k=>draft[k].length)||'rows';previewPage=0;
    $('previewArea').hidden=false;
    $('confirmImport').textContent='确认导入 '+draft.rows.length+' 人';
    drawPreview();
    $('previewArea').scrollIntoView({block:'start'});
  }catch(e){
    if(!input.mapping&&/表头|邮箱列|匹配列/.test(e.message)){
      try{await showMapping();}
      catch(err){return issue(err.message);}
    }
    issue(e.message);
  }
  finally{lockImport(false)}
};
$('confirmImport').onclick=async()=>{
  if(!draft?.token||!draft.rows.length||JSON.stringify(draft.input)!==JSON.stringify(importInput()))return invalidate();
  if(selected.size&&!confirm('导入后会清空当前勾选的 '+selected.size+' 位联系人，确认继续？'))return;
  lockImport(true);
  try{
    const result=await api('/api/prospects/import',{...draft.input,confirmed:true,token:draft.token});
    const group=draft.input.segment.trim();
    $('importDialog').close();selected.clear();reset();
    await load(result.message,group);
  }catch(e){invalidate();issue(e.message)}
  finally{lockImport(false)}
};
window.addEventListener('beforeunload',event=>{
  if(handingOff||!(selected.size||$('importDialog').open&&importChanged()||$('contactDialog').open&&profileChanged()))return;
  event.preventDefault();event.returnValue=true;
});
window.addEventListener('pageshow',event=>{handingOff=false;if(event.persisted)load()});
load();
