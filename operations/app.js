import {amount,units,yuan,figures,sum,totals} from './math.mjs';
import {openForm} from './forms.js';
import {openReview} from './review.js';

const $=id=>document.getElementById(id);
const params=new URLSearchParams(location.search);
const site=params.get('site')==='meadow'?'meadow':'orbit';
const report=$('opReport'),metrics=$('opMetrics'),tabs=[...$('opTabs').querySelectorAll('button')];
const channels={web:'网站',mail:'邮件',whatsapp:'WhatsApp',outbound:'主动开发',manual:'手工',other:'其他'};
const kinds={receipt:'收款',purchase:'采购成本',freight:'运费',other:'其他费用'};
const stages={new:'新询盘',waiting:'待补资料',review:'评审中',quoted:'已报价',sample:'打样中',won:'已成交',lost:'已流失'};
const person=d=>d.company.trim()||d.name||'客户 #'+d.customer_id;
const company=d=>d.company.trim()?'c:'+d.company.normalize('NFKC').trim().toLowerCase().replace(/\s+/g,' '):'p:'+d.customer_id;
const orderName=d=>d.order?.number||'询盘 #'+d.id;
const money=n=>n==null?'—':(n<0n?'−':'')+'¥'+amount(n<0n?-n:n).replace(/\B(?=(\d{3})+\.)/g,',');
const pct=(n,d)=>d?(Number(n)/Number(d)*100).toFixed(1)+'%':'—';
const compare=(n,p)=>n==null||p==null?'暂无可比数据':p<=0?'上期 '+money(p):n===p?'与上期持平':(n>p?'↑ ':'↓ ')+pct(n>p?n-p:p-n,p);
const day=86400000,iso=t=>new Date(t).toISOString().slice(0,10);
const shift=(s,delta)=>iso(Date.parse(s)+delta*day);
const start=(date,offset=0)=>iso(Date.UTC(+date.slice(0,4),+date.slice(5,7)-1+offset,1));
const inside=(s,r)=>s>=r.from&&s<=r.to;
const orderSort=(a,b)=>(b.order?.date||b.stage_since).localeCompare(a.order?.date||a.stage_since)||b.id-a.id;
const sales=ds=>sum(ds,d=>yuan(d.order));
const desc=(a,b)=>a===b?0:a>b?-1:1;
const node=(tag,text,css)=>{
  const el=document.createElement(tag);
  if(text!=null)el.textContent=text;
  if(css)el.className=css;
  return el;
};
function button(text,action,id,css='btn'){
  const el=node('button',text,css);
  el.type='button';el.dataset[action]=String(id);
  return el;
}
function crm(d){
  const el=node('a',d.title+' ↗','op-link');
  el.href='/crm?site='+site+'&view=deals&deal='+d.id;
  return el;
}
function stack(first,second){
  const el=node('div',null,'op-stack');
  el.append(first instanceof Node?first:node('strong',first));
  if(second)el.append(node('small',second));
  return el;
}
function panel(title,sub,action){
  const el=node('section',null,'op-panel'),head=node('div',null,'between');
  head.append(node('h2',title));if(action)head.append(action);
  el.append(head);if(sub)el.append(node('p',sub,'op-sub'));
  return el;
}
function table(head,rows,empty='本期暂无记录'){
  if(!rows.length)return node('p',empty,'op-empty');
  const wrap=node('div',null,'op-table'),t=node('table');
  const tr=t.createTHead().insertRow();
  for(const label of head)tr.append(node('th',label));
  const body=t.createTBody();
  for(const cells of rows){
    const row=body.insertRow();
    cells.forEach((cell,i)=>{
      const td=row.insertCell();td.dataset.label=head[i];
      td.append(cell instanceof Node?cell:String(cell));
    });
  }
  wrap.append(t);return wrap;
}
function cards(items){
  for(const [name,value,note] of items){
    const item=node('div',null,'op-stat');
    item.append(node('span',name),node('strong',value),node('small',note));metrics.append(item);
  }
}
function grouped(rows,key){
  const groups=new Map();
  for(const r of rows){
    const k=key(r);
    if(!groups.has(k))groups.set(k,[]);
    groups.get(k).push(r);
  }
  return [...groups.values()];
}
function bars(list){
  const box=node('div',null,'op-bars'),max=Math.max(...list.map(x=>x[1]),1);
  for(const [label,n] of list){
    const row=node('div'),meter=node('progress');
    meter.max=max;meter.value=n;meter.setAttribute('aria-label',label);
    row.append(node('span',label),meter,node('strong',n));box.append(row);
  }
  return box;
}
let state,view=tabs.find(t=>t.dataset.view===params.get('view'))?.dataset.view||'overview';
let selected=Number(params.get('deal'))||0,filter=params.get('filter')==='pending'?'pending':'all';
let period='month',range,previous,busy=false;
$('site').value=site;
$('site').onchange=()=>location.assign('/operations?site='+$('site').value+'&view='+view);
function setPeriod(value){
  const today=state.today;
  let from=start(today),to=today,months=1;
  if(value==='quarter'){months=3;from=start(today,-((+today.slice(5,7)-1)%3));}
  if(value==='year'){months=12;from=today.slice(0,4)+'-01-01';}
  if(value==='last'){to=shift(from,-1);from=start(from,-1);}
  if(value==='all')from='1900-01-01';
  if(value==='custom'){from=$('from').value;to=$('to').value;months=0;}
  if(!from||!to||from>to||to>today){notify('请核对起止日期，结束日期不能晚于今天。',true);return;}
  range={from,to};period=value;
  const days=Math.round((Date.parse(to)-Date.parse(from))/day);
  const prior=months?start(from,-months):shift(from,-days-1);
  const full=value==='last'||months&&shift(to,1)===start(from,months);
  previous=value==='all'?null:{from:prior,to:full||shift(prior,days)>=from?shift(from,-1):shift(prior,days)};
  $('from').value=from;$('to').value=to;
}
function scope(){
  const won=state.deals.filter(d=>d.stage==='won').sort(orderSort);
  const pending=won.filter(d=>!d.order),all=won.filter(d=>d.order);
  const ordered=all.filter(d=>inside(d.order.date,range));
  const leads=state.deals.filter(d=>inside(d.created.slice(0,10),range));
  const past=previous?all.filter(d=>inside(d.order.date,previous)):[];
  return {pending,all,ordered,leads,t:totals(ordered),prev:previous?totals(past):null};
}
function doNext(s){
  const list=node('div',null,'op-actions-list');
  const incomplete=s.ordered.filter(d=>figures(d).profit===null);
  const unpaid=s.ordered.filter(d=>figures(d).due>0n);
  for(const [title,detail,code,count] of [
    ['补录成交信息','全部时间 · 未计入销售额','pending',s.pending.length],
    ['核齐订单成本','本期订单 · 暂未计入毛利','cost',incomplete.length],
    ['跟进未收款','本期订单 · '+money(s.t.unpaid),'unpaid',unpaid.length]
  ]){
    const b=button('','list',code,'op-row');
    b.append(stack(title,detail),node('strong',count+' 单  ›'));list.append(b);
  }
  return list;
}
function stagePanel(leads){
  const box=panel('销售阶段','按询盘登记日筛选，每笔询盘仅计当前阶段。',button('看板 ↗','go','kanban','op-link'));
  box.append(bars(Object.entries(stages).map(([k,v])=>[v,leads.filter(d=>d.stage===k).length])));
  return box;
}
function moneyCards(s){
  const {t,prev}=s;
  cards([['销售额',money(t.sales),prev?compare(t.sales,prev.sales):'全部已补录订单'],
    ['已登记订单',t.orders+' 单',prev?'上期 '+prev.orders+' 单':'按成交日'],
    ['平均客单价',t.orders?money((t.sales+BigInt(Math.floor(t.orders/2)))/BigInt(t.orders)):'—','按订单计算'],
    ['已核算毛利',money(t.profit),t.covered+' / '+t.orders+' 单已核齐'],
    ['毛利率',pct(t.profit,t.basis),prev?.basis?'上期 '+pct(prev.profit,prev.basis):'仅含成本完整的订单']]);
}
function overview(s){
  moneyCards(s);
  const split=node('div',null,'op-grid'),actions=panel('需要处理','点开一项，直接查看对应的订单。');
  actions.append(doNext(s));split.append(actions,stagePanel(s.leads));report.append(split);
  const box=panel(s.pending.length?'待补录订单':'本期订单',s.pending.length?'已成交但尚未确认金额，按品牌列出全部待补录订单。':'按实际成交日期排序。',button('全部订单 →','list','all','op-link'));
  box.append(orderTable((s.pending.length?s.pending:s.ordered).slice(0,5)));report.append(box);
}
function conversion(ds){return pct(ds.filter(d=>d.stage==='won').length,ds.length);}
function analysis(s){
  const {leads,ordered}=s;
  const prev=previous?state.deals.filter(d=>inside(d.created.slice(0,10),previous)):[];
  cards([['新增询盘',leads.length+' 条',previous?'上期 '+prev.length+' 条':'按登记日'],
    ['已发报价',leads.filter(d=>d.quotes.length).length+' 条','有正式发出记录的询盘'],
    ['已成交询盘',leads.filter(d=>d.stage==='won').length+' 条','本期登记且已成交'],
    ['询盘转化率',conversion(leads),previous?'上期 '+conversion(prev):'按登记批次'],
    ['本期销售额',money(s.t.sales),'按确认的成交日期']]);
  const split=node('div',null,'op-grid'),box=panel('渠道表现','询盘按登记日统计，销售额按成交日统计。');
  const channel=d=>d.order?.channel||d.source;
  const data=Object.entries(channels).map(([k,v])=>{
    const pool=leads.filter(d=>channel(d)===k),won=ordered.filter(d=>channel(d)===k);
    return [v,pool.length,conversion(pool),won.length,money(sales(won))];
  }).filter(r=>r[1]||r[3]);
  box.append(table(['渠道','询盘','转化率','订单','销售额'],data));
  split.append(stagePanel(leads),box);report.append(split);
  const list=panel('询盘明细','CRM 当前阶段会随后续跟进更新，人数和邮件数量不影响统计。');
  list.append(table(['询盘','客户','来源','登记日期','当前阶段'],leads.map(d=>[crm(d),person(d),channels[channel(d)]||'其他',d.created.slice(0,10),stages[d.stage]])));
  report.append(list);
}
function customers(s){
  const groups=grouped(s.ordered,company).sort((a,b)=>desc(sales(a),sales(b)));
  const prior=s.all.filter(d=>d.order.date<range.from);
  const known=new Set(prior.map(company));
  const old=groups.filter(g=>known.has(company(g[0]))).length;
  const repeats=groups.filter(g=>g.length>1||known.has(company(g[0]))).length;
  cards([['成交客户',groups.length+' 家','同公司合并统计'],['新客户',groups.length-old+' 家','首次登记成交在本期'],
    ['老客户',old+' 家','本期之前已有订单'],['复购率',pct(repeats,groups.length),'本期买家中累计下单 ≥ 2 次'],['成交金额',money(s.t.sales),'已补录订单']]);
  const box=panel('客户贡献','按公司名称合并，缺少公司名时按主联系人分别计。新老客户与复购仅依据已补录的有效订单。');
  box.append(table(['客户','国家 / 地区','订单','销售额','占比','已核算毛利'],groups.map(g=>[
    stack(person(g[0]),known.has(company(g[0]))?'老客户':'新客户'),g[0].country||'待补充',g.length,money(sales(g)),pct(sales(g),s.t.sales),money(totals(g).profit)
  ]),'本期暂无已补录的成交订单。'));report.append(box);
  const countries=grouped(s.ordered,d=>d.country?.trim().toLowerCase()||'').sort((a,b)=>desc(sales(a),sales(b)));
  const dist=panel('国家与地区','依据订单主联系人的国家或地区。');
  dist.append(table(['国家 / 地区','客户','订单','销售额'],countries.map(g=>[g[0].country||'待补充',new Set(g.map(company)).size,g.length,money(sales(g))])));
  report.append(dist);
}
function actions(...buttons){
  const box=node('div',null,'tools');box.append(...buttons);return box;
}
function orderTable(rows){
  return table(['订单 / 询盘','客户','成交日期','成交金额','未收款','操作'],rows.map(d=>{
    const o=d.order,f=o&&figures(d);
    return [stack(button(orderName(d),'details',d.id,'op-link'),d.title),person(d),o?.date||'待补录',
      o?stack(o.currency+' '+o.amount,money(f.sales)):'—',o?o.currency+' '+amount(f.due):'—',
      o?button('查看明细','details',d.id):actions(button('邮件识别','review',d.id,'btn primary'),button('补录订单','order',d.id))];
  }),'暂无符合条件的订单。请先在 CRM 将询盘标为成交。');
}
function orders(s){
  const chosen=s.all.concat(s.pending).find(d=>d.id===selected);
  if(chosen)return detail(chosen);
  const box=panel('订单管理','每条已成交询盘对应一笔订单。成交日期和金额需核实，待补录订单始终跨期显示。');
  const bar=node('div',null,'op-filters');
  const lists={all:[...s.pending,...s.ordered],pending:s.pending,unpaid:s.ordered.filter(d=>figures(d).due>0n),cost:s.ordered.filter(d=>figures(d).profit===null)};
  const labels={all:'全部',pending:'待补录',unpaid:'未收齐',cost:'待核成本'};
  for(const [key,label] of Object.entries(labels)){
    const b=button(label+' '+lists[key].length,'list',key);b.setAttribute('aria-pressed',String(filter===key));bar.append(b);
  }
  const input=node('input');input.type='search';input.placeholder='搜索客户、订单号或询盘';input.setAttribute('aria-label',input.placeholder);
  const list=node('div');
  function search(){
    const q=input.value.trim().toLowerCase();
    list.replaceChildren(orderTable(lists[filter].filter(d=>[person(d),d.name,d.title,orderName(d)].join(' ').toLowerCase().includes(q))));
  }
  input.oninput=search;bar.append(input);box.append(bar,list);search();report.append(box);
}
function entryTable(rows,bin=false){
  return table(['日期','订单 / 客户','类别','原币金额','折合人民币','备注','操作'],rows.map(({d,e})=>[
    e.date,stack(button(orderName(d),'details',d.id,'op-link'),person(d)),kinds[e.kind],e.currency+' '+e.amount,money(yuan(e)),e.note||'—',
    bin?button('恢复','restore',e.id):actions(button('编辑','edit',e.id,'op-link'),button('删除','trash',e.id,'op-link danger'))
  ]),'暂无流水。打开订单明细可登记实际收款和费用。');
}
function detail(d){
  const o=d.order;
  const back=button('← 订单列表','list',filter,'op-link');
  const box=panel(d.title,[person(d),orderName(d),o?o.date+' 成交':'待补录'].join(' · '),back);
  box.append(actions(button(o?'编辑订单':'补录订单','order',d.id,'btn primary'),crm(d)));
  report.append(box);
  if(!o){box.append(node('p','请核实实际成交金额及日期，报价仅供参考。','op-sub'),button('从邮件和附件识别','review',d.id));return;}
  const f=figures(d);
  cards([['未税销售额',money(f.sales),o.currency+' '+o.amount],['已收款',o.currency+' '+amount(f.paid),'累计收款'],
    ['应收余额',o.currency+' '+amount(f.due),money(f.unpaid)],['已录成本',money(f.cost),o.complete?'已确认成本':'尚未核齐'],
    ['毛利',money(f.profit),f.profit===null?'待核齐成本':'毛利率 '+pct(f.profit,f.sales)]]);
  box.append(node('p',channels[o.channel]+' · 1 '+o.currency+' = '+o.rate+' CNY'+(o.note?' · '+o.note:''),'op-sub'));
  if(state.contractsUnavailable)box.append(node('small','采购单据暂未加载，请刷新后核对。'));
  for(const file of d.contracts||[]){
    const details=node('details',null,'op-contract'),link=node('a',null,'op-link'),image=node('img');
    const src='/api/storage/quote-images?'+new URLSearchParams({site,kind:'deal',id:d.id,file:file.id});
    link.href=src;link.target='_blank';link.rel='noopener noreferrer';
    image.alt=file.name;image.loading='lazy';image.src=src;
    link.append('打开原图 ↗',image);
    details.append(node('summary',(file.source==='采购报价'?'查看采购报价截图':'查看采购合同截图')+' · '+file.name),link);
    box.append(details);
  }
  const records=panel('订单收支','显示此订单全部流水。费用已录齐时，勾选核齐选项或在「编辑订单」中确认。');
  const tools=actions();
  for(const [k,v] of Object.entries(kinds)){
    const b=button('＋ '+v,'add',k,k==='receipt'?'btn primary':'btn');
    if(k==='receipt'&&!f.due){b.disabled=true;b.textContent='已收齐';}
    tools.append(b);
  }
  records.append(tools,entryTable(d.entries.filter(e=>!e.removed).map(e=>({e,d}))));
  report.append(records);
  const removed=d.entries.filter(e=>e.removed).map(e=>({e,d}));
  if(removed.length){
    const bin=panel('流水回收站','恢复费用后需重新核齐成本。收款恢复前会校验余额。');
    bin.append(entryTable(removed,true));report.append(bin);
  }
}
function finance(s){
  const entries=s.all.flatMap(d=>d.entries.filter(e=>!e.removed&&inside(e.date,range)).map(e=>({d,e})))
    .sort((a,b)=>b.e.date.localeCompare(a.e.date)||b.e.id-a.e.id);
  const byKind=k=>sum(entries.filter(({e})=>e.kind===k),({e})=>yuan(e));
  const incoming=byKind('receipt'),cost=byKind('purchase')+byKind('freight')+byKind('other');
  const due=s.all.filter(d=>d.order.date<=range.to).map(d=>({d,due:figures({...d,entries:d.entries.filter(e=>e.date<=range.to)}).due})).filter(r=>r.due>0n);
  cards([['本期收款',money(incoming),'按收款日'],['本期费用',money(cost),'按发生日'],['收支差额',money(incoming-cost),'收款减已录费用'],
    ['期末应收',money(sum(due,r=>yuan(r.d.order,r.due))),due.length+' 笔未收齐'],['本期订单毛利',money(s.t.profit),s.t.covered+' 笔已核齐']]);
  const box=panel('收支明细','费用按各笔登记汇率折算。收款按对应订单汇率折算。',button('登记收支 →','list','all','btn primary'));
  box.append(node('p',['purchase','freight','other'].map(k=>kinds[k]+' '+money(byKind(k))).join('　·　'),'op-sub'),entryTable(entries));
  report.append(box);
  const receivable=panel('期末应收明细','截至 '+range.to+' 的所有有效订单，包含以前月份未收齐的款项。');
  receivable.append(table(['订单','客户','原币余额','人民币余额'],due.map(({d,due})=>[button(orderName(d),'details',d.id,'op-link'),person(d),d.order.currency+' '+amount(due),money(yuan(d.order,due))]),'期末无未收款项。'));
  report.append(receivable);
  const profit=panel('订单毛利','按成交日归属，扣除订单累计采购、运费和其他直接费用。未核齐成本的订单不计入毛利及毛利率。');
  profit.append(table(['订单','客户','未税销售额','已录成本','毛利','毛利率'],s.ordered.map(d=>{
    const f=figures(d);
    return [button(orderName(d),'details',d.id,'op-link'),person(d),money(f.sales),money(f.cost),f.profit===null?'待核成本':money(f.profit),f.profit===null?'—':pct(f.profit,f.sales)];
  })));report.append(profit);
}
function notify(message,error=false){
  $('opNotice').hidden=!message;$('opNotice').textContent=message||'';$('opNotice').classList.toggle('op-error',error);
}
function render(){
  if(!state)return;
  if(view!=='orders')selected=0;
  const s=scope();
  if(selected&& !s.all.concat(s.pending).some(d=>d.id===selected)){
    selected=0;notify('该询盘尚未成交、已移入回收站或不属于当前品牌。',true);
  }
  const url=new URL(location.href);url.searchParams.set('site',site);url.searchParams.set('view',view);
  if(selected)url.searchParams.set('deal',selected);else url.searchParams.delete('deal');
  if(view==='orders'&&filter!=='all'&&!selected)url.searchParams.set('filter',filter);else url.searchParams.delete('filter');
  history.replaceState(null,'',url);
  $('period').disabled=!!selected;
  $('range').hidden=!!selected||$('period').value!=='custom';
  $('dates').textContent=selected?'订单全周期':period==='all'?'全部时间':range.from+' 至 '+range.to+'　·　对比 '+previous.from+' 至 '+previous.to;
  for(const t of tabs)t.setAttribute('aria-pressed',String(t.dataset.view===view));
  metrics.replaceChildren();report.replaceChildren();
  if(s.pending.length&&view!=='orders'){
    const note=node('div',null,'op-note between');
    note.append(node('span',s.pending.length+' 笔成交待补录，尚未计入销售额和毛利。'),button('逐单核对 →','list','pending','op-link'));
    report.append(note);
  }
  ({overview,sales:analysis,customers,orders,finance})[view](s);
}
function go(next,id=0,mode='all'){
  view=next;selected=id;filter=mode;notify('');render();window.scrollTo({top:0,behavior:'instant'});
}
for(const t of tabs)t.onclick=()=>go(t.dataset.view);
$('period').onchange=()=>{
  const value=$('period').value;
  $('range').hidden=value!=='custom';
  if(value==='custom')return $('from').focus();
  notify('');setPeriod(value);render();
};
$('range').onsubmit=e=>{e.preventDefault();notify('');setPeriod('custom');render();};
const endpoint='/api/operations?site='+site;
async function send(body,revision){
  const options={cache:'no-store',redirect:'manual'};
  if(body)Object.assign(options,{method:'POST',headers:{'Content-Type':'application/json','X-ExportCRM':'1','X-CRM-Revision':String(revision)},body:JSON.stringify({...body,site})});
  let response;
  try{response=await fetch(endpoint,options);}
  catch{throw Error(body?'网络中断，请先刷新核实保存结果，避免重复登记。':'网络中断，请刷新。');}
  if(response.type==='opaqueredirect'||[401,403].includes(response.status))throw Error('登录已过期，请重新登录后刷新。');
  const data=await response.json().catch(()=>null);
  if(!response.ok||data?.site!==site)throw Error(data?.error||'请刷新核对数据。');
  return data;
}
async function refresh(){
  if(busy)return;
  busy=true;$('refresh').disabled=true;report.inert=true;
  try{
    const next=await send();state=next;
    $('from').max=$('to').max=state.today;
    setPeriod(period);notify('');render();
  }catch(e){notify(e.message,true);}
  finally{busy=false;$('refresh').disabled=false;report.inert=false;}
}
$('refresh').onclick=refresh;
report.onclick=e=>{
  const b=e.target.closest('button');
  if(!b||busy)return;
  const a=b.dataset;
  if(a.go)return location.assign('/crm?site='+site+'&view='+a.go);
  if(a.list)return go('orders',0,a.list);
  if(a.details)return go('orders',+a.details,filter);
  const entryId=Number(a.edit||a.trash||a.restore);
  const deal=entryId?state.deals.find(d=>d.entries.some(x=>x.id===entryId)):state.deals.find(d=>d.id===Number(a.order||a.review||selected));
  if(!deal)return;
  const entry=deal.entries.find(x=>x.id===entryId);
  const kind=a.trash?'trash':a.restore?'restore':a.order?'order':a.add||entry?.kind;
  const revision=state.revision;
  const save=async body=>{
    await send(body,revision);
    try{
      state=await send();
      go('orders',deal.id,filter);notify('已保存。');
    }catch{
      report.inert=true;notify('已保存，暂未读到最新数据。请点刷新，勿重复登记。',true);
    }
  };
  if(a.review){
    const request=async scan=>{
      const options={cache:'no-store',redirect:'manual'};
      if(scan)Object.assign(options,{method:'POST',headers:{'X-ExportCRM':'1','X-CRM-Revision':String(revision)}});
      const res=await fetch('/api/operations/evidence?site='+site+'&deal='+deal.id,options);
      const result=await res.json().catch(()=>null);
      if(!res.ok||result?.revision!==revision)throw Error(result?.error||'数据有变化或登录已过期，请刷新页面后核对。');
      return result;
    };
    return openReview({deal,site,today:state.today,save,read:async refresh=>{
      const r=await request(refresh);
      return !refresh&&r.done+(r.queued||0)<r.total?request(true):r;
    }});
  }
  openForm({kind,deal,entry:entry||null,site,today:state.today,save});
};
refresh();
