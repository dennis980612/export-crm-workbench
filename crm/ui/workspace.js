/*! BottleCRM · MIT License
Copyright (c) 2017 MicroPyramid
Copyright (c) 2026 RunCode Inc.

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
'use strict';
const $ = id => document.getElementById(id);
const params = new URLSearchParams(location.search);
const site = params.get('site') === 'meadow' ? 'meadow' : 'orbit';
const profile=window.tdBrands?.[site];
const brand = profile?.name||(site === 'meadow' ? 'Meadow' : 'Orbit');
const grades = {'':'未分级',A:'A 级',B:'B 级',C:'C 级'};
const stage = {new:'新询盘',waiting:'待补资料',review:'评审中',quoted:'已报价',sample:'打样中',won:'成交',lost:'关闭'};
const sources = {manual:'手工登记',mail:'邮件',web:'网站',whatsapp:'WhatsApp',other:'其他'};
const channels = {email:'邮件',phone:'电话',whatsapp:'WhatsApp',note:'内部记录'};
const statusText = {draft:'草稿',sent:'已发出',accepted:'已接受',declined:'已拒绝'};
const specDefaults = site==='orbit'
  ? {coding:'规格',pins:'型号',wiring:'材质',length:'尺寸',qty:'数量'}
  : {drawing:'图纸',alloy:'材料',finish:'表面处理',first_qty:'首单数量',annual_qty:'年用量'};
const specs=Object.fromEntries(Object.keys(specDefaults).map((key,i)=>[key,profile?.fields?.[i]||specDefaults[key]]));
const views = {register:'客户登记表',customers:'客户档案',deals:'询盘项目',kanban:'商机看板',due:'跟进日程',quotes:'报价记录'};
const closed = s => s==='won' || s==='lost';
const emailUrl = id => '/mail?site='+site+'&id='+id;
const label = c => (c.company ? c.name+' · '+c.company : c.name)+(c.archived?'（已删除）':'');
const quotation = q => q.number+' · V'+q.revision;
let state, customers, deals, current;
let customerDeals, dealQuotes, dealLogs, dealEmails;
function addRelated(index,key,row) {
  if (!index.has(key)) index.set(key,[]);
  index.get(key).push(row);
}
function groupByDeal(rows) {
  const index=new Map();
  for (const row of rows) addRelated(index,row.deal_id,row);
  return index;
}
let view = 'deals', selected;
const filters=['search','stage','gradeFilter','sourceFilter'].map($);
const remembered={};
let when='', lanePages={};
function dateAfter(days=0) {
  return new Date(Date.now()+8*3600000+days*86400000).toISOString().slice(0,10);
}
// Adapted from BottleCRM frontend/src/lib/v2/deal-next-step.ts, 2e9ad595a5f3e33346c8aaa80961682850227529.
// MIT · Copyright (c) 2017 MicroPyramid, 2026 RunCode Inc. Cloud CRM uses Beijing calendar dates.
function dealNextStep(d, today=dateAfter()) {
  if (closed(d.stage) || d.next_step === undefined) return null;
  if (!d.next_step) return {text:'尚未安排下一步',late:false};
  const late = !!d.due && d.due<today;
  const due = d.due===today ? '今天' : d.due || '未定日期';
  return {text:d.next_step+' · '+due+(late?' 已逾期':''),late};
}
function el(tag,text,cls) {
  const e = document.createElement(tag);
  if (text!=null) e.textContent = text;
  if (cls) e.className = cls;
  return e;
}
function btn(text,click,id,cls='btn') {
  const b = el('button',text,cls);
  b.type='button';
  if (id) b.id=id;
  b.onclick=click;
  return b;
}
function options(select,values) {
  for (const [key,value] of Object.entries(values)) select.add(new Option(value,key));
}
function notice(text,error=false) {
  $('notice').hidden = !text;
  $('notice').textContent = text;
  $('notice').classList.toggle('error',error);
}
/* @cloud-api */
  customers = new Map([...state.customers,...(state.recordTrash?.customer||[])].map(c=>[c.id,c]));
  deals = new Map(state.deals.map(d=>[d.id,d]));
  customerDeals=new Map();
  indexParticipants();
  orderPanel.index(state.orders||[]);
  dealQuotes=groupByDeal(state.quotes);
  dealLogs=groupByDeal(state.logs);
  dealEmails=groupByDeal(state.emails);
  if ($('readSheet')) readerReady();
  window.refreshQuoteTools?.();
  state.kanban=[...deals.values()];
  $('board').hidden=false;
  updateCounts();
}
function updateCounts(){
  const open = state.deals.filter(d=>!closed(d.stage));
  state.due = open.filter(d=>d.due);
  // A contact and a deal can have the same numeric id. Only the presentation key is negative.
  for(const c of state.customers)if(c.due)state.due.push({id:-c.id,customer_id:c.id,contactReminder:c,due:c.due,next_step:c.next_step});
  const today=dateAfter(),dueCount=state.due.filter(r=>r.due<=today).length;
  const {named}=firmCounts(state.customers,c=>c.company);
  const hints = {customers:state.customers.length+' 位联系人',deals:open.length+' 个进行中',due:'今天及逾期',
    quotes:state.quotes.filter(q=>q.is_latest).length+' 份当前版本'};
  for (const b of document.querySelectorAll('[data-view]')) {
    const key = b.dataset.view;
    if(key==='register')continue;
    b.querySelector('b').textContent = key==='customers'?named+' 家':key==='due'?dueCount:state[key].length;
    if(key==='customers')b.title=contactCount(state.customers);
    if (hints[key]) b.querySelector('small').textContent = hints[key];
    b.querySelector('small').hidden=!state[key].length;
  }
  $('reload').title='当前版本 '+state.revision;
}
function dataRow(r) {
  if (r.contactReminder) return [[label(r.contactReminder),r.next_step],['客户',grades[r.contactReminder.grade||'']],[]];
  if (view==='customers') return [[r.name||r.email,companyName(r.company)||'公司待补充'],[r.email,r.phone],[grades[r.grade||''],r.country]];
  if (view==='quotes') return [[quotation(r),deals.get(r.deal_id).title],[r.currency+' '+r.total,r.is_latest?'当前':'历史'],[statusText[r.status],r.expired?'已过期':r.valid_until,r.expired]];
  const next=dealNextStep(r);
  const aging = {overdue:'阶段超时',warning:'阶段临期'};
  return [[r.title,contactLine(r)],[stage[r.stage],aging[r.aging],r.aging==='overdue'],
    [next ? r.due || '待排期' : '—',next?.late ? '已逾期' : next && r.due===dateAfter() ? '今天到期' : '',next?.late]];
}
function clearFilters() {
  for (const input of filters) input.value='';
  when='';
  filterChanged();
}
function filterChanged() {
  selected=undefined;
  lanePages={};
  $('lanes').scrollLeft=0;
  $('list').parentElement.scrollTop=0;
  render();
}
function initialView() {
  if (params.has('mail') || params.has('deal')) return 'deals';
  const key=params.get('view');
  return Object.hasOwn(views,key) ? key : location.hash==='#kanban'?'kanban':'deals';
}
function recordLocation(id) {
  const query=new URLSearchParams({site,view});
  const field={customers:'customer',deals:'deal',quotes:'quote'}[view];
  if(field&&id)query.set(field,id);
  const url='/crm?'+query;
  if(location.pathname+location.search+location.hash!==url)history.replaceState(null,'',url);
}
function switchTo(key,id) {
  remembered[view]={selected,when,lanePages,values:filters.map(f=>f.value),left:$('lanes').scrollLeft,top:$('list').parentElement.scrollTop};
  // A direct link must show its target even when an old filter would hide it.
  const saved=id===undefined ? remembered[key] : null;
  view=key;
  if(showRegister(key)){recordLocation();return;}
  when=saved?.when||'';
  lanePages=saved?.lanePages||{};
  selected=id===undefined ? saved?.selected : id;
  filters.forEach((input,i)=>input.value=saved?.values[i]||'');
  $('exportKind').value=view==='kanban'?'deals':view;
  exportLink();
  for (const b of document.querySelectorAll('[data-view]')) b.setAttribute('aria-pressed',b.dataset.view===view);
  $('listTitle').textContent=views[view];
  $('stage').hidden=!['deals','due','kanban'].includes(view);
  $('sourceFilter').hidden=$('stage').hidden;
  $('deadlines').hidden=$('stage').hidden;
  $('search').placeholder=view==='customers'?'搜索姓名、公司、邮箱、国家':view==='quotes'?'搜索报价编号、项目或客户':view==='due'?'搜 #编号、联系人、职责或规格':'搜 #编号、订单号、联系人或规格';
  $('list').parentElement.hidden=view==='kanban';
  $('kanban').hidden=view!=='kanban';
  const cols = {customers:['联系人 / 公司','联系方式','等级 / 国家'],quotes:['编号 / 版本','金额','状态 / 有效期']};
  $('cols').replaceChildren(...(cols[view]||['项目 / 客户','阶段','下次跟进']).map(name=>el('th',name)));
  render();
  if (view==='kanban' && saved) $('lanes').scrollLeft=saved.left;
  else if(view!=='kanban') {
    const table=$('list').parentElement;
    const row=$('rows').querySelector('tr.active');
    table.scrollTop=saved?.top||0;
    if(row && (row.offsetTop<table.scrollTop||row.offsetTop+row.offsetHeight>table.scrollTop+table.clientHeight))table.scrollTop=row.offsetTop-$('cols').offsetHeight;
  }
}
function pageControls(node,index,count,label,move) {
  node.hidden=count<2;
  if(node.hidden)return;
  const prev=btn('‹',()=>move(index-1));
  const next=btn('›',()=>move(index+1));
  prev.disabled=!index;
  next.disabled=index===count-1;
  prev.setAttribute('aria-label',label+'上一页');
  next.setAttribute('aria-label',label+'下一页');
  node.title=label+' · 第 '+(index+1)+' / '+count+' 页';
  node.replaceChildren(prev,el('span',(index+1)+' / '+count),next);
}
function render() {
  if(view==='register')return;
  const key=companyId($('search').value);
  const inquiryId=['deals','due','kanban'].includes(view)&&key.match(/^#\s*([1-9]\d*)$/);
  const grade=$('gradeFilter').value, source=$('sourceFilter').value, stageFilter=$('stage').value;
  const filtered=key||stageFilter||grade||source||when;
  $('clearFilters').hidden=!filtered;
  let list = state[view].filter(row=>{
    if (stageFilter && row.stage!==stageFilter) return false;
    if (source && row.source!==source) return false;
    const d=view==='quotes' ? deals.get(row.deal_id) : row;
    const c=view==='customers' ? row : customers.get(d.customer_id);
    if (grade && (view==='customers' ? (c.grade||'none')!==grade :
        !dealParticipants(d).some(p=>(customers.get(p.customer_id)?.grade||'none')===grade)))return false;
    if (!key) return true;
    if (inquiryId) return String(row.id)===inquiryId[1];
    return companyId([c.name,c.company,c.phone,c.email,c.country,d.title,d.next_step,row.number,['deals','kanban'].includes(view)?orderPanel.number(d.id):'',
      ...(view==='customers'?[]:contactTerms(d)),
      ...Object.values(d.specs||{}),...(row.items||[]).map(i=>i.name)].join(' ')).includes(key);
  });
  if (['deals','due','kanban'].includes(view)) {
    const today=dateAfter(),week=dateAfter(7);
    const period=d=>closed(d.stage)||!d.due?'':d.due<today?'late':d.due===today?'today':d.due<=week?'week':'';
    const counts={'':list.length,late:0,today:0,week:0};
    for(const row of list){
      const k=period(row);
      if (k) counts[k]++;
    }
    for (const b of $('deadlines').children){
      b.setAttribute('aria-pressed',b.dataset.when===when);
      b.querySelector('b').textContent=counts[b.dataset.when];
    }
    if (when) list=list.filter(d=>period(d)===when);
    list.sort((a,b)=>closed(a.stage)-closed(b.stage) || (a.due||'').localeCompare(b.due||'') || b.id-a.id);
  } else if(view==='customers'){
    list.sort((a,b)=>Number(!!companyId(b.company))-Number(!!companyId(a.company))||b.id-a.id);
  } else list.sort((a,b)=>b.id-a.id);
  $('rows').replaceChildren();
  $('total').textContent=view==='customers'?contactCount(list):view==='kanban'?projectCount(list):list.length+' 条';
  $('blank').hidden=!!list.length;
  showMailBoard(view==='kanban'&&!filtered&&!list.length);
  $('summary').hidden=!list.length;
  if(!list.length||view==='kanban'||selected===null)recordLocation();
  const size=40;
  const companies=view==='customers'?[...companyGroups(list,c=>c).values()]:null;
  const index=companies?companies.findIndex(group=>group.some(r=>r.id===selected)):list.findIndex(r=>r.id===selected);
  const page=Math.floor(Math.max(0,index)/size);
  pageControls($('recordPages'),page,view==='kanban'?0:Math.ceil((companies||list).length/size),views[view],i=>{
    selected=(companies?companies[i*size][0]:list[i*size]).id;
    $('list').parentElement.scrollTop=0;
    render();
  });
  $('recordNav').hidden=$('deadlines').hidden&&$('recordPages').hidden;
  if (view==='kanban') {
    current=null;
    $('summary').hidden=true;
    showBoard(list);
    if (list.length) return;
  }
  if (!list.length) {
    current=null;
    $('blank').querySelector('h3').textContent=filtered?'没有匹配的记录':{
      customers:'还没有客户',deals:'还没有询盘',kanban:'还没有商机',due:'还没有跟进安排',quotes:'还没有报价'
    }[view];
    $('blank').querySelector('p').textContent=filtered ? '尝试其他关键词，或清除筛选后查看全部记录。' : {
      customers:'先添加一位联系人，或用「导入历史」批量登记。',
      deals:state.customers.length?'选择已有客户新建询盘。':'先登记客户，再记录需求和下次跟进日期。已有清单可直接导入。',
      kanban:'添加询盘后，商机会按当前阶段显示。',due:'在客户档案或询盘中点「设置提醒」，即可安排跟进日期。',quotes:'打开一条询盘，填写价格、有效期和条款。'
    }[view];
    $('getStarted').textContent=filtered?'清除筛选':view==='customers'||!state.customers.length?'新建客户':view==='deals'?'新建询盘':'查看询盘';
    $('getStarted').onclick=()=>filtered?clearFilters():view==='customers'||!state.customers.length?customerForm():view==='deals'?dealForm():switchTo('deals');
    return;
  }
  const focus=list.find(v=>v.id===selected)||list[0];
  if(companies){
    for(const group of companies.slice(page*size,(page+1)*size)){
      if(group.length===1){recordRow(group[0]);continue;}
      const header=$('rows').insertRow(),cell=header.insertCell(),key=customerKey(group[0]);
      header.className='company-group';cell.colSpan=3;
      const people=group.map(row=>recordRow(row,true));
      const toggle=btn('',()=>show(toggle.getAttribute('aria-expanded')!=='true'),'','company-toggle');
      const projects=companyProjects.get(key)||[];
      toggle.append(el('strong',companyName(group[0].company)||pendingTeam(group[0])?.title),el('span',group.length+' 位联系人 · '+projects.length+' 条询盘'));
      cell.append(toggle);
      function show(visible){
        toggle.setAttribute('aria-expanded',String(visible));
        for(const tr of people)tr.hidden=!visible;
      }
      show(!!filtered||group.includes(focus));
    }
  }else for(const row of list.slice(page*size,(page+1)*size))recordRow(row);
  if (selected===null) {
    current=null;
    $('summary').hidden=true;
    $('summary').replaceChildren();
    return;
  }
  detail(focus);
}
function recordRow(r,grouped=false){
    const tr=$('rows').insertRow();
    tr.dataset.id=r.id;
    tr.dataset.stage=r.stage||r.status||'';
    dataRow(r).forEach(([v,sub,warn],i)=>{
      const td=tr.insertCell();
      td.append(el(i?'span':'button',v||'—',warn?'warn':''));
      if (sub&&(!grouped||i)) td.append(el('small',sub,warn?'warn':''));
    });
    reminderCell(tr,r);
    tr.onclick=()=>{
      detail(r);
      if (matchMedia('(max-width:970px)').matches) $('summary').scrollIntoView({block:'start'});
    };
    return tr;
}

function showBoard(list) {
  const lanes=$('lanes');
  const left=lanes.scrollLeft;
  const groups=new Map(),fragment=document.createDocumentFragment();
  for (const d of list) addRelated(groups,d.stage,d);
  lanes.hidden=!list.length;
  for (const [code,title] of Object.entries(stage)) {
    if ($('stage').value && $('stage').value!==code) continue;
    const lane=el('section',null,'stage-lane');
    lane.dataset.stage=code;
    renderLane(lane,code,title,groups.get(code)||[]);
    fragment.append(lane);
  }
  lanes.replaceChildren(fragment);
  lanes.scrollLeft=left;
}
function renderLane(lane,code,title,projects) {
    const today=dateAfter();
    const head=el('h3',title);
    head.append(el('span',projects.length?projectCount(projects,code==='won'):'0'));
    lane.replaceChildren(head);
    const firms=[...companyGroups(projects,d=>customers.get(d.customer_id)).values()];
    const size=8,count=Math.ceil(firms.length/size);
    const page=lanePages[code]=Math.max(0,Math.min(lanePages[code]||0,count-1));
    const control=el('div',null,'page-controls');
    pageControls(control,page,count,title,i=>{
      lanePages[code]=i;
      renderLane(lane,code,title,projects);
      const [prev,next]=lane.querySelectorAll('.page-controls button');
      const same=i>page?next:prev;
      (same.disabled?lane.querySelector('.page-controls button:enabled'):same).focus({preventScroll:true});
    });
    lane.append(control);
    for(const group of firms.slice(page*size,(page+1)*size)){
      const first=customers.get(group[0].customer_id);
      const block=el('div',null,'company-opportunities');
      const heading=el('div',null,'company-caption');
      const company=companyPeople.get(customerKey(first))?.[0]||first;
      heading.append(el('strong',companyName(company.company)||first.name||first.email));
      if(group.length>1)heading.append(el('small',group.length+' 项'));
      block.append(heading);
      for(const d of group){
      const c=customers.get(d.customer_id), next=dealNextStep(d,today);
      const card=btn('',()=>{
        switchTo('deals',d.id);
        $('summary').scrollIntoView({block:'nearest'});
      },'','deal-card');
      card.dataset.id=d.id;
      const meta=el('div',null,'between');
      meta.append(el('small',sources[d.source]),el('small',grades[c.grade||''],'grade '+(c.grade||'')));
      const people=dealParticipants(d);
      card.append(meta,el('strong',d.title),el('span',(c.name||c.email||'联系人待核对')+(people.length>1?' · 共 '+people.length+' 人':'')));
      if (next) {
        card.append(el('small',d.next_step||'尚未安排下一步','step'));
        const wrapper=el('div',null,'remind-card');
        wrapper.append(card,reminderShortcut('deal',d,today));
        block.append(wrapper);
      }else block.append(card);
      }
      lane.append(block);
    }
    if (!projects.length) lane.append(el('small','暂无商机','no-deals'));
}

function detail(row) {
  if(selected===null)notice('');
  current=row;
  selected=row.id;
  recordLocation(selected);
  for (const tr of $('rows').rows) tr.classList.toggle('active',+tr.dataset.id===selected);
  const panel=$('summary');
  panel.hidden=false;
  panel.replaceChildren();
  const actions=el('div',null,'tools');
  const info=(title,items)=>{
    const dl=el('dl');
    if (title) panel.append(el('h4',title));
    for (const [k,v] of Object.entries(items)) if (v) dl.append(el('dt',k),el('dd',v));
    panel.append(dl);
  };
  const link=(label,key,id)=>btn(label,()=>switchTo(key,id),'','link');
  if (view==='customers'||row.contactReminder) {
    row=row.contactReminder||row;
    panel.append(el('h3',label(row)),reminderPanel('customer',row));
    if(view==='customers')contactSwitcher(panel,row);
    info('',{'客户等级':grades[row.grade||''],'电子邮箱':row.email,'电话':row.phone,'国家':row.country,'备注':row.note,'登记时间':row.created});
    actions.append(btn('编辑客户',()=>customerForm(row),'editCustomer'),btn('为此客户建询盘',()=>dealForm(null,row.id),'addDeal','btn primary'));
    if ($('quoteTools')) actions.append(btn('客户历史价格',()=>openPriceBook(row.id),'customerPrices'));
    actions.append(btn('关联已有询盘',()=>linkContact(row),'joinProject'));
    const mailHistory=participantHistory(row);
    if(mailHistory)actions.append(mailHistory);
    actions.append(btn('删除客户',()=>recycle('customer',row),'deleteCustomer','btn recycle'));
    panel.append(actions);
    orderPanel.customer(panel,row);
    customerHistory(panel,row);
    return;
  }
  const d=view==='quotes'?deals.get(row.deal_id):row;
  const c=customers.get(d.customer_id);
  const quotes=(dealQuotes.get(d.id)||[]).sort((a,b)=>b.id-a.id);
  if (view==='quotes') {
    panel.append(el('h3',quotation(row)+(row.is_latest?'':' · 历史版本')),link(d.title+' · '+label(c),'deals',d.id));
    const amount=el('div',null,'quote-amount');
    amount.append(el('span','含税总额'),el('strong',row.currency+' '+row.total),
      el('small',statusText[row.status]+' · 有效期至 '+row.valid_until+(row.expired?' · 已过期':''),row.expired?'warn':''));
    panel.append(amount,costSummary(row));
    actions.append(imageButton('quote',row,quotation(row)+' · '+label(c)));
    actions.append(btn('导出报价 / PI',e=>exportSavedQuote(row,e.currentTarget),'exportQuote','btn primary'),
      btn('打印英文报价',e=>printQuote(row,e.currentTarget),'printQuote','btn'));
    if (row.is_latest) {
      if (row.status==='sent' || row.status==='draft' && !row.expired) actions.append(btn('更新状态',()=>statusForm(row),'changeStatus'));
      if (row.status!=='accepted') actions.append(btn('修订报价',()=>quoteForm(d,row),'revise'));
    }
    if ($('quoteTools')){
      actions.append(btn('利润与最低价',()=>openPriceBook(c.id,row.id),'quoteProfit'));
      if(row.is_latest&&row.status==='sent')actions.append(btn('跟进设置',()=>editReminder(row),'quoteReminder'));
    }
    actions.append(btn('删除报价',()=>recycle('quote',row),'deleteQuote','btn recycle'));
    if(!row.is_latest&&!quotes.some(q=>q.number===row.number&&q.is_latest))panel.append(el('small','最新版本在 CRM 回收站，请恢复后再修订。','warn'));
    panel.append(actions,el('small','导出前请核对买方资料、产品明细和条款。成本、供应商、内部备注及留档图片不对外展示。','print-tip'));
    info('',{'报价日期':row.issued_on||row.created?.slice(0,10),'发出日期':row.sent_on,'已确认回复':row.reply_on,'自定跟进':row.follow_on,'未税净额':row.net,'税额':row.tax_amount,'条款':row.terms,'内部备注':row.note,'登记时间':row.created});
    const originMail=/^报价来源 · 邮件 #([1-9]\d{0,15}) · /.exec(row.note||'');
    if(originMail){
      const sourceLink=el('a','查看来源邮件 ↗','link');
      sourceLink.href=emailUrl(originMail[1]);
      panel.append(sourceLink);
    }
    const wrap=el('div',null,'table-wrap'), table=el('table');
    const head=table.createTHead().insertRow();
    for (const name of ['项目','数量','单价','折扣 %','税 %','含税额']) head.append(el('th',name));
    const body=table.createTBody();
    for (const item of row.items) {
      const tr=body.insertRow();
      for (const k of ['name','qty','unit_price','discount','tax','total']) tr.insertCell().textContent=item[k];
    }
    wrap.append(table);
    panel.append(el('h4','报价明细 · '+row.currency),wrap);
    panel.append(el('h4','同一报价的版本'));
    for (const q of quotes.filter(q=>q.number===row.number)) panel.append(link(quotation(q)+' · '+q.currency+' '+q.total+' · '+statusText[q.status],'quotes',q.id));
    return;
  }
  const next=dealNextStep(d);
  panel.append(el('h3',d.title),c.archived?el('small',label(c)):link(label(c),'customers',c.id));
  if(next)panel.append(reminderPanel('deal',d));
  actions.append(btn('记录跟进',()=>logForm(d),'newLog','btn primary'),btn('新建报价',()=>quoteForm(d),'newQuote'),btn('编辑询盘',()=>dealForm(d),'editDeal'));
  orderPanel.inquiry(panel,d,c);
  if ($('readSheet')) actions.append(btn('从报价单导入',()=>openReader(d),'readDealPrices'));
  const live=quotes.filter(q=>q.is_latest);
  const costLabel=d.stage==='won'?'报价成本试算':'成本与利润';
  if(live.length===1)actions.append(btn(costLabel,()=>editCosts(live[0]),'dealProfit'));
  else if(!live.length)actions.append(btn(costLabel,()=>quoteForm(d,null,null,true),'dealProfit'));
  actions.append(imageButton('deal',d,d.title+' · '+label(c)));
  actions.append(btn('删除询盘',()=>recycle('deal',d),'deleteDeal','btn recycle'));
  panel.append(actions);
  if(!live.length)verifiedProfitStart(panel,d);
  panel.append(participantDetails(d));
  threadDetails(panel,d);
  info('询盘信息',{'询盘编号':'#'+d.id,'阶段':stage[d.stage],'阶段开始':d.stage_since,'来源':sources[d.source],'登记时间':d.created,
    ...Object.fromEntries(Object.entries(specs).map(([k,v])=>[v,d.specs[k]])),'备注':d.note});
  const latest=live;
  panel.append(el('h4','报价 · '+latest.length));
  for (const q of latest) panel.append(link(quotation(q)+' · '+q.currency+' '+q.total+' · '+statusText[q.status]+(q.expired?' · 已过期':''),'quotes',q.id));
  if(latest.length>1)for(const q of latest)panel.append(btn('成本与利润 · '+quotation(q)+' · '+q.currency,()=>editCosts(q),null,'link'));
  const logs=(dealLogs.get(d.id)||[]).sort((a,b)=>b.created.localeCompare(a.created)||b.id-a.id);
  panel.append(el('h4','跟进记录 · '+logs.length));
  for (const l of logs) {
    const event=el('div',null,'event');event.id='profileLog-'+l.id;
    event.append(el('small',l.created+' · '+channels[l.channel]),deleteLogButton(l),el('p',l.text));
    if (l.due) event.append(el('small',l.next_step+' · '+l.due));
    panel.append(event);
  }
  const emails=dealEmails.get(d.id)||[];
  panel.append(el('h4','关联邮件'));
  const linked=el('div');
  const showMail=btn('查看关联的云端邮件',async()=>{
    showMail.disabled=true;showMail.textContent='正在读取…';
    try{
      const result=await api('crm/linked-mail?site='+site+'&deal='+d.id);
      if(!linked.isConnected)return;
      if(result.site!==site||result.id!==d.id||!Array.isArray(result.items))throw Error('请刷新核对询盘。');
      linked.replaceChildren();
      if(!result.items.length)linked.append(el('small','暂无可用的关联邮件索引。可在云端邮箱展开原邮件，点「关联已有询盘」。'));
      for(const m of result.items){
        const item=el('div',null,'event'),link=el('a',m.record?'查看发件记录 ↗':'查看原邮件 ↗','link');
        link.href='/cloud-mail?'+new URLSearchParams({site,id:m.box,folder:m.folder,...(m.record?{record:m.record}:{open:m.open})});
        item.append(el('strong',m.subject||'（无主题）'),el('small',m.date.slice(0,10)+' · '+(m.folder==='sent'?'已发送':'收件箱')+' · '+m.account),link);
        linked.append(item);
      }
      showMail.textContent='刷新云端关联邮件';
    }catch{showMail.textContent='读取失败，点击重试';}
    finally{showMail.disabled=false;}
  },'crmMailLinks','link');
  panel.append(showMail,linked);
  if(emails.length)panel.append(el('small','历史邮件索引 · '+emails.length));
  for (const m of emails) {
    const a=el('a',m.subject||'（无主题）','link');
    a.href=emailUrl(m.id);
    panel.append(a,el('small',m.date+' · '+(m.folder==='sent'?'已发':'收到')+' · '+m.peer));
    if ($('readSheet')) panel.append(btn('读取这封邮件的报价',()=>openReader(d,m.id),'','link'));
  }
}
function deleteLogButton(log){
  const button=btn('删除记录',()=>recycle('log',log),null,'remove-log');
  button.dataset.deleteLog=log.id;
  button.setAttribute('aria-label','删除跟进记录 · '+log.created);
  return button;
}
function recycle(kind,record){
  const dialog=$('dealRecycle'),list=$('dealRecycleList'),close=$('closeDealRecycle'),confirm=$('confirmDeleteDeal');
  const names={customer:'客户',deal:'询盘',quote:'报价',log:'跟进记录'};
  const hints={
    customer:'暂停此联系人提醒。恢复前，重读和同步同一邮箱的邮件不会重新登记或新增跟进。未勾选的询盘保留原关联和提醒，同公司其他联系人不受影响。',
    deal:'移入回收站后，本单和已关联邮件将停止提醒。订单和收支暂不计入经营汇总，恢复后重新计入。跟进记录、报价和原邮件保留，其他询盘不受影响。',
    quote:'只移入当前报价版本，保留对应成本和图片。其他版本不变，历史版本不会自动升为最新版本。',
    log:'只移入这条跟进记录。原邮件及询盘的跟进日期不变，如需停止提醒请另行取消。'
  };
  const items={deal:state.trash||[],...state.recordTrash};
  $('dealRecycleTitle').textContent=(record?'删除'+names[kind]:'CRM 回收站')+' · '+brand;
  $('dealRecycleHint').textContent=record?hints[kind]:'客户与询盘请分别恢复。询盘恢复后原提醒生效，单独删除的报价或跟进记录也会重新出现在这里。';
  $('registerTrash').hidden=!!record;
  $('dealRecycleError').textContent='';
  close.textContent=record?'取消':'关闭';
  close.onclick=()=>dialog.close();
  confirm.hidden=!record;
  confirm.onclick=record?()=>submit(kind,record,confirm):null;
  dialog.oncancel=e=>{if(close.disabled)e.preventDefault();};
  list.replaceChildren();
  function add(type,r){
    const row=el('div',null,'row'),info=el('div');
    const title=r.title||deals.get(r.deal_id)?.title;
    if(type==='customer')info.append(el('strong','#'+r.id+' · '+[r.name,r.company].filter(Boolean).join(' · ')),el('small',r.email||r.phone));
    if(type==='deal')info.append(el('strong','#'+r.id+' · '+title),el('small',stage[r.stage]+' · '+label(customers.get(r.customer_id))));
    if(type==='quote')info.append(el('strong',quotation(r)),el('small',title));
    if(type==='log')info.append(el('strong',title),el('small',r.created),el('p',r.text));
    row.append(info);
    if(!record){
      info.append(el('small','移入时间 '+r.removed));
      const restore=btn('恢复',()=>submit(type,r,restore));
      restore.setAttribute('data-restore-'+type,r.id);
      row.append(restore);
    }
    list.append(row);
  }
  if(record){
    add(kind,record);
    const related=kind==='customer'&&customerDeals.get(record.id);
    if(related?.length){
      list.append(el('strong','同时移入的询盘（可选）'),el('small','勾选后整条询盘都将移入回收站，涉及的其他联系人也看不到该单。客户与询盘需分别恢复。'));
      for(const d of related){
        const option=el('label'),input=el('input'),text=el('div');
        input.type='checkbox';input.value=d.id;
        text.append(el('strong','#'+d.id+' · '+d.title),el('small',stage[d.stage]+' · '+dealParticipants(d).length+' 位联系人 · '+(d.customer_id===record.id?'主联系人':'参与人')));
        option.append(input,text);list.append(option);
      }
    }
  }else{
    for(const type of Object.keys(names)){
      const rows=items[type];
      if(!rows?.length)continue;
      list.append(el('h4',names[type]+' · '+rows.length));
      for(const r of rows)add(type,r);
    }
    if(!list.childElementCount)list.append(el('small','当前品牌的 CRM 回收站为空。'));
  }
  dialog.showModal();
  list.scrollTop=0;
  async function submit(type,row,action){
    if(close.disabled)return;
    const controls=dialog.querySelectorAll('button,input'),title=action.textContent;
    for(const b of controls)b.disabled=true;
    $('dealRecycleError').textContent='';
    action.textContent=record?'正在移入…':'恢复中…';
    try{
      const data={id:row.id,action:record?'trash':'restore'};
      if(type!=='deal')data.kind=type;
      if(kind==='customer')data.deal_ids=Array.from(list.querySelectorAll('input:checked'),n=>Number(n.value));
      const res=await api(type==='deal'?'crm/deal-trash':'crm/record-trash',data);
      dialog.close();
      await load();
      if(record){
        $('summary').replaceChildren();
        switchTo(view);
      }else if(type==='log'){
        switchTo('deals',row.deal_id);
        $('profileLog-'+row.id)?.scrollIntoView({block:'nearest'});
      }else switchTo(type+'s',row.id);
      notice(res.message||(record?'已移入回收站。':'已恢复。'));
      directoryPanel.refresh(true);
    }catch(err){
      if(dialog.open)report('dealRecycleError',err);
      else notice('已提交，请刷新列表核对记录。',true);
    }finally{
      action.textContent=title;
      for(const b of controls)b.disabled=false;
    }
  }
}
$('openDealTrash').onclick=()=>recycle();
$('registerTrash').onclick=()=>{$('dealRecycle').close();openRegister('trash');};
// Build from a customer-facing allowlist. Never clone the CRM detail panel.
function quotationPaper(q,c) {
  const paper=$('quoteLayout').content.firstElementChild.cloneNode(true);
  const status={draft:'DRAFT',sent:'ISSUED',accepted:'ACCEPTED',declined:'DECLINED'};
  const flags=[!q.is_latest && 'SUPERSEDED',q.expired && 'EXPIRED',status[q.status]].filter(Boolean).join(' / ');
  const fields={
    brand,status:flags,company:c.company,contact:c.name,number:q.number,revision:q.revision,
    date:q.issued_on||q.created.slice(0,10),validity:q.valid_until,currency:q.currency,
    reference:q.number+'   ·   Rev. '+q.revision+'   ·   '+q.currency+'   ·   '+flags,
    net:q.net,tax:q.tax_amount,total:q.currency+' '+q.total,terms:q.terms
  };
  for (const target of paper.querySelectorAll('[data-print]')) target.textContent=fields[target.dataset.print];
  if (!q.terms) paper.querySelector('.paper-terms').remove();
  const body=paper.querySelector('tbody');
  for (const item of q.items) {
    const tr=body.insertRow();
    for (const value of [item.name,item.qty,item.unit_price,item.discount+'%',item.tax+'%',item.total]) {
      tr.insertCell().textContent=value;
    }
  }
  return paper;
}
async function printQuote(row,button) {
  button.disabled=true;
  try {
    const fresh=await api('crm?site='+site);
    if (!button.isConnected) return;
    const q=fresh.quotes.find(r=>r.id===row.id);
    const d=fresh.deals.find(r=>r.id===q?.deal_id);
    const c=fresh.customers.find(r=>r.id===d?.customer_id)||fresh.recordTrash?.customer?.find(r=>r.id===d?.customer_id);
    const previous=customers.get(deals.get(row.deal_id).customer_id);
    if (!q || q.number!==row.number || q.revision!==row.revision || !c || c.id!==previous.id ||
        c.name!==previous.name || c.company!==previous.company) {
      throw new Error('报价或客户资料已变化，请刷新后核对。');
    }
    $('quotePaper')?.remove();
    const paper=quotationPaper(q,c);
    document.body.append(paper);
    window.addEventListener('afterprint',()=>paper.remove(),{once:true});
    window.print();
  } catch (err) {
    $('quotePaper')?.remove();
    notice(err.message,true);
  } finally { button.disabled=false; }
}
function field(key,title,value,type='text',required=false,container=$('fields')) {
  const select = typeof type==='object';
  const label = el('label',title+(required?' *':''));
  const input = el(select?'select':type==='textarea'?'textarea':'input');
  input.name=key;
  if (select) options(input,type);
  else if (type==='textarea') {
    input.rows=2;
    input.maxLength=5000;
    label.className='full';
  } else {
    input.type=type;
    input.maxLength=key==='next_step'?500:['phone','country'].includes(key)?100:255;
    if (type==='date') input.max='9999-12-31';
  }
  if (value!=null) input.value=value;
  input.required=required;
  label.append(input);
  container.append(label);
  return input;
}
function applySavedLog(res,dealId){
  const log=res.log,deal=deals.get(dealId);
  if(!deal||log?.site!==site||log.deal_id!==dealId||log.id!==res.id||res.revision!==state.revision+1)return false;
  state.revision=res.revision;
  state.logs.unshift(log);
  addRelated(dealLogs,dealId,log);
  if(log.due)Object.assign(deal,{next_step:log.next_step,due:log.due});
  updateCounts();
  return true;
}
function form(kind,title,hint,submit,images) {
  const canClose=()=>!$('save').disabled&&!images?.busy&&(!images?.files.length||confirm('放弃本次报价及尚未上传的图片？'));
  $('cancel').onclick=()=>{if(canClose())$('editor').close();};
  $('editor').oncancel=e=>{if(!canClose())e.preventDefault();};
  $('fields').replaceChildren();
  $('formTitle').textContent=title+' · '+brand;
  $('formHint').textContent=hint;
  $('problem').textContent='';
  $('save').textContent='保存';
  $('editor').dataset.kind=kind;
  delete $('editor').dataset.imported;
  $('form').onsubmit=async e=>{
    e.preventDefault();
    if ($('save').disabled) return;
    $('problem').textContent='';
    $('save').disabled=$('cancel').disabled=true;
    try {
      const data=Object.fromEntries(new FormData(e.target));
      const body=submit(data);
      if(kind==='log'){
        $('fields').inert=true;
        $('save').textContent='保存中…';
      }
      if(images)images.root.inert=true;
      const res=await api('crm/'+kind,body);
      if ($('editor').dataset.imported)clearSheet();
      const staged=images?.files.splice(0);
      $('editor').close();
      if(staged?.length)openQuoteImages('quote',res.id,images.label,staged);
      if(kind!=='log'||!applySavedLog(res,body.deal_id))await load();
      if (kind==='reminder'||kind==='cost') switchTo('quotes',res.id);
      else if (kind==='log'||(kind==='deal'&&body.id)) render();
      else switchTo(kind+'s',res.id);
      if (kind==='log') notice(body.due?'已记录跟进，下次提醒日期为 '+body.due+'。':'已记录跟进。');
      else notice(res.message||'已保存到云端。');
    } catch(err) {
      if ($('editor').open) report('problem',err);
      else notice('已提交，刷新列表失败。请重新打开本页核对记录。',true);
    } finally {
      if(kind==='log'){
        $('fields').inert=false;
        $('save').textContent='保存';
      }
      if(images)images.root.inert=false;
      $('save').disabled=$('cancel').disabled=false;
    }
  };
}
function openForm(focus) {
  $('editor').showModal();
  $('editor').querySelector('.editor-body').scrollTop=0;
  (focus||$('fields').querySelector('input,select,textarea'))?.focus();
}
function customerForm(c) {
  form('customer',c?'编辑客户':'新建客户','同一品牌内邮箱唯一，可为同一客户建立多个询盘。',data=>({...data,id:c?.id}));
  field('name','联系人',c?.name,'text',true);
  field('company','公司',c?.company);
  field('email','邮箱',c?.email,'email');
  field('phone','电话',c?.phone,'tel');
  field('country','国家 / 地区',c?.country);
  field('grade','客户等级',c?.grade||'',grades);
  field('note','备注',c?.note,'textarea');
  openForm();
}
function dealForm(d,customerId,thread) {
  const chosen=d?.customer_id||customerId||(view==='customers'?current?.id:null)||'';
  if(!d&&customers.get(chosen)?.archived)return recycle();
  if (!d&&!state.customers.length) return customerForm();
  form('deal',d?'编辑询盘':'新建询盘','进行中的项目请填写下一步和跟进日期。',data=>{
    data.customer_id=Number(data.customer_id);
    data.contacts=collectContacts();
    if(detach?.checked)data.thread_id='';
    else if(thread)data.thread_id=thread.id;
    else if(d?.thread_id&&mailThreads.get(d.thread_id)?.customer_id&&
      !data.contacts.some(p=>p.customer_id===mailThreads.get(d.thread_id).customer_id))
      throw Error('请保留邮件需求对应的联系人，或先解除邮件需求关联。');
    data.id=d?.id;
    data.specs={};
    for (const key of Object.keys(specs)) {
      data.specs[key]=data[key];
      delete data[key];
    }
    return data;
  });
  const customer=field('customer_id','主联系人 *',chosen,'hidden');
  if(d&&(d.has_quotes||dealQuotes.has(d.id)))$('formHint').append(' 已有报价，主联系人已锁定，仍可增减其他联系人。');
  const collectContacts=participantEditor(d,customer),detach=threadEditor(d,thread);
  field('title','询盘标题',d?.title,'text',true);
  const select=field('stage','阶段',d?.stage||'new',stage,true);
  field('source','来源',d?.source||'manual',sources);
  const step=field('next_step','下一步',d?d.next_step:'确认需求并首次回复');
  const due=field('due','跟进日期',d?d.due:dateAfter(1),'date');
  select.onchange=()=>{
    const complete=closed(select.value);
    step.disabled=due.disabled=complete;
    step.required=due.required=!complete&&!(d&&!d.due&&!d.next_step&&d.stage===select.value);
  };
  select.onchange();
  $('fields').append(el('h4',brand+' 规格'));
  for (const [key,text] of Object.entries(specs)) field(key,text,d?.specs[key]);
  field('note','备注 / 关闭原因',d?.note,'textarea');
  openForm();
}
function logForm(d,sourceText='',channel='email') {
  const next=dealNextStep(d);
  const hint=next?'当前跟进为「'+next.text+'」。只选日期可沿用原步骤，两项均留空保留原提醒。':'询盘已结束，仅追加往来记录。';
  form('log','记录跟进',d.title+' · '+hint,data=>{
    if (data.due) {
      if (!data.next_step.trim()) data.next_step=d.next_step;
      data.expected_reminder={next_step:d.next_step,due:d.due};
    }
    return {...data,deal_id:d.id};
  });
  field('channel','跟进方式',channel,channels,true);
  const content=field('text','跟进内容',sourceText,'textarea',true);
  if (!closed(d.stage)) {
    const step=field('next_step','新的下一步','');
    const due=field('due','下次跟进日期','','date');
    step.placeholder='留空沿用原步骤';
    step.oninput=()=>{due.required=!!step.value.trim();};
    const shortcuts=el('div',null,'tools full quick-dates');
    for (const days of [1,2,7]) {
      shortcuts.append(btn(days===1?'明天':days+' 天后',()=>{due.value=dateAfter(days);}));
    }
    $('fields').append(shortcuts);
  }
  openForm(content);
}
// Same six-place inputs and half-up cent rounding as the D1 and desktop calculators.
function quoteLine(row) {
  const inputs=row.querySelectorAll('[inputmode=decimal]');
  if ([...inputs].some(input=>!input.validity.valid)) return null;
  const [qty,price,discount,tax]=Array.from(inputs,input=>{
    const [whole,part='']=input.value.split('.');
    return BigInt(whole+part.padEnd(6,'0'));
  });
  const gross=(qty*price+5000000000n)/10000000000n;
  const percent=(value,rate)=>(value*rate+50000000n)/100000000n;
  const off=percent(gross,discount);
  const net=gross-off;
  return {net,off,tax:percent(net,tax)};
}
function amountText(cents) {
  const abs=cents<0n?-cents:cents;
  return (cents<0n?'−':'')+(abs/100n).toLocaleString('en-US')+'.'+String(abs%100n).padStart(2,'0');
}
function quoteForm(d,q,read,showCosts=false) {
  const images=quoteImageDraft(d,!!q);
  const contact=label(customers.get(d.customer_id));
  form('quote',q?'修订 '+quotation(q):'新建报价',contact+' / '+d.title+'。按行折扣后计税。保存不会发送邮件或改变询盘阶段。',data=>{
    const items=Array.from($('items').children,row=>
      Object.fromEntries(Array.from(row.querySelectorAll('input'),i=>[i.name,i.value.trim()])));
    const costs=profit.changes();
    if((costs.length||showCosts)&&!confirm('确认保存'+statusText[data.status]+'报价及已填写的内部成本？不会发送邮件。'))throw Error('尚未保存，请继续核对。');
    return {deal_id:d.id,revise_id:q?.id,items,currency:data.currency,status:data.status,costs:costs.length?costs:undefined,
      issued_on:data.issued_on,valid_until:data.valid_until,terms:data.terms,note:data.note};
  },images);
  const currency=field('currency','报价币种',read?.currency||q?.currency||profile?.currency||'USD',currencyLabels,true);
  field('issued_on','报价日期',read?.issued_on||dateAfter(),'date',true).max=dateAfter();
  const validity=field('valid_until','有效期至',read?read.valid_until||'':q?.valid_until||dateAfter(30),'date',true);
  const warning=el('small','有效期已过。若准备对外报价，请先更新有效期。','validity-note');
  validity.oninput=()=>{ warning.hidden=!validity.value || validity.value>=dateAfter(); };
  validity.oninput();
  field('status','报价状态','draft',statusText,true);
  const items=el('div');
  items.id='items';
  const heading=el('h4');
  const preview=el('div',null,'full');
  preview.id='quotePreview';
  preview.setAttribute('role','status');
  const profit=profitSheet(items,currency,null,showCosts);
  function updatePreview(){
    profit.update();
    heading.textContent='报价明细 · '+currency.value;
    let net=0n,tax=0n,off=0n,missing=0;
    for (const row of items.children) {
      const line=quoteLine(row);
      row.querySelector('.line-total').textContent=line?'含税 '+currency.value+' '+amountText(line.net+line.tax):'金额待填写';
      if (!line) {missing++;continue;}
      net+=line.net;
      tax+=line.tax;
      off+=line.off;
    }
    preview.replaceChildren();
    if (missing) {
      preview.append(el('span','还有 '+missing+' 项金额待核对，请补齐数量、单价、折扣和税率。'));
      return;
    }
    const total=net+tax;
    const detail=el('div',null,'breakdown');
    for (const [name,value] of [['折扣',off],['未税净额',net],['税额',tax]])detail.append(el('span',name+' '+amountText(value)));
    preview.append(detail,el('strong','含税合计 '+currency.value+' '+amountText(total)));
    if (q) {
      const previous=BigInt(q.total.replace('.',''));
      const delta=total-previous;
      const change=q.currency!==currency.value?'币种已切换，不比较差额':delta===0n?'总额未变':'差额 '+(delta>0n?'+':'')+amountText(delta);
      preview.append(el('small','V'+q.revision+' 原金额 '+q.currency+' '+amountText(previous)+' · '+change));
    }
  }
  currency.onchange=items.oninput=updatePreview;
  $('fields').append(warning,heading,items);
  function add(item={qty:'1',tax:'0',discount:'0'},after) {
    const row=el('div',null,'item');
    for (const [key,title] of Object.entries({name:'项目',qty:'数量',unit_price:'单价',discount:'折扣 %',tax:'税率 %'})) {
      const input=field(key,title,item[key],'text',true,row);
      if (key!=='name') {
        input.inputMode='decimal';
        input.maxLength=19;
        input.pattern='(?:[0-9]{1,12}(?:[.][0-9]{1,6})?|[.][0-9]{1,6})';
        input.title='请填写非负数，最多 12 位整数和 6 位小数。';
        input.oninput=()=>{
          const error=key==='qty' && Number(input.value)===0?'数量必须大于零。':
            ['tax','discount'].includes(key) && Number(input.value)>100?'百分比不得超过 100。':'';
          input.setCustomValidity(input.value?error:'');
        };
        input.oninput();
      }
    }
    const actions=el('div',null,'line-actions');
    actions.append(el('span','','line-total'),btn('复制此行',()=>{
      const values=Object.fromEntries(Array.from(row.querySelectorAll('input'),i=>[i.name,i.value]));
      add(values,row);
      updatePreview();
    },null,'duplicate'),btn('移除',()=>{
      if (items.children.length>1) {
        row.remove();
        updatePreview();
      }
      else report('problem',Error('至少保留一个报价项目。'));
    },null,'remove'));
    row.append(actions);
    if (after) after.after(row);
    else items.append(row);
    $('problem').textContent='';
    return row;
  }
  if (read||q) (read||q).items.forEach(item=>add(item));
  else add();
  $('fields').append(btn('＋ 添加项目',()=>{
    const row=add();
    updatePreview();
    row.querySelector('input').focus();
  },'addItem','link full'),preview,profit.root,images.root);
  const draftExport=btn('导出报价 / PI',e=>exportDraftQuote(d,e.currentTarget),'draftExport','btn');
  if(q)draftExport.dataset.quoteId=q.id;
  $('editor').querySelector('.end').prepend(draftExport);
  $('editor').addEventListener('close',()=>draftExport.remove(),{once:true});
  updatePreview();
  field('terms','报价条款（打印可见）',q?.terms,'textarea').placeholder='请使用客户可读的语言填写条款，项目名和条款按原文打印。';
  field('note','内部备注（不打印）',read?.note||q?.note,'textarea');
  if(showCosts){
    $('formTitle').textContent='成本与利润 · '+brand;
    $('formHint').textContent=contact+' / '+d.title+'。填写数量、未税售价和下方成本即可试算。确认保存后才创建报价。';
    $('save').textContent='核对并保存报价';
  }
  if(read?.verifiedLabel)$('formHint').append(' 已带入核价来源「'+read.verifiedLabel+'」，请逐行核对数量和单价，保存前填写有效期。');
  else if(read)$('formHint').append(' 本次只带入勾选行。请核对附加费、有效期和报价状态后再保存。');
  openForm();
}
function statusForm(q) {
  form('quote','更新状态',quotation(q)+' · 当前为「'+statusText[q.status]+'」。仅登记状态，不会发信。',data=>({...data,id:q.id}));
  const choices=q.status==='draft'?{sent:'已发出'}:q.expired?{declined:'已拒绝'}:{accepted:'已接受',declined:'已拒绝'};
  field('status','报价状态','',{'':'请选择',...choices},true);
  openForm();
}
let quoteSource=null,quoteMessage=null,quoteBusy=false,openedImport=false;

function revokeReview(){
  $('checkedPrice').checked=false;
  $('applySheet').disabled=true;
  if(quoteSource){
    $('sheetReview').hidden=true;
    readerNotice('输入已变化，请重新解析。');
    quoteSource=null;
    $('readPrices').textContent='读取报价单';
  }
}
$('sheetFile').onchange=$('sheetText').oninput=revokeReview;
function showQuoteInput(type){
  for(const id of ['File','Text','Mail'])$('read'+id).hidden=id.toLowerCase()!==type;
  for(const tab of $('readerTabs').children)tab.setAttribute('aria-pressed',tab.dataset.read===type);
}
function readerReady(){
  $('readPrices').hidden=false;
  $('readPrices').onclick=()=>openReader();
  if(!openedImport&&/^[1-9]\d{0,15}$/.test(params.get('readmail')||'')){
    openedImport=true;
    openReader(null,Number(params.get('readmail')));
  }
}
function openReader(deal=null,messageId=null){
  if(!state||quoteBusy)return;
  const lastDeal=Number($('sheetDeal').value);
  const newMail=messageId&&messageId!==quoteMessage;
  const newDeal=deal&&lastDeal&&lastDeal!==deal.id;
  if((newDeal||newMail)&&quoteSource){
    if(!confirm('切换来源或询盘将清空之前的报价和勾选，继续吗？'))return;
    clearSheet();
  }
  if(newDeal&&!messageId){
    quoteMessage=null;
    $('sheetList').replaceChildren();
    $('mailOrigin').textContent='';
  }
  $('readerTitle').textContent=brand+' · 报价单与 PO / PI';
  $('readerInfo').textContent='当前浏览器读取，文件与原文不上传。PDF、图片 ≤ 8 MiB，Excel、CSV ≤ 1 MiB。首次 OCR 需在线加载本工作台的中英文模型。';
  const linked=messageId&&state.emails.find(m=>m.id===messageId);
  const suggested=deal?.id||linked?.deal_id||quoteSource?.source.deal_id||Number($('sheetDeal').value)||0;
  if(messageId&&messageId!==quoteMessage){
    clearSheet();
    quoteMessage=messageId;
    $('sheetList').replaceChildren();
    $('mailOrigin').textContent=linked?[linked.date,linked.subject].join(' · '):'邮件编号 '+messageId+'，获取后请先核对主题与收发方向。';
  }
  document.querySelector('[data-read=mail]').hidden=!quoteMessage;
  $('sheetDeal').replaceChildren(new Option('请选择客户与询盘',''));
  for(const d of deals.values())$('sheetDeal').add(new Option(label(customers.get(d.customer_id))+' · '+d.title,d.id));
  if(deals.has(suggested)&&(!newMail||linked))$('sheetDeal').value=String(suggested);
  $('needDeal').hidden=!!deals.size;
  if(!quoteSource||messageId)showQuoteInput(quoteMessage?'mail':'file');
  $('readSheet').showModal();
  $('readSheet').scrollTop=0;
  if(quoteSource)refreshSheet();
}
function clearSheet(){
  quoteSource=null;
  $('readerMessage').hidden=$('sheetReview').hidden=true;
  $('sheetLines').replaceChildren();
  $('orderCheck').replaceChildren();
  $('ocrProof').querySelector('pre').textContent='';
  $('sheetText').value=$('sheetFile').value='';
  $('sheetDeal').value='';
  $('readPrices').textContent='读取报价单';
}
function readerNotice(message,fail=false){
  $('readerMessage').hidden=!message;
  $('readerMessage').classList.toggle('error',fail);
  $('readerMessage').textContent=message;
}
const quoteReader=()=>import('/crm-assets/reader.js');
async function readDocument(input){
  if(quoteBusy)return;
  if(quoteSource){
    $('checkedPrice').checked=false;
    $('applySheet').disabled=true;
    if(!confirm('重新读取会替换上次识别结果，继续吗？'))return;
  }
  quoteBusy=true;
  $('readInputs').disabled=$('closeSheet').disabled=true;
  $('sheetReview').inert=true;
  readerNotice('读取中，请稍候…');
  try{
    const {local}=await quoteReader();
    const result=await local(site,input,readerNotice);
    readerNotice('');
    quoteSource=result;
    $('readPrices').textContent='继续核对';
    renderSheet(result);
  }catch(e){
    readerNotice((e instanceof TypeError||e instanceof SyntaxError?'暂时无法读取，请检查文件、登录状态和网络。':e.message)+(quoteSource?' 已保留上次结果。':''),true);
  }finally{
    $('readInputs').disabled=$('closeSheet').disabled=quoteBusy=false;
    $('sheetReview').inert=false;
  }
}
function renderSheet(result){
  const {source,items,currency,warnings,facts}=result;
  const incoming=source.folder==='inbox';
  const order=!!result.document?.kind;
  $('manualCheckLabel').hidden=order;
  $('manualCheck').value='';
  $('manualCheck').onchange=()=>{
    const kind=$('manualCheck').value;
    if(!kind)return;
    quoteSource={...result,document:{kind,number:'',warnings:['按手动选择的类型核对，请核实原件。'],evidence:[]}};
    renderSheet(quoteSource);
  };
  $('sheetKind').disabled=!!source.cloud;
  $('sheetKind').value=incoming?'reference':'offer';
  $('ocrProof').hidden=!result.ocr_text;
  $('ocrProof').querySelector('pre').textContent=result.ocr_text||'';
  for(const element of [$('sheetCurrency').parentElement,$('sheetKind').parentElement,$('checkedPrice').parentElement,$('applySheet'),$('sheetSelected'),$('lineHint')])element.hidden=order;
  $('sheetLines').hidden=order;
  $('sheetCurrency').value=currency;
  if(source.id)$('sheetDeal').value=source.deal_id?String(source.deal_id):'';
  $('sheetHeading').textContent=items.length+' 项候选 · '+(currency||'待核对币种')+(result.valid_until?' · 有效期至 '+result.valid_until:'');
  $('sheetSource').textContent=[source.name,source.id?(incoming?'对方来信':'我方发件'):'',source.peer,source.date].filter(Boolean).join(' · ');
  const notes=$('sheetWarnings');
  notes.replaceChildren();
  if(incoming)notes.append(el('p','这是收到的邮件，默认只记为参考价，不作为我方报价。'));
  if(source.name==='邮件正文')notes.append(el('p','只识别本封正文，已尝试排除历史引用，请与原邮件核对。'));
  for(const text of warnings)notes.append(el('p',text));
  const extra=$('sheetExtra');
  extra.hidden=!facts.length;
  extra.open=!items.length;
  extra.querySelector('ul').replaceChildren(...facts.map(t=>el('li',t)));
  const lines=$('sheetLines');
  lines.replaceChildren();
  for(const [i,r] of items.entries()){
    const line=el('label'),check=el('input'),desc=el('span');
    check.type='checkbox';check.value=i;
    desc.append(el('strong',r.name),el('small',r.source+' · 折扣 '+r.discount+'% · 税 '+r.tax+'%'));
    line.append(check,desc,el('b',r.qty+' × '+r.unit_price));
    lines.append(line);
  }
  $('sheetReview').hidden=false;
  refreshSheet();
  $('sheetHeading').scrollIntoView({block:'nearest'});
}
function chosenPrices(){
  return Array.from($('sheetLines').querySelectorAll('input:checked'),c=>quoteSource.items[Number(c.value)]);
}
function refreshSheet(){
  $('checkedPrice').checked=false;
  $('applySheet').disabled=true;
  if(!quoteSource)return;
  const selected=chosenPrices(),d=deals.get(Number($('sheetDeal').value));
  const {source}=quoteSource;
  if(source.cloud&&(!d||!contactMatch(d,source.peer))){
    $('sheetMatch').textContent='请先选择已关联该往来邮箱的本品牌询盘。';
    $('checkedPrice').disabled=true;
    $('orderCheck').replaceChildren();
    return;
  }
  if(quoteSource.document?.kind){
    $('sheetMatch').textContent='已识别为单据，仅可对照询盘并记录核对结果。';
    $('checkedPrice').disabled=true;
    renderOrderCheck($('orderCheck'),quoteSource,d||null);
    return;
  }
  $('orderCheck').hidden=true;
  $('orderCheck').replaceChildren();
  const currency=$('sheetCurrency').value;
  const ref=$('sheetKind').value==='reference';
  const info=[];
  const duplicate=new Set(selected.map(r=>r.name.trim().toLowerCase())).size<selected.length;
  if(duplicate)info.push('同一项目只可选择一个数量档，请取消重复勾选。');
  if(source.deal_id&&source.deal_id!==d?.id)info.push('这封邮件属于另一询盘，请切回已关联询盘。');
  if(d&&source.peer&&!contactMatch(d,source.peer))info.push('往来邮箱与联系人邮箱不同，请核对归属。');
  const existing=state.quotes.filter(q=>q.note?.includes(source.fingerprint));
  if(existing.length)info.push('相同来源已登记报价 '+existing.map(quotation).join('、')+'，请勿重复保存。');
  if(state.logs.some(l=>l.text?.includes(source.fingerprint)))info.push('相同来源已有跟进记录。');
  if(!ref&&source.folder==='inbox')info.push('你正将对方来信作为我方报价，请核对。');
  if(d&&!ref&&currency){
    for(const item of selected){
      const old=state.quotes.find(q=>q.deal_id===d.id&&q.currency===currency&&q.is_latest&&q.items.some(r=>r.name===item.name&&Number(r.qty)===Number(item.qty)));
      if(old){
        const prior=old.items.find(r=>r.name===item.name&&Number(r.qty)===Number(item.qty));
        info.push(item.name+' · 同数量历史单价 '+currency+' '+prior.unit_price+'（'+quotation(old)+'）');
      }
    }
  }
  $('sheetMatch').textContent=info.join('\n');
  $('sheetSelected').textContent='已选 '+selected.length+' / '+quoteSource.items.length+' 项。下一步仍可编辑，点击保存后才会登记。';
  $('applySheet').textContent=ref?'带入跟进记录':'带入报价草稿';
  $('checkedPrice').disabled=duplicate||!d||!currency||!selected.length||!!state.offline||!!(source.deal_id&&source.deal_id!==d.id);
}
function applyPrices(){
  if(quoteBusy||!quoteSource||quoteSource.document?.kind||$('checkedPrice').disabled||!$('checkedPrice').checked)return;
  const items=chosenPrices();
  const {source,valid_until}=quoteSource;
  const d=deals.get(Number($('sheetDeal').value)),currency=$('sheetCurrency').value;
  if(!d||!items.length||!currency||d.site!==site||source.site!==site)return;
  if(source.cloud&&(!contactMatch(d,source.peer)||($('sheetKind').value==='reference')!==(source.folder==='inbox')))return;
  const note=['报价来源',source.cloud?'云端邮件线索':source.id?'邮件 #'+source.id:'浏览器输入',source.name,source.date,source.peer,source.fingerprint].filter(Boolean).join(' · ')+'\n'+[...new Set(items.map(i=>i.source))].join('、');
  const reference=$('sheetKind').value==='reference';
  const text=reference?'客户还价 / 参考价 · '+currency+'\n'+items.map(i=>i.name+' · '+i.qty+' × '+i.unit_price+' · 折扣 '+i.discount+'% · 税 '+i.tax+'%').join('\n')+'\n'+note:note;
  if(text.length>5000)return readerNotice('选择的明细过多，请分批带入。',true);
  $('readSheet').close();
  switchTo('deals',d.id);
  if(reference)logForm(d,text,source.cloud||source.id?'email':'note');
  else quoteForm(d,null,{items,currency,note,valid_until,issued_on:source.folder==='sent'?source.date?.slice(0,10):''});
  $('editor').dataset.imported='yes';
}
for(const tab of $('readerTabs').children)tab.onclick=()=>showQuoteInput(tab.dataset.read);
for(const code of ['USD','EUR','CNY','GBP','CAD','AUD','JPY'])$('sheetCurrency').add(new Option(code,code));
$('readUpload').onclick=()=>{
  const f=$('sheetFile').files[0];
  if(!f)return readerNotice('请先选择文件。',true);
  
  const data=new FormData();
  data.append('site',site);data.append('file',f);
  readDocument(data);
};
$('readPaste').onclick=()=>readDocument({mode:'paste',text:$('sheetText').value});

$('sheetLines').onchange=$('sheetCurrency').onchange=$('sheetDeal').onchange=$('sheetKind').onchange=refreshSheet;
$('checkedPrice').onchange=()=>{$('applySheet').disabled=!$('checkedPrice').checked;};
$('applySheet').onclick=applyPrices;
$('clearSheet').onclick=clearSheet;
$('closeSheet').onclick=()=>$('readSheet').close();
$('readSheet').oncancel=e=>{if(quoteBusy)e.preventDefault();};

function exportLink() { $('csv').href='/api/crm/export/'+$('exportKind').value+'?site='+site; }
$('template').href='/api/crm/export/template?site='+site;
$('template').textContent='下载 '+brand+' CSV 模板 ↓';
$('templateBrand').textContent=brand;
$('importTitle').textContent='导入客户与询盘 · '+brand;
$('openImport').onclick=()=>{
  $('importForm').reset();
  $('importError').textContent='';
  $('importer').showModal();
};
$('cancelImport').onclick=()=>$('importer').close();
$('importer').oncancel=e=>{if ($('importBtn').disabled) e.preventDefault();};
$('importForm').onsubmit=async e=>{
  e.preventDefault();
  if ($('importBtn').disabled) return;
  $('importError').textContent='';
  $('importBtn').disabled=$('cancelImport').disabled=true;
  try {
    if ($('file').files[0].size>3*1024*1024) throw new Error('请选择不超过 3 MiB 的 CSV。');
    const result=await api('crm/import?site='+site,new FormData(e.target));
    $('importer').close();
    await load();
    switchTo('customers',state.customers[0]?.id);
    notice(result.message||'导入成功。');
  } catch(err) {
    if ($('importer').open) report('importError',err);
    else notice('已导入，刷新列表失败。请重新打开本页核对记录。',true);
  } finally { $('importBtn').disabled=$('cancelImport').disabled=false; }
};
$('site').value=site;
$('site').onchange=()=>{location.href='/crm?site='+$('site').value+'&view='+view;};
$('exportKind').onchange=exportLink;
$('clearFilters').onclick=clearFilters;
$('gradeFilter').onchange=$('sourceFilter').onchange=$('stage').onchange=$('search').oninput=filterChanged;
for(const b of $('deadlines').children)b.onclick=()=>{when=b.dataset.when;filterChanged();};
options($('stage'),stage);
options($('sourceFilter'),sources);
$('newCustomer').onclick=()=>customerForm();
$('newDeal').onclick=()=>dealForm();
for (const b of document.querySelectorAll('[data-view]')) b.onclick=()=>switchTo(b.dataset.view);
