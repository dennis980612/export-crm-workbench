(()=>{
'use strict';
const $=id=>document.getElementById(id),params=new URLSearchParams(location.search);
const brands={orbit:window.tdBrands?.orbit?.name||'Orbit',meadow:window.tdBrands?.meadow?.name||'Meadow'};
const views={mail:'业务邮件',followups:'跟进提醒',editor:'外链投稿',prospect:'客户开发看板',customer:'业务进展'};
const purposes={editor:'外链投稿',prospect:'客户开发',customer:'客户询盘',review:'待复核',ignore:'不跟进'};
const statuses={due:'已到期',waiting:'等待回复',scheduled:'第二封已排程',inbound:'待回复来信',replied:'对方已回复',followed:'已跟进',review:'待核对',blocked:'停联或异常',closed:'已暂停或结束'};
const actions={followed:'已跟进',schedule:'安排下次跟进',replied:'确认对方已回复',close:'暂停提醒',reopen:'恢复提醒',purpose:'调整用途',stage:'更新询盘阶段',outreach:'登记业务进度',trash:'移入业务进展回收站',restore:'恢复业务往来'};
const approvals={pending:'待审批',passed:'审批通过',revise:'需修订',rejected:'未通过'};
const view=location.pathname==='/outreach'?(params.get('kind')==='prospect'?'prospect':'editor'):
  location.pathname==='/pipeline'?'customer':location.pathname.slice(1);
const board=['editor','prospect','customer'].includes(view),pageSize=40;
const pipeline=view==='customer';
let progress=pipeline&&params.get('state')==='trash'?'trash':'';
const shownByStage=new Map();
let site=params.get('site')==='meadow'?'meadow':'orbit',data,page=0,selection,saving=false,version=0,editMode='';
const el=(tag,text,cls='')=>{
  const n=document.createElement(tag);n.textContent=text||'';n.className=cls;return n;
};
function notice(id,text='',error=false){
  const n=$(id);n.hidden=!text;n.textContent=text;n.classList.toggle('error',error);
}
function options(select,labels,value=''){
  select.replaceChildren(...Object.entries(labels).map(([key,text])=>new Option(text,key)));
  if(Object.hasOwn(labels,value))select.value=value;
}
function navigation(){
  const query='?site='+site,account=$('account').value;
  const box=data?.accounts.find(b=>b.account===account);
  $('sections').replaceChildren();
  for(const [id,label] of Object.entries(views)){
    const link=el('a',label);
    link.href=id==='editor'||id==='prospect'?'/outreach'+query+'&kind='+id:'/'+(id==='customer'?'pipeline':id)+query;
    if(id===view)link.setAttribute('aria-current','page');
    $('sections').append(link);
  }
  $('setup').href='/mail-setup'+query;
  $('cloud').href='/cloud-mail'+query+(box?.id?'&id='+encodeURIComponent(box.id):'');
  $('crm').href='/crm'+query;
}
function clean(){
  $('search').value=$('purpose').value=$('state').value=$('time').value=$('folder').value='';
  page=0;progress='';shownByStage.clear();
}
const periods={due:'今天及逾期',today:'今天',late:'已逾期',upcoming:'未来'};
let period=Object.hasOwn(periods,params.get('crm'))?params.get('crm'):'';
let dates,datesVersion=0,visibleDates=5,datesDay;
const beijingDay=()=>new Date(Date.now()+8*3600000).toISOString().slice(0,10);
function drawDates(){
  if(!dates||dates.site!==site)return;
  const {items,today}=dates;
  const groups={due:items.filter(r=>r.due<=today),today:items.filter(r=>r.due===today),
    late:items.filter(r=>r.due<today),upcoming:items.filter(r=>r.due>today)};
  const active=period||(groups.due.length?'due':groups.upcoming.length?'upcoming':'due');
  for(const button of $('dateOptions').children){
    const k=button.dataset.period;
    button.textContent=periods[k]+' '+groups[k].length;
    button.setAttribute('aria-pressed',String(k===active));
  }
  $('dateOptions').hidden=!items.length;
  const rows=groups[active];
  $('crmItems').replaceChildren();
  for(const r of rows.slice(0,visibleDates)){
    const deal=r.target==='deal',a=el('a'),when=el('time',r.due,r.due<=today?'warn':'');
    const diff=(Date.parse(r.due)-Date.parse(today))/86400000;
    when.dateTime=r.due;
    when.append(el('small',diff<0?'逾期 '+(-diff)+' 天':diff===0?'今天到期':diff===1?'明天':diff+' 天后'));
    const who=el('span'),customer=[r.company,r.name].filter(Boolean).join(' · ')||'客户 #'+r.customer_id;
    who.append(el('strong',deal?r.title:customer),el('small',deal?'询盘 · '+customer:'客户'));
    a.href='/crm?site='+site+(deal?'&view=deals&deal=':'&view=customers&customer=')+r.id+'&remind=1';
    a.append(when,who,el('span',r.next_step||'跟进客户'),el('span','处理 →'));
    $('crmItems').append(a);
  }
  $('dateMore').hidden=rows.length<=visibleDates;
  notice('dateHint',rows.length?'':items.length?'这个时段暂无跟进提醒。':'暂无提醒。可在「客户与询盘」中为客户或具体询盘设置日期。');
}
async function loadDates(){
  if(view!=='followups'||site!==$('site').value||!Object.hasOwn(brands,site))return;
  const n=++datesVersion,currentSite=site;
  datesDay=beijingDay();
  if(!dates||dates.site!==site){
    dates=null;visibleDates=5;
    $('crm-dates').hidden=$('mailTitle').hidden=false;
    $('crmAll').href='/crm?site='+site+'&view=due';
    $('dateOptions').hidden=$('dateMore').hidden=true;
    $('crmItems').replaceChildren();
    notice('dateHint','正在读取 '+brands[site]+' 的 CRM 提醒…');
  }
  try{
    const response=await fetch('/api/crm/followups?site='+currentSite,{cache:'no-store',redirect:'error'});
    const result=await response.json();
    if(n!==datesVersion||currentSite!==site)return;
    if(!response.ok||result.site!==site||!result.today||!Array.isArray(result.items)||
      !result.items.every(r=>['customer','deal'].includes(r.target)&&Number.isSafeInteger(r.id)&&r.id>0&&r.due))
      throw Error();
    dates=result;
    drawDates();
  }catch{
    if(n!==datesVersion)return;
    dates=null;$('crmItems').replaceChildren();
    $('dateOptions').hidden=$('dateMore').hidden=true;
    notice('dateHint','无法读取 CRM 提醒，请刷新或重新登录。',true);
  }
}
if(view==='followups'){
  for(const button of $('dateOptions').children)button.onclick=()=>{
    period=button.dataset.period;visibleDates=5;drawDates();
  };
  $('dateMore').onclick=()=>{visibleDates+=5;drawDates();};
  document.addEventListener('visibilitychange',()=>{if(!document.hidden)loadDates();});
  window.addEventListener('pageshow',e=>{if(e.persisted)loadDates();});
  setInterval(()=>{if(!document.hidden&&datesDay!==beijingDay())loadDates();},60000);
}
function configure(initial,current){
  options($('account'),{'':'全部邮箱',...Object.fromEntries(data.accounts.map(box=>[box.account,box.account+' · '+(purposes[box.purpose]||'混合用途')]))},current);
  options($('state'),{'':board?'全部阶段':'全部状态',...(board?data.stages[view]:statuses),...(pipeline?{unconfirmed:'待核实成交'}:{})},initial?params.get('state'):$('state').value);
  if(pipeline){
    $('workspace').classList.add('pipeline');
    // The same five module links are already in the workspace navigation.
    $('sections').hidden=!!$('tdShell');
    $('filters').prepend($('account'));
    $('pipelineTabs').hidden=false;
    $('search').placeholder='搜索公司、联系人、邮箱、询盘或主题';
    $('state').setAttribute('aria-label','筛选业务阶段');
    if($('state').value)progress=groupFor($('state').value);
  }
  options($('purpose'),{'':'全部用途',...purposes},initial?params.get('purpose'):$('purpose').value);
  if(initial)for(const k of ['time','folder']){
    if([...$(k).options].some(o=>o.value===params.get(k)))$(k).value=params.get(k);
  }
  $('purpose').hidden=board;$('folder').hidden=view!=='mail';$('time').hidden=view!=='followups';
  $('addStage').hidden=!['editor','prospect'].includes(view);
  $('workspace').hidden=false;
  $('hint').textContent=view==='mail'?'已合并原机历史索引和云端邮件头。点击主题可查看往来摘要、跟进并调整用途。':
    view==='editor'?'投稿发出后 5 天未见人工回复，提醒二次跟进编辑。点击卡片记录写稿、投稿、审批和上线。':
    pipeline?'':
    view==='prospect'?'仅显示客户开发往来。未回复时默认 2 天提醒，一次更新只影响当前往来。':
    '外链投稿默认 5 天，询盘和客户开发默认 2 天。退订、退信和自动邮件不作为普通跟进。';
}
function orderOf(t){
  return pipeline&&t.closed&&t.stage==='won'&&data.orders?.[t.deal_id];
}
function codeOf(t){
  return pipeline&&t.stage==='won'&&!orderOf(t)?'unconfirmed':t.stage;
}
function groupFor(code){
  if(code==='won')return 'won';
  if(['review','unconfirmed'].includes(code))return 'review';
  return ['lost','excluded'].includes(code)?'closed':'active';
}
function stage(t){return codeOf(t)==='unconfirmed'?'待核实成交':data.stages[view]?.[t.stage]||t.stage||'待复核';}
function matchDate(t){
  if(view!=='followups'||!$('time').value)return true;
  if(!t.due)return false;
  if($('time').value==='late')return t.due<data.today;
  if($('time').value==='today')return t.due===data.today;
  return t.due>data.today&&Date.parse(t.due)-Date.parse(data.today)<=7*86400000;
}
function entries(){
  const account=$('account').value,filter=$('state').value,folder=$('folder').value;
  const q=$('search').value.trim().toLowerCase(),rows=[];
  for(const t of data.threads){
    if(t.trashed&&view!=='mail'&&!pipeline)continue;
    if((account&&t.account!==account)||!matchDate(t))continue;
    if(board?t.purpose!==view:$('purpose').value&&t.purpose!==$('purpose').value)continue;
    if(!pipeline&&filter&&filter!==(board?t.stage:t.status))continue;
    const order=orderOf(t);
    const groupMatch=q&&[t.account,t.record?.note,t.record?.url,...t.history.map(e=>e.note),
      ...(order?[order.company,order.title,...order.contacts.flatMap(p=>[p.name,p.email])]:[])].some(x=>x?.toLowerCase().includes(q));
    for(const m of t.messages){
      if(view==='mail'&&folder&&(folder==='unread'?m.folder!=='inbox'||!m.unread:m.folder!==folder))continue;
      if(q&&!groupMatch&&![m.subject,m.peer,m.name,m.snippet].some(x=>x?.toLowerCase().includes(q)))continue;
      rows.push({t,m:view==='mail'?m:t});if(view!=='mail')break;
    }
  }
  if(view==='followups')rows.sort((a,b)=>(a.t.due||'9999').localeCompare(b.t.due||'9999'));
  else rows.sort((a,b)=>b.m.date.localeCompare(a.m.date));
  return rows;
}
function entry({t,m}){
  const who=m.name||m.peer||'联系人待核对',when=m.date?.slice(0,16)||'日期待核对';
  const open=el('button',m.subject||'（无主题）','subject');
  open.onclick=()=>detail(t,board?'record':view==='mail'?'history':'follow',m);
  const marker=el('span',t.label,t.status==='due'||t.status==='blocked'?'warn':'');
  if(board){
    const card=el('button','','card');
    card.onclick=open.onclick;
    card.append(el('strong',who),el('span',m.subject||'（无主题）','topic'),el('small',t.account));
    if(t.record){
      const r=t.record;
      const facts=[r.draft_date&&'写稿 '+r.draft_date,r.submitted_date&&'投稿 '+r.submitted_date,approvals[r.approval],r.live_date&&'上线 '+r.live_date].filter(Boolean);
      if(facts.length)card.append(el('small',facts.join(' · ')));
      if(r.note)card.append(el('span',r.note,'snippet'));
    }else{
      const content=t.messages.find(letter=>letter.snippet)?.snippet;
      if(content)card.append(el('span',content,'snippet'));
    }
    if(t.due)marker.append(' · '+t.due);
    card.append(marker,el('small','最近往来 '+when));
    if(!pipeline||t.closed||t.second)return card;
    const wrap=el('div','','progress-item');
    const action=el('button',t.trashed?'恢复':'删除','trash-action');
    action.type='button';
    action.setAttribute('aria-label',action.textContent+'往来 · '+who+' · '+(t.subject||'无主题'));
    action.onclick=()=>changeTrash(t);
    wrap.append(card,action);
    return wrap;
  }
  const tr=el('tr');
  tr.onclick=e=>{if(!e.target.closest('button'))open.click();};
  tr.insertCell().append(open,el('small',who+(m.name&&m.peer?' · '+m.peer:'')));
  tr.insertCell().append(el('span',purposes[t.purpose]||'待核对'),el('small',t.account));
  tr.insertCell().append(el('span',when),el('small',view==='mail'?(m.folder==='sent'?'已发送':m.unread?'未读来信':'收件箱'):t.messages.length+' 封往来'));
  tr.insertCell().append(marker);
  tr.insertCell().append(el('span',t.due||'—',t.status==='due'?'warn':''));
  return tr;
}
// Keep every conversation intact. Group only CRM-confirmed wins, within the selected brand and mailbox.
function companies(rows){
  const firms=new Map();
  for(const {t} of rows){
    const order=orderOf(t);
    const name=order.company?.normalize('NFKC').trim().replace(/\s+/g,' ');
    const key=name?'company:'+name.toLowerCase():'contact:'+order.customer_id;
    if(!firms.has(key))firms.set(key,{name,orders:new Map(),people:new Set(),date:t.date,count:0});
    const firm=firms.get(key);
    if(!firm.orders.has(order.id)){
      firm.orders.set(order.id,{order,threads:[]});
      for(const c of order.contacts)firm.people.add(c.id);
    }
    firm.orders.get(order.id).threads.push(t);firm.count++;
  }
  return [...firms.values()];
}
function soldRow(firm){
  const box=el('details','','company-row'),summary=el('summary');
  const first=firm.orders.values().next().value.order;
  const contact=first.contacts.find(p=>p.id===first.customer_id);
  const label=firm.name||((contact?.name||contact?.email||'客户 #'+first.customer_id)+' · 公司待补充');
  const title=el('span','','company-title');
  title.append(el('strong',label),el('small',firm.orders.size===1?first.title:'点击查看各单需求与联系人'));
  summary.append(title,el('span',firm.orders.size+' 单','order-count'),el('span',firm.people.size+' 位联系人'),
    el('span',firm.count+' 条往来'),el('time','最近 '+firm.date.slice(0,10)));
  box.append(summary);
  box.ontoggle=()=>{
    if(!box.open||box.children.length>1)return;
    for(const {order,threads} of firm.orders.values()){
      const row=el('section','','order-row'),link=el('a','查看询盘 ↗');
      link.href='/crm?site='+site+'&view=deals&deal='+order.id;
      const head=el('div','','between');
      head.append(el('strong',order.title),link);
      const people=el('div','','order-people');
      for(const person of order.contacts){
        const a=el('a',person.name||person.email||'客户 #'+person.id);
        a.href='/crm?site='+site+'&view=customers&customer='+person.id;
        a.title=person.email||person.name;people.append(a);
      }
      row.append(head,people);
      for(const t of threads){
        const button=el('button','','thread-link');
        button.append(el('span',t.peer||t.name||'往来地址待核对'),el('span',t.subject||'（无主题）'),el('small',t.account),el('time',t.date.slice(0,16)));
        button.onclick=()=>detail(t,'history',t);row.append(button);
      }
      box.append(row);
    }
  };
  return box;
}
function drawProgress(rows){
  const groups={active:[],won:[],review:[],closed:[],trash:[]};
  for(const row of rows)groups[row.t.trashed?'trash':groupFor(codeOf(row.t))].push(row);
  const firms=companies(groups.won);
  const orders=firms.reduce((n,f)=>n+f.orders.size,0);
  const named=firms.filter(f=>f.name).length;
  const labels={active:'进行中',won:'已成交',review:'待复核',closed:'已关闭',trash:'回收站'};
  const filter=$('state').value;
  const first=Object.keys(groups).find(k=>k!=='trash'&&groups[k].length)||'active';
  const current=filter?groupFor(filter):progress||first;
  for(const b of $('pipelineTabs').children){
    const k=b.dataset.group;
    b.textContent=labels[k]+' '+(k==='won'?named+' 家 · '+orders+' 单':groups[k].length+' 条');
    b.setAttribute('aria-pressed',String(k===current));
  }
  const cards=$('cards');
  cards.classList.toggle('won-list',current==='won');
  cards.classList.toggle('trash-list',current==='trash');
  $('state').hidden=current==='trash';
  $('empty').querySelector('h2').textContent=current==='trash'?'回收站中没有符合条件的往来':'暂无符合条件的记录';
  const selected=groups[current].filter(r=>!filter||codeOf(r.t)===filter);
  $('hint').textContent={
    active:'按往来展示，同一客户的不同需求分别跟进。点击卡片核对进度。',
    won:'按 CRM 主联系人公司名统计，每个已成交询盘计一单。点公司查看联系人及往来。'+
      (firms.length>named?' 有 '+(firms.length-named)+' 位主客户未填公司名，仅计单数。':''),
    review:'邮件提示成交但未关联 CRM 已成交询盘的，列入「待核实成交」，不计入成交数。',
    closed:'已流失与非客户往来单独保留，调整邮件阶段不会修改 CRM 订单。',
    trash:'回收站中的往来不再提醒。恢复后按原记录重新计算跟进时间。收到新回复时，往来会自动回到看板。'
  }[current];
  if(current==='won')cards.append(...firms.map(soldRow));
  return selected;
}
for(const b of $('pipelineTabs').children)b.onclick=()=>{
  progress=b.dataset.group;$('state').value='';shownByStage.clear();render();
};
function render(){
  if(!data)return;
  navigation();
  const boxes=data.accounts.filter(b=>!$('account').value||b.account===$('account').value);
  const issues=boxes.filter(b=>!b.enabled||b.error||b.more||!b.last_success).length;
  $('sync').textContent=boxes.length===1?'最近同步 '+(boxes[0].last_success||'暂无记录'):boxes.length+' 个邮箱';
  if(issues)$('sync').textContent+=' · '+issues+' 个邮箱仅有历史记录、同步未完成或已暂停，请核对云端邮箱';
  $('sync').classList.toggle('warn',!!issues);
  $('rows').replaceChildren();$('cards').replaceChildren();
  let rows=entries();
  if(pipeline)rows=drawProgress(rows);
  const total=rows.length,last=Math.max(0,Math.ceil(total/pageSize)-1);
  page=Math.min(page,last);
  $('count').textContent=total+(view==='mail'?' 封邮件':' 条往来');
  if(pipeline){
    $('sync').hidden=!issues;
    if(issues)$('sync').textContent=issues+' 个邮箱同步不完整或已暂停，部分往来可能未显示。';
  }
  $('pages').hidden=board||last===0;$('page').textContent=page+1+' / '+(last+1);
  $('prev').disabled=!page;$('next').disabled=page===last;
  $('list').hidden=board||!total;$('cards').hidden=!board||!total;
  $('empty').hidden=!!total;$('emptyHint').textContent=boxes.length?(pipeline?'尝试切换分组，或清除筛选查看其他往来。':'可调整筛选，或在业务邮件中核对每条往来的用途。'):'请先添加云端邮箱并完成同步。';
  if(pipeline&&$('cards').classList.contains('won-list'))return;
  if(board){
    const groups=new Map();
    if(pipeline){
      const order=['inquiry','pending_quote','quoted','pending_sample','sampled','negotiating','order','other','unconfirmed','review','lost','excluded'];
      rows.sort((a,b)=>order.indexOf(codeOf(a.t))-order.indexOf(codeOf(b.t))||
        (a.t.due||'9999').localeCompare(b.t.due||'9999'));
    }
    for(const r of rows){
      const code=codeOf(r.t);
      if(!groups.has(code))groups.set(code,[]);
      groups.get(code).push(r);
    }
    for(const [code,list] of groups){
      const lane=el('section','','lane'),more=el('button','显示更多','more');
      if(pipeline)lane.dataset.stage=code;
      lane.append(el('h2',stage(list[0].t)+' · '+list.length),more);$('cards').append(lane);
      let start=0;
      more.onclick=()=>{
        const end=!start&&pipeline?shownByStage.get(code)||20:start+20;
        more.before(...list.slice(start,end).map(entry));start=end;more.hidden=start>=list.length;
        if(pipeline)shownByStage.set(code,start);
      };
      more.onclick();
    }
  }else $('rows').append(...rows.slice(page*pageSize,(page+1)*pageSize).map(entry));
}
function field(name,label,type,value='',choices){
  const box=el('label',label),input=el(type==='select'||type==='textarea'?type:'input');
  if(type==='select')options(input,choices,value);
  else{if(type!=='textarea')input.type=type;input.value=value||'';}
  if(type==='textarea'){input.maxLength=2000;input.rows=3;box.className='wide';}
  input.name=name;box.append(input);$('fields').append(box);return input;
}
function historyView(t){
  const box=$('history');box.replaceChildren(el('h3','跟进记录 · '+t.history.length));
  for(const e of t.history){
    const line=el('article');
    const facts=[e.purpose&&e.action==='purpose'?(purposes[e.purpose]||'按邮箱默认'):null,
      e.stage&&data.stages[e.kind||'customer']?.[e.stage],e.next_date&&'下一次 '+e.next_date,
      e.draft_date&&'写稿 '+e.draft_date,e.submitted_date&&'投稿 '+e.submitted_date,approvals[e.approval],e.live_date&&'上线 '+e.live_date,e.url,e.note];
    line.append(el('strong',actions[e.action]||e.action),el('small',e.at),el('p',facts.filter(Boolean).join(' · ')));box.append(line);
  }
  box.append(el('h3','邮件索引 · '+t.messages.length+' 封'));
  for(const m of t.messages){
    const line=el('article');
    line.append(el('strong',m.subject||'（无主题）'),el('small',m.date+' · '+(m.folder==='sent'?'发往 ':'来自 ')+(m.peer||'未知地址')));
    if(m.snippet)line.append(el('p',m.snippet));
    if(m.reason)line.append(el('small',m.reason));
    box.append(line);
  }
}
function edit(mode){
  const t=selection,kind=t.purpose;
  if(t.closed||t.trashed)mode='history';
  editMode=mode;notice('problem');
  for(const b of $('tabs').children){
    b.hidden=b.dataset.edit==='record'&&!Object.hasOwn(data.stages,kind);
    b.disabled=!!(t.closed||t.trashed)&&b.dataset.edit!=='history';
    b.setAttribute('aria-pressed',mode===b.dataset.edit);
  }
  $('fields').replaceChildren();
  $('change').hidden=mode==='history';$('history').hidden=mode!=='history';
  if(mode==='history'){historyView(t);return;}
  if(mode==='follow'){
    const options=t.status==='blocked'?{close:'暂停提醒'}:t.status==='closed'?{reopen:'恢复提醒'}:
      {followed:'标记已跟进',schedule:'安排下次跟进',replied:'确认对方已回复',close:'暂停提醒'};
    const action=field('action','操作','select','',options);
    const date=field('next_date','下次跟进日期','date');
    const hint=el('small','','wide');$('fields').append(hint);
    action.onchange=()=>{
      date.parentElement.hidden=!['schedule','followed'].includes(action.value);
      date.required=action.value==='schedule';
      hint.textContent=action.value==='followed'?'不填下次日期会结束本轮提醒。这里只记录已完成的跟进。':
        action.value==='reopen'?'恢复后仍会核对退订、退信和往来用途。':'';
    };
    action.onchange();
  }else if(mode==='purpose'){
    field('purpose','当前往来用途','select',t.override,{auto:'按邮箱默认',editor:'外链投稿',customer:'询盘客户',prospect:'客户开发',ignore:'不跟进'});
  }else{
    const r=t.record||{};
    field('stage','业务阶段','select',kind==='customer'?t.manual:r.stage,{'':'自动判定',...data.stages[kind]});
    if(kind==='customer')$('fields').append(el('small','仅修改这条往来。成交统计以 CRM 中已关联且已成交的询盘为准。','wide'));
    if(kind==='editor'){
      field('approval','审批','select',r.approval,{'':'尚未审批',...approvals});
      field('draft_date','写稿日期','date',r.draft_date);field('submitted_date','投稿日期','date',r.submitted_date);
      field('live_date','上线日期','date',r.live_date);
      field('url','上线链接','url',r.url).parentElement.className='wide';
      if(/^https?:\/\//i.test(r.url||'')){
        const link=el('a','查看已保存的上线页 ↗');link.href=r.url;link.target='_blank';link.rel='noopener noreferrer';$('fields').append(link);
      }
    }
  }
  field('note','备注','textarea',mode==='record'?(t.record?.note||''):'');
}
function detail(t,mode,m){
  selection=t;
  $('trashThread').hidden=!pipeline||!!t.closed||!!t.second;
  $('trashThread').textContent=t.trashed?'恢复往来':'删除往来';
  $('trashThread').classList.toggle('restore',!!t.trashed);
  $('identity').textContent=brands[site]+' · '+purposes[t.purpose]+' · '+t.account;
  $('title').textContent=m.subject||'（无主题）';
  $('contact').textContent=[m.name,m.peer,m.date].filter(Boolean).join(' · ');
  $('current').textContent=t.label+(t.due?' · '+t.due:'')+(t.stage?' · '+(codeOf(t)==='unconfirmed'?'待核实成交':data.stages[t.purpose][t.stage]||t.stage):'');
  if(t.closed){
    const order=el('a','在 CRM 核对阶段 →');
    order.href='/crm?site='+site+'&view=deals&deal='+t.deal_id;
    $('current').replaceChildren(t.label+'。已停止二次跟进。',order);
  }
  if(t.second)$('current').append('。开发信有第二封任务，请到定时开发信核对或暂停。');
  if(t.trashed&&!pipeline){
    const link=el('a','打开回收站 →');
    link.href='/pipeline?site='+site+'&state=trash';$('current').append(' · ',link);
  }
  const box=data.accounts.find(b=>b.account===t.account);
  $('mailbox').hidden=!box?.id;
  $('mailbox').href='/cloud-mail?site='+site+'&id='+encodeURIComponent(box?.id||'');
  edit(mode);$('detail').showModal();$('detail').scrollTop=0;
}
async function api(body){
  const options={cache:'no-store',redirect:'error'};
  if(body)Object.assign(options,{method:'POST',headers:{'Content-Type':'application/json','X-ExportCRM':'1'},body:JSON.stringify(body)});
  const response=await fetch('/api/business'+(body?'':'?site='+site+(pipeline?'&view=pipeline':'')),options);
  const result=await response.json();
  if(!response.ok||result.error)throw Error(result.error||'无法读取云端数据。');
  return result;
}
async function load(initial=false,saved=false){
  const current=initial?(params.get('account')||'').toLowerCase():site===$('site').value?$('account').value:'';
  const n=++version;site=$('site').value;data=null;
  loadDates();
  $('workspace').hidden=$('addStage').hidden=true;$('rows').replaceChildren();$('cards').replaceChildren();$('account').replaceChildren();
  $('reload').disabled=true;navigation();notice('status','正在读取 '+brands[site]+' 的云端记录…');
  try{
    const response=await api();
    if(n!==version)return;
    if(response.site!==site||!Array.isArray(response.threads))throw Error('站点或业务数据不一致。');
    data=response;configure(initial,current);render();
    notice('status',typeof saved==='string'?saved:saved?'已保存到 '+brands[site]+'，未发送邮件。':'');
    const target=initial&&params.get('id');
    if(target&&view==='mail'){
      const t=data.threads.find(t=>t.messages.some(m=>String(m.id)===target));
      if(t)detail(t,params.get('follow')==='1'?'follow':'history',t.messages.find(m=>String(m.id)===target));
      else notice('status','未找到当前品牌下的邮件，请核对链接。',true);
    }
  }catch(e){if(n===version)notice('status',(saved?'已保存，刷新列表失败。':'')+(e instanceof SyntaxError?'请重新登录。':e.message),true);}
  finally{if(n===version)$('reload').disabled=false;}
}
function changeTrash(t){
  if(!pipeline||!t||t.closed||t.second||saving||!data?.threads.includes(t))return;
  const action=t.trashed?'restore':'trash';
  if(!t.trashed&&!confirm('将这条往来移入回收站？\n\n'+brands[site]+' · '+t.account+'\n'+(t.peer||'联系人待核对')+'\n'+
    (t.subject||'无主题')+'\n\n这条往来共 '+t.messages.length+' 封邮件，将从业务进展和邮件提醒中移除。原邮件和 CRM 记录保留，可随时恢复。'))return;
  const dialog=$('detail').open?$('detail'):null;
  const {account,thread,anchor,version}=t;
  save(dialog,{action,account,thread,anchor,version},dialog?'problem':'status');
}
$('trashThread').onclick=()=>changeTrash(selection);
async function save(dialog,body,error){
  if(saving||!data||data.site!==site||site!==$('site').value)return;
  const changing=body.action==='trash'||body.action==='restore';
  const position=window.scrollY;
  const laneTops=new Map(Array.from($('cards').children,l=>[l.dataset.stage,l.scrollTop]));
  if(changing){
    progress=$('pipelineTabs').querySelector('[aria-pressed=true]').dataset.group;
    $('site').disabled=$('reload').disabled=true;
  }
  const surface=dialog||$('workspace');
  saving=true;surface.inert=true;notice(error,'保存中…');
  try{
    const result=await api({...body,site});
    if(result.site!==site||!result.ok)throw Error('未能确认保存结果，请刷新核对。');
    dialog?.close();
    await load(false,changing?(body.action==='trash'?'已移入回收站，可在「回收站」恢复。':'往来已恢复，跟进提醒已重新计算。'):true);
    if(changing){
      for(const lane of $('cards').children)lane.scrollTop=laneTops.get(lane.dataset.stage)||0;
      window.scrollTo(0,position);
    }
  }catch(e){notice(error,e instanceof SyntaxError?'请重新登录并核对记录。':e.message,true);}
  finally{
    saving=false;surface.inert=false;
    if(changing)$('site').disabled=$('reload').disabled=false;
  }
}
$('change').onsubmit=e=>{
  e.preventDefault();const t=selection;
  const body=Object.fromEntries(new FormData(e.target));
  if(editMode==='purpose')body.action='purpose';
  if(editMode==='record'){body.action=t.purpose==='customer'?'stage':'outreach';body.kind=t.purpose;}
  save($('detail'),{...body,account:t.account,thread:t.thread,anchor:t.anchor,version:t.version},'problem');
};
for(const button of $('tabs').children)button.onclick=()=>edit(button.dataset.edit);
for(const id of ['detail','newStage'])$(id).oncancel=e=>{if(saving)e.preventDefault();};
$('close').onclick=()=>$('detail').close();
$('addStage').onclick=()=>{
  $('stageTitle').textContent=brands[site]+' · '+views[view]+'新增阶段';
  $('stageLabel').value='';notice('stageError');$('newStage').showModal();
};
$('stageForm').onsubmit=e=>{e.preventDefault();save($('newStage'),{action:'addStage',kind:view,label:$('stageLabel').value},'stageError');};
$('dismiss').onclick=()=>$('newStage').close();
$('reload').onclick=()=>load();
$('clear').onclick=()=>{clean();render();};
$('prev').onclick=()=>{page--;render();};
$('next').onclick=()=>{page++;render();};
for(const id of ['account','search','folder','purpose','state','time'])$(id).addEventListener(id==='search'?'input':'change',()=>{
  shownByStage.clear();
  if(pipeline&&id==='state')progress='';
  page=0;render();
});
$('site').onchange=()=>{
  clean();$('detail').close();$('newStage').close();selection=null;
  period='';
  const q=new URLSearchParams({site:$('site').value});
  if(view==='editor'||view==='prospect')q.set('kind',view);
  history.replaceState(null,'',location.pathname+'?'+q);load();
};
$('site').value=site;$('heading').textContent=views[view];document.title=views[view]+' · Export CRM';
if(params.has('site')&&(!Object.hasOwn(brands,params.get('site'))||params.getAll('site').length!==1)){
  $('site').selectedIndex=-1;$('reload').disabled=true;notice('status','请选择 Orbit 或 Meadow 的业务邮箱。',true);
}else load(true);
})();
