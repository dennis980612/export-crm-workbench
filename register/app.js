'use strict';
function mountRegister(root,site,bridge){
const $=id=>root.getElementById(id);
const brands={orbit:window.tdBrands?.orbit?.name||'Orbit',meadow:window.tdBrands?.meadow?.name||'Meadow'};
const stages={inquiry:'新询盘',pending_quote:'待报价',quoted:'已报价',pending_sample:'待寄样',sampled:'已寄样',negotiating:'谈判中',order:'订单待核实',won:'已成交',lost:'已关闭',review:'待核对',supplier:'供应商',editor:'外链投稿',spam:'垃圾邮件',excluded:'非客户',waiting:'待补资料',assessing:'评审中',sample:'打样中'};
const other=stage=>['supplier','editor','spam','excluded'].includes(stage);
const allowed=stage=>Object.hasOwn(stages,stage)&&stage!=='review'&&!other(stage);
const dateText=iso=>{
  const d=new Date(iso);
  return iso&&!isNaN(d)?d.toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'}):'';
};
const company=r=>String(bridge.companyFor?.(r)??r.company??'').trim();
const companyKey=bridge.companyKey||((s)=>s.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase());
const name=r=>[company(r),r.name].filter(Boolean).join(' · ')||r.email||'身份待核对';
const amount=r=>[r.quantity,r.price].filter(Boolean).join(' · ');
const level=r=>[r.intent&&r.intent!=='待核对'?r.intent+'意向':'意向待核对',r.grade?r.grade+' 级':''].filter(Boolean).join(' · ');
const mode=r=>r.deal_id?'CRM 询盘 #'+r.deal_id:r.manual?'人工修正':'自动识别';
const displayStage=r=>r.stage==='won'&&!r.deal_id?'成交待核实':stages[r.stage]||'待核对';
const direction=s=>s==='inbox'?'客户来信':s==='sent'?'我方发信':'';
const newOption=(s,t,v)=>s.add(new Option(t,v));
const form=$('form');
const input=k=>form.elements.namedItem(k);
const tabs=Array.from($('tabs').children);
const ocrFilters=Array.from($('ocrFilters').children);
const ocrLabels={read:'已读取',review:'需核对',pending:'进行中',paused:'等额度恢复',skipped:'已跳过'};
const ocrCount=(o,k)=>k==='pending'?Math.max(0,(o?.pending||0)-(o?.paused||0)):o?.[k]||0;
let ocrFilter='total';
const pageSize=40;
let byThread=false,threadLimit=20,inTrash=false;
const entry=new URLSearchParams(location.search);
let state,filtered=[],tab=entry.get('view')==='register'&&['ocr','review'].includes(entry.get('panel'))?entry.get('panel'):'leads',page=0,row,initial,locked=false,refreshing=false,timer;
const open=()=>!!root.querySelector('dialog[open]');
function el(tag,text,cls){
  const item=document.createElement(tag);
  if(text!=null)item.textContent=text;
  if(cls)item.className=cls;
  return item;
}
function notice(text='',error=false,id='status'){
  $(id).hidden=!text;
  $(id).textContent=text;
  $(id).classList.toggle('error',error);
}
async function api(query,body){
  let response;
  try{
    response=await fetch('/api/register'+(query?'?'+new URLSearchParams(query):''),{
      cache:'no-store',redirect:'manual',credentials:'same-origin',
      ...(body?{method:'POST',headers:{'Content-Type':'application/json','X-ExportCRM':'1'},body:JSON.stringify(body)}:{})
    });
  }catch{throw Error('网络中断，请刷新后核对结果。');}
  if(response.type==='opaqueredirect'||[401,403].includes(response.status))throw Error('登录已过期或无权操作，请重新登录。');
  const data=await response.json().catch(()=>null);
  if(!response.ok||!data)throw Error(data?.error||'服务暂时不可用，请刷新核对。');
  if((query||data.site)&&data.site!==site)throw Error('返回的品牌与当前页面不符，请刷新核对。');
  return data;
}
function due(r){
  if(!r.due||other(r.stage)||['won','lost'].includes(r.stage))return '';
  return r.due<state.today?'已逾期':r.due===state.today?'今日跟进':'';
}
const views={
  leads:r=>allowed(r.stage),late:r=>due(r)==='已逾期',today:r=>due(r)==='今日跟进',
  review:r=>r.stage==='review'||r.reviewCount>0,crm:r=>!!r.crm_id&&!other(r.stage),other:r=>other(r.stage)||r.filteredCount>0,
  ocr:r=>ocrCount(r.ocr,ocrFilter)>0
};
function renderOCR(){
  const o=state.progress.ocr,active=tab==='ocr'&&!byThread&&!inTrash;
  $('openOCR').setAttribute('aria-pressed',String(active));
  $('openOCR').querySelector('b').textContent=o?.total||'';
  $('ocrPanel').hidden=!active;
  if(!active)return;
  for(const button of ocrFilters){
    const k=button.dataset.ocr,n=ocrCount(o,k);
    button.setAttribute('aria-pressed',String(k===ocrFilter));
    button.querySelector('b').textContent=n;
    button.hidden=k==='paused'&&!n&&k!==ocrFilter;
  }
  $('ocrHint').textContent='上方按邮件统计，下方按联系人汇总。打开记录核对附件原文和报价线索。'+
    (o?.paused?'免费额度恢复后会自动继续。':'');
}
function progress(){
  const p=state?.progress;
  if(!p)return;
  $('process').textContent=!p.boxes?'尚未启用询盘邮箱':p.busy?'正在整理邮件':p.pending?'后台分批识别中':p.total?'已整理当前邮件':'等待同步邮件';
  $('meter').hidden=!p.total;
  $('meter').max=p.total||1;
  $('meter').value=p.done||0;
  $('totals').textContent=p.boxes?'已识别 '+p.done+' / '+p.total+' 封　待处理 '+(p.total-p.done)+' 封'+(p.indexing?'　补读正文、附件或抄送 '+p.indexing+' 封':''):'';
  $('issues').textContent=[p.failed?'需复核 '+p.failed+' 封':'',p.issue].filter(Boolean).join(' · ');
  $('issues').hidden=!$('issues').textContent;
  $('openIssues').hidden=!p.failed;
  $('scan').disabled=locked||refreshing||!p.boxes||p.busy||!p.pending;
  $('scan').textContent=p.busy?'正在识别…':'继续识别';
}
function rowView(r,child=false){
  const tr=document.createElement('tr'),a=tr.insertCell(),b=tr.insertCell(),c=tr.insertCell(),d=tr.insertCell(),e=tr.insertCell();
  if(child)tr.className='member';
  const btn=el('button',child?r.name||r.email||'身份待核对':name(r),'link');
  btn.title='查看和核对客户详情';
  a.append(btn);
  if(r.email&&r.email!==btn.textContent)a.append(el('small',r.email));
  if(r.country||r.crm_id)a.append(el('small',[r.country,r.crm_id?'已匹配 CRM':''].filter(Boolean).join(' · ')));
  const related=threadCounts.get(r.key);
  if(related){
    const open=el('button',related+' 条需求 →','link');
    open.onclick=e=>{e.stopPropagation();showThreads(true,r.email);};
    a.append(open);
  }
  const tag=other(r.stage)?'muted':r.stage==='review'||r.stage==='won'&&!r.deal_id?'warn':r.stage;
  b.append(el('span',displayStage(r),'tag '+tag));
  if(!other(r.stage)&&!['won','lost'].includes(r.stage))b.append(el('small',level(r)));
  if(r.deal_id||r.manual)b.append(el('small',mode(r)));
  if(r.reviewCount)b.append(el('small',r.reviewCount+' 封待核对','warn'));
  if(r.filteredCount)b.append(el('small',r.filteredCount+' 封非询盘'));
  if(r.incomplete)b.append(el('small',r.incomplete+' 封需核对原件','warn'));
  c.append(el('span',r.product||r.summary||'—','clip'));
  if(amount(r))c.append(el('small',amount(r),'clip'));
  if(r.ocr?.total){
    const labels=Object.entries(ocrLabels).filter(([k])=>ocrCount(r.ocr,k)).map(([k,label])=>label+' '+ocrCount(r.ocr,k));
    const ocr=el('button','OCR · '+labels.join(' · '),'link row-ocr');
    ocr.onclick=event=>{event.stopPropagation();inspect(r,true);};
    c.append(ocr);
  }
  const label=due(r);
  const day=r.due?([label,r.due].filter(Boolean).join(' · ')):'';
  d.append(el('span',day||(!r.next?'—':''),label?'warn':''));
  if(r.next)d.append(el('small',r.next,'clip'));
  e.append(el('span',dateText(r.last)||'—'),el('small',[direction(r.direction),r.count+' 封'].filter(Boolean).join(' · ')));
  const button=el('button','删除线索','link remove-link trash-lead');
  button.onclick=event=>{event.stopPropagation();askTrash(r,'lead');};
  e.append(button);
  tr.onclick=()=>inspect(r);
  return tr;
}
const threadCounts=new Map(),wonByContact=new Map(),expanded=new Set();
let demands=[];
function demandGroups(threads){
  const groups=new Map();
  for(const t of threads){
    const linked=bridge.linked(t)||(t.deal_id?{id:t.deal_id,title:t.deal_title}:null);
    const key=linked?'deal:'+linked.id:'thread:'+t.id;
    if(!groups.has(key))groups.set(key,{linked,items:[],keys:new Set()});
    const g=groups.get(key);
    g.items.push(t);
    for(const k of t.keys)g.keys.add(k);
  }
  threadCounts.clear();wonByContact.clear();
  for(const {linked,items,keys} of groups.values()){
    for(const k of keys){
      threadCounts.set(k,(threadCounts.get(k)||0)+1);
      if(linked&&(linked.stage||items[0].stage)==='won'){
        if(!wonByContact.has(k))wonByContact.set(k,new Set());
        wonByContact.get(k).add(linked.id);
      }
    }
  }
  return [...groups.values()];
}
function wonCount(rows){
  const deals=new Set();
  for(const r of rows){
    if(r.deal_id&&r.stage==='won')deals.add(r.deal_id);
    for(const id of wonByContact.get(r.key)||[])deals.add(id);
  }
  return deals.size;
}
function companies(rows){
  const groups=new Map();
  for(const r of rows){
    const title=company(r),key=companyKey(title);
    const pending=!key&&bridge.pendingTeam?.(r);
    const id=key?'company:'+key:pending?'pending:'+pending.key:'contact:'+r.key;
    if(!groups.has(id))groups.set(id,{id,title:key?title:pending?.title,named:!!key,members:[]});
    groups.get(id).members.push(r);
  }
  return [...groups.values()];
}
function companyRows({id,title,members}){
  if(members.length===1)return [rowView(members[0])];
  const tr=el('tr',null,'company-group'),toggle=el('button',title,'link company-toggle');
  const contact=tr.insertCell();
  contact.append(toggle,el('small',members.length+' 位联系人'));
  const won=wonCount(members);
  tr.insertCell().textContent=won?'成交 '+won+' 单':'';
  const products=[...new Set(members.map(r=>r.product).filter(Boolean))];
  tr.insertCell().append(el('span',products.join(' · '),'clip'));
  const dueDates=members.map(r=>r.due).filter(Boolean).sort();
  tr.insertCell().textContent=dueDates.length?'最近跟进日 '+dueDates[0]:'';
  tr.insertCell().textContent=dateText(members.map(r=>r.last).sort().at(-1));
  const children=members.map(r=>rowView(r,true));
  function show(on){
    toggle.setAttribute('aria-expanded',String(on));
    for(const child of children)child.hidden=!on;
  }
  tr.onclick=()=>{
    if(expanded.has(id))expanded.delete(id);else expanded.add(id);
    show(expanded.has(id));
  };
  show(expanded.has(id));
  return [tr,...children];
}
function protectedLead(record){
  return !!record.deal_id||[...state.threads||[],...state.retained||[]].some(t=>t.keys.includes(record.key)&&(t.deal_id||bridge.linked(t)));
}
function askTrash(record,scope){
  if(locked)return;
  if(dirty())return errorInDetail('请先保存或放弃当前修改。');
  const thread=scope==='thread';
  const linked=thread?record.deal_id||bridge.linked(record):protectedLead(record);
  const title=thread?record.title:name(record);
  $('trashHeading').textContent=brands[site]+' · 删除这条'+(thread?'需求':'线索')+'？';
  $('trashName').textContent=[title,!thread&&record.email!==title&&record.email].filter(Boolean).join(' · ');
  const count=threadCounts.get(record.key)||0;
  $('trashInfo').textContent=linked?'只移入客户登记表回收站。原邮件、客户档案、正式询盘和跟进提醒会保留。'+
    (thread?'其他需求不受影响。':count>1?'如只需删除一条需求，请取消后点「按需求查看」。':''):
    (thread?'只移除本条需求涉及的 '+record.count+' 封邮件依据，其他需求保留。':
    '移除这位联系人的全部 '+record.count+' 封现有邮件依据和相应的线索提醒。')+
    (count>1?'当前涉及 '+count+' 条需求。只想删其中一条，请取消后点「按需求查看」。':'');
  $('trashProblem').hidden=true;
  $('trashSubmit').onclick=()=>changeTrash({op:linked?'hideLinked':'trash',scope,key:thread?record.id:record.key,version:record.version});
  $('trashConfirm').showModal();
}
async function changeTrash(body){
  if(locked)return;
  if(refreshing)return notice('正在刷新登记表，请稍后再试。',true,$('trashConfirm').open?'trashProblem':'status');
  clearTimeout(timer);
  controls(true);
  try{
    const result=await api(null,{site,...body});
    if($('trashConfirm').open)$('trashConfirm').close();
    if($('detail').open)$('detail').close();
    controls(false);
    await refresh(false,result.message);
  }catch(err){
    notice(err.message,true,$('trashConfirm').open?'trashProblem':'status');
  }finally{controls(false);poll();}
}
function renderTrash(){
  const items=state.trash||[];
  $('trashToggle').textContent=inTrash?'返回'+(byThread?'需求':'线索'):'回收站 · '+items.length;
  $('trashToggle').setAttribute('aria-expanded',String(inTrash));
  $('trashPanel').hidden=!inTrash;
  $('export').hidden=inTrash;
  const list=$('trashList');
  list.replaceChildren();
  if(!inTrash)return;
  if(!items.length)list.append(el('p','回收站为空。'));
  for(const r of items){
    const item=el('article'),info=el('div');
    info.append(el('strong',r.title),el('small',[r.scope==='thread'?'需求':'线索',r.email!==r.title&&r.email,
      r.count+' 封',dateText(r.removed)+' 移除'].filter(Boolean).join(' · ')));
    const restore=el('button','恢复','restore-lead');
    restore.onclick=()=>changeTrash({op:'restore',id:r.id,linked:r.linked});
    item.append(info,restore);
    list.append(item);
  }
}
function showThreads(enabled,search=''){
  inTrash=false;
  byThread=enabled;
  threadLimit=20;
  $('threadQuery').value=search;
  render();
}
function renderThreads(){
  const q=$('threadQuery').value.trim().toLowerCase();
  const list=$('threadList');
  list.replaceChildren();
  const matches=demands.filter(g=>!q||g.items.some(t=>[g.linked?.title,t.title,t.deal_title,company(t),t.company,t.product,...t.people.map(p=>p.email)].join(' ').toLowerCase().includes(q)));
  const registered=matches.filter(g=>g.linked);
  const won=registered.filter(g=>(g.linked.stage||g.items[0].stage)==='won').length;
  $('threadStats').textContent='已关联 '+registered.length+' 笔询盘 · 成交 '+won+' 单 · 未关联 '+(matches.length-registered.length)+' 组邮件讨论';
  $('moreThreads').hidden=matches.length<=threadLimit;
  if(!matches.length)list.append(el('p',q?'没有匹配的需求。':'暂未识别到业务需求，请先同步询盘邮箱。'));
  for(const {linked,items} of matches.slice(0,threadLimit)){
    const t=items[0];
    const card=el('article',null,'thread-card');
    const customer=t.people.find(p=>p.kind==='contact')?.email;
    const header=el('div',null,'row section-title');
    header.append(el('strong',company(t)||customer||'待核对公司'),el('small',dateText(t.last)+' · '+items.reduce((n,item)=>n+item.count,0)+' 封'));
    card.append(header,el('h3',linked?.title||t.title||t.product||'未命名需求'));
    if(linked)header.append(el('span','CRM 询盘 #'+linked.id+' · '+(stages[t.stage]||'待核对'),'tag '+t.stage));
    for(const part of items){
      const area=items.length===1?card:el('details',null,'thread-source');
      const facts=[part.product,part.quantity,part.price].filter(Boolean).join(' · ');
      if(area!==card){
        const title=part.events?.[0]?.subject||facts||part.title||'原始讨论';
        area.append(el('summary',title+' · '+part.count+' 封'));
        card.append(area);
      }
      if(!linked||facts)area.append(el('p',[!linked&&displayStage(part),facts].filter(Boolean).join(' · ')));
      if(part.summary)area.append(el('p',part.summary,'clip'));
      for(const [kind,title] of [['contact','往来'],['cc','同域抄送'],['review','待核对']]){
        const mail=part.people.filter(p=>p.kind===kind).map(p=>p.email);
        if(mail.length)area.append(el('small',title+'　'+mail.join('、'),kind==='review'?'warn':''));
      }
      const email=part.people.find(p=>p.kind==='contact')?.email;
      const source=state.rows.find(r=>part.keys.includes(r.key)&&r.email===email)||state.rows.find(r=>part.keys.includes(r.key));
      if(source){
        const inspectSource=el('button',part.customer_id?'核对往来':'核对并建档','link');
        inspectSource.onclick=()=>inspect(source);area.append(inspectSource);
      }
      if(items.length>1){
        const remove=el('button','删除这条需求','link remove-link trash-thread');
        remove.onclick=()=>askTrash(part,'thread');area.append(remove);
      }
    }
    const actions=el('div',null,'row');
    function action(text,fn,cls){
      const b=el('button',text,cls);b.onclick=fn;actions.append(b);
    }
    if(linked)action('打开询盘 · '+linked.title,()=>bridge.openDeal(linked),'primary');
    else if(t.customer_id){
      action('为此需求新建询盘',()=>bridge.createThread(t),'primary thread-create');
      action('关联已有询盘',()=>bridge.attachThread(t),'thread-attach');
    }
    if(items.length===1)action('删除需求',()=>askTrash(t,'thread'),'link remove-link trash-thread');
    card.append(actions);list.append(card);
  }
}
function render(){
  if(!state)return;
  $('openIssues').textContent=tab==='incomplete'?'返回客户列表':'查看需复核记录';
  const {rows}=state;
  bridge.counts(rows.filter(views.leads),rows.filter(views.review).length,rows,[...state.threads||[],...state.retained||[]]);
  demands=demandGroups(state.threads||[]);
  renderTrash();
  renderOCR();
  $('threads').textContent=byThread&&!inTrash?'返回联系人':'按需求查看 · '+demands.length;
  $('threads').setAttribute('aria-expanded',String(byThread&&!inTrash));
  $('threadPanel').hidden=!byThread||inTrash;
  if(byThread&&!inTrash)renderThreads();
  for(const b of tabs){
    b.setAttribute('aria-pressed',String(b.dataset.tab===tab));
    b.querySelector('b').textContent=rows.filter(views[b.dataset.tab]).length+' 人';
  }
  const term=$('query').value.toLowerCase().trim(),stage=$('stage').value,intent=$('intent').value,grade=$('grade').value;
  const include=tab==='incomplete'?r=>r.incomplete>0:views[tab];
  filtered=rows.filter(r=>include(r)&&(!stage||r.stage===stage)&&(!intent||r.intent===intent)&&(!grade||r.grade===grade)&&
    (!term||[r.name,company(r),r.company,r.email,r.country,r.website,r.phone,r.whatsapp,r.product,r.summary,r.price,r.next,r.deal_title].join(' ').toLowerCase().includes(term)));
  if(['today','late'].includes(tab))filtered.sort((a,b)=>a.due.localeCompare(b.due));
  const groups=companies(filtered),named=groups.filter(g=>g.named).length;
  const unknown=groups.reduce((n,g)=>n+(g.named?0:g.members.length),0);
  $('count').textContent=named+' 家公司 · '+filtered.length+' 位联系人 · 成交 '+wonCount(filtered)+' 单'+(unknown?' · 公司待补 '+unknown+' 人':'');
  $('reset').hidden=!(term||stage||intent||grade);
  $('export').disabled=!filtered.length||locked;
  const pages=Math.ceil(groups.length/pageSize);
  page=Math.max(0,Math.min(page,pages-1));
  $('pages').hidden=pages<=1;
  $('page').textContent='第 '+(page+1)+' / '+pages+' 页';
  $('prev').disabled=!page;
  $('next').disabled=page>=pages-1;
  $('rows').replaceChildren(...groups.slice(page*pageSize,(page+1)*pageSize).flatMap(companyRows));
  $('empty').hidden=!!filtered.length;
  const none=!rows.length,setup=none&&!state.progress.boxes;
  const reviews=tab==='leads'&&!rows.some(views.leads)&&rows.some(views.review);
  $('emptyTitle').textContent=setup?'先开启询盘邮箱同步':none?'尚未生成客户记录':'当前范围没有匹配记录';
  $('emptyHint').textContent=setup?'将邮箱用途设为「询盘 · 客户」，验证后点击「首次同步」。':none?
    '等待云端同步和识别，可先检查收件箱与已发送列表。':'请调整筛选条件或切换查看范围。';
  $('connect').hidden=!setup;
  $('openMail').hidden=!none;
  if(reviews){
    $('emptyTitle').textContent='暂未找到明确的客户进展';
    $('emptyHint').textContent='还有往来需要你核实身份和阶段，确认后可移入线索与客户。';
  }
  if(tab==='ocr'&&!setup&&!state.progress.ocr?.total){
    $('emptyTitle').textContent='暂无附件 OCR 记录';
    $('emptyHint').textContent='询盘邮箱同步后，可在这里查看图片和扫描件的识别进度。';
  }
  $('all').textContent=reviews?'查看待核对':'查看全部线索';
  $('all').hidden=none;
  $('ledger').hidden=byThread||inTrash;
}
function reset(){
  for(const k of ['query','stage','grade','intent'])$(k).value='';
  ocrFilter='total';
  page=0;render();
}
function controls(busy){
  locked=busy;
  $('refresh').disabled=$('fields').disabled=$('close').disabled=$('save').disabled=busy;
  $('export').disabled=busy||!filtered.length;
  $('ledger').inert=busy;
  $('threadPanel').inert=busy;
  $('trashPanel').inert=busy;
  $('trashToggle').disabled=busy||!state;
  $('trashSubmit').disabled=$('trashCancel').disabled=$('trashDetail').disabled=busy;
  $('threads').disabled=$('openOCR').disabled=busy||!state;
  $('scan').disabled=true;
  progress();
}
function poll(){
  clearTimeout(timer);
  if(document.hidden||bridge.hidden()||open()||!state||locked)return;
  const p=state.progress;
  if(p.busy||p.pending||ocrCount(p.ocr,'pending'))timer=setTimeout(()=>refresh(true),p.busy?4500:30000);
  else if(p.ocr?.paused)timer=setTimeout(()=>refresh(true),300000);
}
async function refresh(silent=false,message=''){
  if(locked||open()||refreshing)return;
  clearTimeout(timer);
  refreshing=true;
  if(!silent)controls(true);
  try{
    const result=await api({site});
    if(!result.progress||!result.today||!Array.isArray(result.rows)||result.rows.some(r=>r.site&&r.site!==site)||
       (result.threads||[]).some(t=>t.site&&t.site!==site))
      throw Error('登记表资料不完整，请刷新核对。');
    if(silent&&(open()||locked))return;
    state=result;
    render();
    if(!silent)notice(message);
  }catch(err){
    if(!state)$('process').textContent='登记表读取失败';
    notice(err.message,true);
  }finally{
    refreshing=false;
    if(!silent)controls(false);
    else progress();
    poll();
  }
}
function fields(){
  const result={};
  for(const f of $('fields').elements)if(f.name)result[f.name]=f.value.trim();
  return result;
}
function facts(target,parts){
  $(target).replaceChildren();
  for(const [k,v] of parts)if(v)$(target).append(el('dt',k),el('dd',v));
}
function documentAction(title,fn){
  const button=el('button',title);
  button.type='button';
  button.onclick=fn;
  return button;
}
function leaveDocument(){
  if(locked||dirty()){
    errorInDetail('请先保存登记表修改，再继续。');
    return false;
  }
  for(const id of ['documentDialog','detail'])if($(id).open)$(id).close();
  return true;
}
function offerGroup(costCurrency,offers){
  const box=el('div',null,'offer-group'),line=el('div',null,'offer-values');
  const labels=bridge.currencies(),supplier=el('select'),target=el('select');
  bridge.suppliers(supplier);
  for(const [code,label] of Object.entries(labels))target.add(new Option(label,code));
  target.value=costCurrency;
  const label=(text,control)=>{const host=el('label',text);host.append(control);return host;};
  line.append(label('供应商（可选）',supplier),label('报价币种',target));
  const fx=el('input'),caption=el('span'),rateBox=label('',caption);
  fx.inputMode='decimal';fx.maxLength=21;
  fx.placeholder='手填汇率，最多 8 位小数';
  rateBox.append(fx);
  const rate=()=>costCurrency===target.value?'1':fx.value.trim();
  const settings={target,supplier,rate};
  const rows=offers.map(offer=>offerPreview(offer,settings));
  function update(changed=false){
    if(changed)fx.value='';
    rateBox.hidden=target.value===costCurrency;
    caption.textContent='1 '+target.value+' 等于多少 '+costCurrency+'？';
    const ok=rateBox.hidden||bridge.validOfferRate(rate());
    fx.setAttribute('aria-invalid',String(!ok));
    for(const row of rows)row.refresh(changed,ok);
  }
  supplier.onchange=()=>update();
  target.onchange=()=>update(true);
  fx.oninput=()=>update();
  box.append(el('strong','成本币种 · '+labels[costCurrency]),line,rateBox,...rows.map(r=>r.box));
  update(true);
  return box;
}
function offerPreview(offer,{target,supplier,rate}){
  const box=el('div',null,'offer-preview');
  let matches=[],ready=false;
  box.append(el('strong',offer.model+' · '+offer.qty+' '+offer.unit+' × '+offer.currency+' '+offer.unit_cost));
  const select=el('select');
  select.setAttribute('aria-label','同品牌售价匹配');
  box.append(select);
  const line=el('div',null,'offer-values');
  function decimal(label,v){
    const host=el('label',label),control=el('input');
    control.inputMode='decimal';control.value=v;control.maxLength=19;
    host.append(control);line.append(host);return control;
  }
  const cost=decimal('单位成本 · '+offer.currency,offer.unit_cost),sale=decimal('单位售价','');
  const feedback=el('p','','offer-result'),source=el('small');
  const button=documentAction('带入试算',()=>{
    const choice=matches[select.value];
    sale.value=choice?.sale||'';
    calculate();
    if(!choice)sale.focus();
  });
  const apply=documentAction('核对后带入成本表',()=>{
    const choice=matches[select.value];
    const fx=target.value===offer.currency?'':' 按 1 '+target.value+' = '+rate()+' '+offer.currency+' 换算。';
    const vendor=supplier.value?' 供应商为 '+supplier.selectedOptions[0].textContent+'。':'';
    if(!choice||!ready||choice.source.currency!==target.value||!bridge.canSeedCost(choice,supplier.value)||
       !confirm('确认 '+choice.label+' 对应 '+offer.qty+' '+offer.unit+'？将填入单位成本 '+offer.currency+' '+cost.value.trim()+'。'+fx+vendor+' 仍需在成本表中确认保存。'))return;
    if(leaveDocument())bridge.seedCost(choice,cost.value.trim(),offer.currency,rate(),supplier.value);
  });
  function calculate(){
    const choice=matches[select.value];
    const figures=ready&&bridge.profit(offer.qty,sale.value.trim(),cost.value.trim(),choice?.discount||'0',rate());
    feedback.className='offer-result'+(figures?.negative?' offer-negative':'');
    const code=target.value;
    const converted=figures&&code!==offer.currency?'折合总成本 '+code+' '+figures.cost+' · ':'';
    feedback.textContent=figures?converted+'预计毛利 '+code+' '+figures.gross+' · 毛利率 '+figures.rate:
      ready?'请填写有效的单位成本、售价。':'请填写大于零的汇率，最多 8 位小数。';
    apply.hidden=!figures||!choice||choice.sale!==sale.value.trim()||!bridge.canSeedCost(choice,supplier.value);
  }
  function change(){
    const choice=matches[select.value];
    sale.value='';sale.readOnly=!!choice;
    source.textContent=!ready?'等待汇率，暂不匹配售价。':choice?'已按型号、报价币种和数量匹配，折扣 '+choice.discount+'%。请核对单位和版本。已有成本不会覆盖。':
      matches.length?'存在多个候选，请先选一条或手动试算。':'无同品牌同型号、该报价币种及数量档售价。可手动试算。';
    button.hidden=!choice;if(choice)source.textContent+=' 售价 '+target.value+' '+choice.sale;
    calculate();
  }
  function refresh(changed,ok){
    if(!changed&&ready===ok){calculate();return;}
    ready=ok;
    sale.parentNode.firstChild.textContent='单位售价 · '+target.value;
    sale.disabled=!ok;
    matches=ready?bridge.matchCosts(offer,target.value,rate()):[];
    select.replaceChildren(new Option('请选择对应售价',''));
    matches.forEach((m,i)=>select.add(new Option(m.label,String(i))));
    if(matches.length===1)select.value='0';
    select.hidden=!matches.length;
    change();
  }
  cost.oninput=sale.oninput=calculate;select.onchange=change;
  box.append(source,button,line,feedback,apply,el('small','仅试算该行，未扣除运费等额外费用。成本和售价需使用相同单位及税费口径。'));
  return {box,refresh};
}
function documentFields(card,file){
  const labels={name:'联系人',title:'职位',company:'公司',email:'邮箱',phone:'电话',whatsapp:'WhatsApp',
    model:'图号 / 型号',material:'材料',dimensions:'尺寸',tolerance:'公差',finish:'表面处理',revision:'版本'};
  const values=el('dl',null,'document-candidates');
  for(const [k,v] of [...Object.entries(file.card||{}),...(file.drawing||[])])if(labels[k])values.append(el('dt',labels[k]),el('dd',v));
  if(file.unlabelled?.length)values.append(el('dt','待核对'),el('dd',file.unlabelled.join(' · ')));
  if(values.childElementCount)card.append(values);
  if(file.card&&bridge.cardCustomer&&(!row||!other(row.stage))){
    const found=bridge.cardCustomer(file.card.email);
    card.append(documentAction(found?.archived?'打开 CRM 回收站':found?'查看已有客户':'带入新客户表单',()=>{
      if(leaveDocument())bridge.openCard(file.card,file.unlabelled);
    }));
    card.append(el('small','请核实联系人身份和邮箱。不会自动保存客户。'));
  }
  if(file.drawing)card.append(el('small','仅转录标注，不按图形比例推算尺寸。生产前请逐项核实图号、版本、单位及公差。','warn'));
  if(file.offers?.length&&bridge.matchCosts){
    card.append(el('small','仅为供应商价格候选。确认采购方向、数量和币种后再使用。','warn'));
    for(const code of new Set(file.offers.map(o=>o.currency)))
      card.append(offerGroup(code,file.offers.filter(o=>o.currency===code)));
  }
}
function initDocument(){
  const dialog=$('documentDialog'),picker=$('documentFile'),kind=$('documentType'),go=$('extractDocument');
  const note=$('documentStatus'),result=$('documentResult');
  const reset=()=>{result.replaceChildren();note.textContent='';go.disabled=!picker.files.length;$('sheetGuide').hidden=kind.value!=='supplier';};
  $('readDocument').onclick=()=>{
    $('documentBrand').textContent=brands[site]+' · 云端识别';
    $('extractSettings').href='/models?site='+site;
    reset();dialog.showModal();
  };
  picker.onchange=kind.onchange=reset;
  dialog.onclose=()=>{picker.value='';reset();poll();};
  dialog.oncancel=e=>{if(picker.disabled)e.preventDefault();};
  $('closeDocument').onclick=()=>dialog.close();
  go.onclick=async()=>{
    const file=picker.files[0];
    if(!file||go.disabled)return;
    if(!file.size||file.size>4194304){note.textContent='文件为空或超过 4 MiB 上限。';return;}
    const ext=file.name.split('.').at(-1).toLowerCase();
    const sheet=['xls','xlsx','csv'].includes(ext);
    if(sheet&&(kind.value!=='supplier'||file.size>1048576)){note.textContent='请选择供应商报价，表格不超过 1 MiB。';return;}
    const type=({'pdf':'application/pdf','jpg':'image/jpeg','jpeg':'image/jpeg','png':'image/png','webp':'image/webp',
      'csv':'text/csv','xlsx':'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet','xls':'application/vnd.ms-excel'})[ext];
    if(!type){note.textContent='请选择 PDF、PNG、JPEG 或静态 WebP 文件。';return;}
    picker.disabled=kind.disabled=$('closeDocument').disabled=go.disabled=true;
    result.replaceChildren();note.textContent='正在识别…';
    try{
      const res=await fetch('/api/register/extract?site='+site,{method:'POST',cache:'no-store',credentials:'same-origin',redirect:'error',
        headers:{'Content-Type':type,'X-Document-Type':kind.value,'X-ExportCRM':'1'},body:file});
      const data=await res.json();
      if(!res.ok||data.site!==site||!data.result)throw Error(data.error||'无法核对识别结果。');
      const item=data.result;
      note.textContent=item.card||item.drawing||item.offers?.length?'已提取候选字段，请对照原件核实。':
        item.kind==='加密 PDF'?'请先解锁 PDF 后重新选择。':'未发现可核对的完整字段。请检查用途、分辨率和表格列。';
      result.append(ocrEvidence({files:[{...item,name:file.name}]}));
    }catch(err){
      note.textContent=err instanceof TypeError||err instanceof SyntaxError?'上传未完成，请检查登录或网络。':err.message;
      go.disabled=false;
    }finally{picker.disabled=kind.disabled=$('closeDocument').disabled=false;}
  };
}
function ocrEvidence(ocr){
  const box=el('div',null,'ocr-evidence');
  if(ocr.note)box.append(el('small',ocr.note));
  for(const file of ocr.files||[]){
    const card=el('div',null,'ocr-file');
    card.append(el('strong',file.name||'未命名附件'));
    const details=[file.kind,file.reused&&'复用相同附件的结果'].filter(Boolean);
    if(details.length)card.append(el('small',details.join(' · ')));
    if(file.partial||file.low)card.append(el('small',[file.partial&&'仅识别部分内容',file.low&&'识别可信度偏低','请核对原件'].filter(Boolean).join(' · '),'warn'));
    documentFields(card,file);
    if(file.lines?.length){
      const lines=el('ul');
      for(const line of file.lines){
        const entry=el('li');
        // Keep evidence intact: a total or a price in another row cannot be a unit-price match.
        const qty=/\b(?:qty|quantity)\b|数量|\d\s*(?:件|套|个|箱|pcs?\b|pieces?\b|sets?\b|units?\b|kg\b)/i.test(line);
        const price=!/合计|总价|运费|金额|\b(?:total|subtotal|freight|shipping)\b/i.test(line)&&
          /单价|每(?:件|套|个)|\bunit\s+price\b|(?:\/|\bper\s+)\s*(?:件|套|个|pcs?\b|pieces?\b|sets?\b|units?\b|kg\b)/i.test(line);
        if(qty||price)entry.append(el('span',qty&&price?'数量 / 单价候选':qty?'数量候选':'单价候选','ocr-clue'));
        entry.append(document.createTextNode(line));
        lines.append(entry);
      }
      card.append(lines);
    }
    box.append(card);
  }
  return box;
}
function displayHistory(events,focus){
  const filter=tab==='ocr'?ocrFilter:'total';
  const matches=events.filter(e=>e.ocr&&(filter==='total'||e.ocr.status===filter));
  const priority=tab==='review'?'review':tab==='other'?'nonlead':'';
  const list=focus?matches:priority?[...events].sort((a,b)=>Number(b.decision===priority)-Number(a.decision===priority)):events;
  $('onlyOCR').hidden=!matches.length;
  $('onlyOCR').setAttribute('aria-pressed',String(focus));
  $('onlyOCR').textContent=focus?'显示全部往来':'只看附件 OCR'+(filter==='total'?'':' · '+ocrLabels[filter]);
  $('onlyOCR').onclick=()=>displayHistory(events,!focus);
  $('ocrAdvice').hidden=!events.some(e=>e.ocr);
  $('eventCount').textContent=(focus?'附件 OCR ':'显示 ')+list.length+' / '+row.count+' 封';
  $('history').replaceChildren(...list.map(showEvent));
  if(!list.length)$('history').append(el('p',focus?'近期邮件中未找到对应的识别结果。请查看原邮箱。':'暂无可显示的邮件依据。'));
}
async function classify(event,decision){
  if(!row||locked)return;
  if(dirty())return errorInDetail('请先保存客户资料，再核对此封邮件。');
  controls(true);
  try{
    const result=await api(null,{site,op:'classify',key:row.key,decision,uid:event.uid,box:event.mailbox,
      processed:event.processed,anchor:event.anchor});
    $('detail').close();
    controls(false);
    await refresh(false,result.message);
  }catch(err){errorInDetail(err.message);}
  finally{controls(false);poll();}
}
function showEvent(event,i){
  const item=el('details');
  item.open=i===0;
  const label=[direction(event.folder),dateText(event.date),stages[event.stage]&&'当封识别 '+stages[event.stage]].filter(Boolean).join(' · ');
  const summary=el('summary',label);
  if(event.ocr){
    const k=event.ocr.status;
    summary.append(el('span','OCR · '+(ocrLabels[k]||'需核对'),'tag '+(k==='read'?'':k==='review'?'warn':'muted')));
  }
  item.append(summary,el('p',event.subject||'（无主题）'));
  if(event.anchor){
    const actions=el('div',null,'message-check');
    const original=el('a','查看原邮件 ↗','link');
    original.href='/cloud-mail?'+new URLSearchParams({site,id:event.mailbox,folder:event.folder,open:event.anchor});
    original.target='_blank';original.rel='noopener noreferrer';
    actions.append(original);
    for(const [decision,title] of [['lead','确认客户业务'],['nonlead','标为非询盘'],['review','转待核对']]){
      if(event.decision===decision)continue;
      const button=el('button',title);
      button.type='button';button.dataset.decision=decision;
      button.onclick=()=>classify(event,decision);
      actions.append(button);
    }
    const label={lead:'客户业务',nonlead:'非询盘',review:'待核对'}[event.decision];
    item.append(el('small',(event.override?'人工核对':'来信初筛')+' · '+label+' · 仅本封'),actions);
    if(event.triage?.reason&&event.triage.reason!==event.reason)item.append(el('small',event.triage.reason));
  }
  if(event.ocr)item.append(ocrEvidence(event.ocr));
  if(event.summary)item.append(el('p',event.summary));
  if(event.product||amount(event))item.append(el('p',[event.product,amount(event)].filter(Boolean).join(' · ')));
  if(event.evidence)item.append(el('blockquote',event.evidence));
  if(event.reason)item.append(el('small',event.reason));
  if(event.reread)item.append(el('small',event.readStatus==='ok'?'已重新识别':event.readStatus==='failed'?'未能重读原件，保留上次记录':'已补读，部分内容待核实'));
  if(event.readCandidate&&stages[event.readCandidate])item.append(el('small','重读建议 · '+stages[event.readCandidate]+'，原记录未覆盖。','warn'));
  if(event.warning)item.append(el('small',event.warning,'warn'));
  item.append(el('small',[event.account,event.folder==='sent'?'已发送':'收件箱','UID '+event.uid].join(' · ')));
  return item;
}
function checkStage(){
  const blocked=!allowed(row.stage)||!allowed(input('stage').value);
  $('create').hidden=!!row.crm_id||!!row.deal_id;
  $('customer').hidden=!row.crm_id;
  $('makeDeal').hidden=!row.deal_id&&(!row.crm_id||blocked);
  $('makeDeal').textContent=threadCounts.get(row.key)>1?'按需求查看':row.deal_id?'打开关联询盘':'新建询盘';
  $('joinExisting').hidden=!row.crm_id||blocked||!!row.deal_id;
  $('create').disabled=blocked;
  $('advice').textContent=row.deal_id?'阶段跟随 CRM 询盘 #'+row.deal_id+'「'+row.deal_title+'」。请在询盘中修改阶段。':
    blocked?'待核对和非客户记录不直接建档或关联。确认属于客户后，改为正确阶段并先保存登记表。':
    row.crm_id?'此邮箱已匹配 CRM。同一订单有多位联系人时，请选择「关联已有询盘」。':
    '请核对来源和收件人身份。新增 CRM 客户需要联系人姓名和有效邮箱。';
}
async function inspect(record,focusOCR=tab==='ocr'&&!byThread){
  if(locked||open()||bridge.hidden())return;
  clearTimeout(timer);
  controls(true);
  try{
    const result=await api({site,key:record.key}),r=result.row;
    if(!r||r.key!==record.key||(r.site&&r.site!==site)||!Array.isArray(result.events))throw Error('客户记录已变化，请刷新。');
    row=r;
    $('heading').textContent=name(r);
    $('context').textContent=brands[site]+'　/　客户登记表';
    $('source').textContent=mode(r);
    input('stage').disabled=!!r.deal_id;
    input('next').disabled=input('due').disabled=!!r.deal_id&&['won','lost'].includes(r.stage);
    for(const f of $('fields').elements)if(f.name)f.value=r[f.name]||'';
    initial=JSON.stringify(fields());
    $('recap').textContent=r.summary||'未提取到摘要，请核对原邮件。';
    facts('facts',[['产品型号',r.product],['数量',r.quantity],['报价记录',r.price],['意向',r.intent],['识别依据',r.reason]]);
    displayHistory(result.events,focusOCR);
    $('customer').href='/crm?'+new URLSearchParams({site,view:'customers',customer:r.crm_id});
    checkStage();
    notice('',false,'detailStatus');
    $('detail').showModal();
    $('detail').scrollTop=0;
    if((focusOCR||tab==='review'||tab==='other')&&matchMedia('(max-width:940px)').matches)$('jump').click();
  }catch(err){notice(err.message,true);}
  finally{controls(false);poll();}
}
function dirty(){
  return !!row&&initial!==JSON.stringify(fields());
}
function close(){
  if(locked||dirty()&&!confirm('放弃尚未保存的修改？'))return;
  $('detail').close();
}
function errorInDetail(message){
  notice(message,true,'detailStatus');
  $('detail').scrollTop=0;
}
function review(){
  if(locked||!row||row.crm_id||!allowed(row.stage)||!allowed(input('stage').value))return;
  if(!form.reportValidity())return;
  const values=fields();
  if(!values.name||!values.email){
    errorInDetail('请先填写联系人姓名和邮箱。');
    input(values.name?'email':'name').focus();
    return;
  }
  facts('identity',[['所属品牌',brands[site]],['联系人',values.name],['公司',values.company],['邮箱',values.email],['跟进阶段',stages[values.stage]]]);
  $('check').showModal();
}
async function commit(op){
  if(!row||locked)return;
  if(op==='confirm'){
    if(!$('check').open||row.crm_id||!allowed(row.stage)||!allowed(input('stage').value))return;
    $('check').close();
  }
  const body={site,op,key:row.key,version:row.version,fields:fields()};
  if(body.fields.stage!==row.stage&&other(body.fields.stage)&&
    !confirm('这会把该联系人的全部来信归为非客户。只处理一封邮件，请取消并在邮件依据中点「标为非询盘」。确定继续？'))return;
  controls(true);
  try{
    const result=await api(null,body);
    initial=JSON.stringify(fields());
    $('detail').close();
    controls(false);
    await refresh(false,result.message||(op==='save'?'已修正登记表。':'已新增 CRM 客户。'));
    if(op==='confirm')await bridge.changed();
  }catch(err){errorInDetail(err.message);}
  finally{controls(false);}
}
function exportList(){
  if(!filtered.length||locked)return;
  const flat=[['品牌','联系人','公司','邮箱','国家 / 地区','官网','电话','WhatsApp','阶段','意向','客户等级','产品型号','数量','报价记录','下一步','跟进日期','最近往来时间（北京时间）','邮件方向','邮件数','摘要','依据','来源','CRM 状态']];
  for(const r of filtered)flat.push([brands[site],r.name,company(r),r.email,r.country,r.website,r.phone,r.whatsapp,displayStage(r),r.intent,r.grade,r.product,r.quantity,r.price,r.next,r.due,dateText(r.last),direction(r.direction),r.count,r.summary,r.reason,mode(r),r.crm_id?'已有客户':'未匹配']);
  const field=value=>{
    const s=String(value??'').replace(/[\u0000-\u001f\u007f\uFEFF]/g,' ');
    return '"'+(/^[\s]*[=+@\-＝＋＠－]/.test(s)?"'":'')+s.replaceAll('"','""')+'"';
  };
  const a=el('a');
  a.href=URL.createObjectURL(new Blob(['\uFEFF',flat.map(line=>line.map(field).join(',')).join('\r\n')+'\r\n'],{type:'text/csv;charset=utf-8'}));
  a.download=site+'-客户登记表-'+state.today+'.csv';
  a.click();setTimeout(()=>URL.revokeObjectURL(a.href),3000);
}
function init(){
  initDocument();
  $('openOCR').onclick=()=>{
    tab=tab==='ocr'&&!byThread&&!inTrash?'leads':'ocr';
    inTrash=byThread=false;
    reset();
  };
  for(const b of ocrFilters)b.onclick=()=>{ocrFilter=b.dataset.ocr;page=0;render();};
  $('threads').onclick=()=>showThreads(inTrash||!byThread);
  $('trashToggle').onclick=()=>{inTrash=!inTrash;render();};
  $('trashDetail').onclick=()=>askTrash(row,'lead');
  $('trashCancel').onclick=()=>$('trashConfirm').close();
  $('trashConfirm').oncancel=e=>{if(locked)e.preventDefault();};
  $('trashConfirm').onclose=poll;
  $('threadQuery').oninput=()=>{threadLimit=20;renderThreads();};
  $('moreThreads').onclick=()=>{threadLimit+=20;renderThreads();};
  $('openIssues').onclick=()=>{inTrash=byThread=false;tab=tab==='incomplete'?'leads':'incomplete';reset();};
  for(const [id,path] of [['cloud','/cloud-mail'],['openMail','/cloud-mail'],['connect','/mail-setup'],['modelSettings','/models']])$(id).href=path+'?site='+site;
  for(const [k,v] of Object.entries(stages)){
    newOption($('stage'),v,k);
    newOption(input('stage'),v,k);
    if(['waiting','assessing','sample'].includes(k))input('stage').lastElementChild.disabled=true;
  }
  newOption(input('grade'),'未分级','');
  for(const grade of ['A','B','C']){
    newOption($('grade'),grade+' 级',grade);
    newOption(input('grade'),grade+' 级',grade);
  }
  for(const id of ['customer','makeDeal','joinExisting'])$(id).onclick=e=>{
    e.preventDefault();
    if(locked||!row?.crm_id&&!row?.deal_id)return;
    if(dirty())return errorInDetail('请先保存登记表修改，再继续。');
    const record=row;
    $('detail').close();
    if(id==='makeDeal'&&threadCounts.get(record.key)>1)return showThreads(true,record.email);
    if(id==='makeDeal'&&record.deal_id)return bridge.openDeal({id:record.deal_id});
    if(id==='makeDeal'&&threadCounts.get(record.key)===1){
      const t=state.threads.find(t=>t.keys.includes(record.key));
      if(t.customer_id===record.crm_id)return bridge.createThread(t);
    }
    bridge.open(record,id);
  };
  for(const b of tabs)b.onclick=()=>{tab=b.dataset.tab;reset();};
  $('reset').onclick=reset;
  $('all').onclick=()=>{tab=tab==='leads'&&!state.rows.some(views.leads)&&state.rows.some(views.review)?'review':'leads';reset();};
  const filter=()=>{page=0;render();};
  $('query').oninput=$('intent').onchange=$('grade').onchange=filter;
  $('stage').onchange=()=>{
    const stage=$('stage').value;
    if(tab!=='ocr'){
      if(stage==='review')tab='review';
      else if(stage&&(tab==='review'||other(stage)!==(tab==='other')))tab=other(stage)?'other':'leads';
    }
    filter();
  };
  for(const id of ['next','prev'])$(id).onclick=()=>{
    page+=id==='next'?1:-1;render();$('tabs').scrollIntoView({block:'start'});
  };
  $('export').onclick=exportList;
  $('refresh').onclick=()=>refresh();
  $('scan').onclick=async()=>{
    if(locked||refreshing)return;
    controls(true);
    clearTimeout(timer);
    try{
      const result=await api(null,{site,op:'scan'});
      controls(false);
      await refresh(false,result.message||'已提交识别任务。');
    }catch(err){notice(err.message,true);}
    finally{controls(false);poll();}
  };
  input('stage').onchange=checkStage;
  $('jump').onclick=()=>{
    $('evidence').focus({preventScroll:true});
    $('evidence').scrollIntoView({block:'start'});
  };
  $('close').onclick=close;
  $('detail').oncancel=e=>{e.preventDefault();close();};
  $('detail').onclose=()=>{row=null;$('onlyOCR').onclick=null;poll();};
  form.onsubmit=e=>{e.preventDefault();commit('save');};
  $('create').onclick=review;
  $('confirm').onclick=()=>commit('confirm');
  $('back').onclick=()=>$('check').close();
  document.addEventListener('visibilitychange',()=>document.hidden?clearTimeout(timer):poll());
  window.addEventListener('beforeunload',e=>{if(dirty()){e.preventDefault();e.returnValue=true;}});
  refresh();
}
init();
return {refresh,inspect,show(filter){
  if(filter==='trash'){inTrash=true;if(state)render();}
  else if(filter&&Object.hasOwn(views,filter)){inTrash=byThread=false;tab=filter;reset();}
  else if(state)render();
  // A deal can be closed, reopened or reassigned while the directory is hidden.
  refresh(true);
}};
}
