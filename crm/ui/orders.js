// The same company key and order amounts as 经营汇总. Participants never multiply sales.
const byDeal=new Map(),byCompany=new Map();
const owner=c=>companyId(c.company)||c.id;
const fmt=n=>n==null?'—':(n<0n?'−':'')+'¥'+amount(n<0n?-n:n).replace(/\B(?=(\d{3})+\.)/g,',');
const percent=(n,d)=>n==null||!d?'—':(Number(n)/Number(d)*100).toFixed(1)+'%';
const number=id=>byDeal.get(id)?.order?.number||'';
function index(orders){
  byDeal.clear();byCompany.clear();
  const saved=new Map(orders.filter(o=>o.site===site).map(o=>[o.deal_id,o]));
  for(const d of deals.values()){
    if(d.stage!=='won'||d.site!==site)continue;
    const c=customers.get(d.customer_id);
    if(!c||c.site!==site)continue;
    const order=saved.get(d.id);
    const entries=(order?.entries||[]).filter(e=>e.site===site&&e.deal_id===d.id&&!e.removed);
    const item={id:d.id,title:d.title,name:c.name,company:c.company,order,entries};
    byDeal.set(d.id,item);
    addRelated(byCompany,owner(c),item);
  }
  for(const group of byCompany.values())group.sort((a,b)=>(b.order?.date||'').localeCompare(a.order?.date||'')||b.id-a.id);
}
function orderLink(item){
  const a=el('a',item.order?'查看订单 ↗':'补录订单 ↗','co-link');
  a.href='/operations?site='+site+'&view=orders&deal='+item.id;
  return a;
}
function post(item,kind){
  if(document.getElementById('opForm')||byDeal.get(item.id)!==item)return;
  const revision=state.revision;
  openForm({kind,deal:item,entry:null,site,today:dateAfter(),save:async body=>{
    if(byDeal.get(item.id)!==item||state.revision!==revision)throw Error('记录已更新，请关闭后重新打开。');
    const saved=await api('operations?site='+site,body);
    try{
      if(saved.site!==site||saved.revision!==revision+1)throw Error();
      await load();
      render();
      notice(types[kind]+'已保存，订单金额已更新。');
    }catch{
      notice('已提交，请刷新后核对收支，不要重复登记。',true);
    }
  }});
}
function totalsBox(items){
  const t=totals(items),cost=sum(items,item=>figures(item).cost);
  const paid=items.filter(item=>item.entries.some(e=>e.kind==='receipt')).length;
  const withCosts=items.filter(item=>item.entries.some(e=>e.kind!=='receipt')).length;
  const box=el('div',null,'co-totals');
  for(const [key,label,value] of [
    ['sales','成交金额',fmt(t.sales)],['paid','已登记收款',paid?fmt(t.received):'未登记'],
    ['due','账面待收',fmt(t.unpaid)],['cost','已录成本',withCosts?fmt(cost):'待填写'],
    ['profit','已核算毛利',fmt(t.profit)],['margin','毛利率',percent(t.profit,t.basis)]
  ]){
    const cell=el('div'),n=el('strong',value);
    n.dataset.metric=key;
    if(value==='—'||value.startsWith('未')||value.startsWith('待'))n.className='co-muted';
    if(key==='profit'&&t.profit!=null)n.className=t.profit<0n?'warn':'co-positive';
    cell.append(el('small',label),n);box.append(cell);
  }
  const hint=[];
  const rounding=t.sales-t.unpaid-t.received;
  if(rounding)hint.push('收款逐笔折算，余额按原币折算，成交额减去收款和余额的尾差为 '+fmt(rounding));
  if(paid<items.length)hint.push('未登记收款不代表客户尚未付款');
  if(t.covered<items.length)hint.push('毛利仅含成本已核齐的 '+t.covered+'/'+items.length+' 单');
  if(hint.length)box.append(el('small',hint.join('。')+'。','co-hint'));
  return box;
}
function row(item,single){
  const wrap=el('article',null,'co-item');
  if(!single)wrap.dataset.orderId=item.id;
  const head=el('div',null,'co-title');
  const caption=el('div'),o=item.order;
  const title=o?.number||'询盘 #'+item.id;
  caption.append(el('strong',title),el('small',o?o.date:'待补录','co-date'));
  head.append(caption,orderLink(item));
  wrap.append(head);
  if(!single){
    const link=btn(item.title,()=>{switchTo('deals',item.id);$('summary').scrollIntoView({block:'start'});},null,'co-project');
    wrap.append(link);
  }
  if(!o)return wrap;
  const f=figures(item),price=n=>o.currency+' '+amount(n);
  const hasCosts=item.entries.some(e=>e.kind!=='receipt');
  const line=el('div',null,'co-line');
  line.append(el('strong',price(units(o.amount))),el('span',f.paid?'已收 '+price(f.paid):'收款未登记'),
    el('span',f.due?'待收 '+price(f.due):'已收齐',f.due?'':'co-positive'));
  wrap.append(line);
  if(!single)wrap.append(el('small','成本 '+(hasCosts?fmt(f.cost):'待填写')+'　毛利 '+(f.profit===null?'待核算':fmt(f.profit)+' · '+percent(f.profit,f.sales))));
  const ops=el('div',null,'co-buttons');
  const receive=btn('登记收款',()=>post(item,'receipt'));
  receive.dataset.receipt=item.id;receive.disabled=!f.due;
  const purchase=btn(hasCosts?'追加成本':'填写成本',()=>post(item,'purchase'));
  purchase.dataset.cost=item.id;
  const expand=el('details',null,'co-lines');
  expand.append(el('summary','收支明细 · '+item.entries.length));
  const more=el('div',null,'co-buttons');
  more.append(btn('登记运费',()=>post(item,'freight')),btn('其他费用',()=>post(item,'other')));
  expand.append(more);
  if(!item.entries.length)expand.append(el('small','暂无收支记录。'));
  for(const e of item.entries){
    const record=el('div',null,'co-entry');
    record.append(el('small',e.date),el('span',types[e.kind]),el('strong',e.currency+' '+amount(units(e.amount))));
    expand.append(record);
  }
  ops.append(receive,purchase);
  wrap.append(ops,expand);
  return wrap;
}
function section(panel,items,title,single){
  const registered=items.filter(item=>item.order);
  const pending=items.length-registered.length;
  const box=el('section',null,'co-panel');box.id='crmOrders';
  if(single)box.dataset.orderId=items[0].id;
  const head=el('div',null,'co-title');
  head.append(el('strong',title+(single?'':' · '+registered.length+' 单')),el('small',registered.length?'人民币汇总':'待补录'));
  box.append(head);
  if(registered.length)box.append(totalsBox(registered));
  if(pending&&!single)box.append(el('small',pending+' 笔已成交待补录，暂未计入金额。','co-pending'));
  for(const item of items)box.append(row(item,single));
  panel.append(box);
}
function customer(panel,c){
  const items=byCompany.get(owner(c))||[];
  if(!items.length){panel.append(el('p','暂无已成交订单。','co-empty'));return;}
  section(panel,items,companyId(c.company)?'公司订单':'联系人订单',false);
  const header=el('div',null,'between'),name=panel.querySelector('h3');
  const jump=btn('订单与收支 ↓',()=>$('crmOrders').scrollIntoView({block:'start'}),'jumpToOrders','co-link');
  name.replaceWith(header);header.append(name,jump);
}
function inquiry(panel,d,c){
  const item=byDeal.get(d.id);
  if(item)section(panel,[item],'本单收支',true);
  else if(!c.archived&&byCompany.has(owner(c))){
    const b=btn('本询盘暂无订单 · 查看客户订单 →',()=>{
      switchTo('customers',c.id);$('crmOrders')?.scrollIntoView({block:'start'});
    },null,'co-link');
    panel.append(b);
  }
}
