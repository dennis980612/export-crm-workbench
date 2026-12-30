const registerPane=$('registerPane');
const registerRoot=registerPane.attachShadow({mode:'open'});
registerRoot.append($('registerBody').content.cloneNode(true));
let registerTotal=0,registerReview=0,registerCompanies=0;
let candidates=[],boardEmpty=false,mailContacts=[];
let mailThreads=new Map();
function registeredCompany(row){
  if(row.site&&row.site!==site)return '';
  const project=deals?.get(row.deal_id);
  const primary=project?.site===site?customers.get(project.customer_id):null;
  const person=customers?.get(row.crm_id||row.customer_id);
  return companyName(primary?.company)||companyName(person?.site===site?person.company:'')||companyName(row.company);
}
function showMailBoard(empty){
  boardEmpty=empty;
  const section=$('mailBoard');
  section.hidden=!empty||!candidates.length;
  section.replaceChildren();
  if(!empty)return;
  $('blank').hidden=!!candidates.length;
  if(!candidates.length)return;
  const header=el('div',null,'between');
  header.append(el('strong','可转询盘的邮件线索'),btn('查看登记表 →',()=>openRegister('leads'),'','link'));
  const cards=el('div',null,'lead-cards');
  const stages={inquiry:'新询盘',pending_quote:'待报价',quoted:'已报价',pending_sample:'待寄样',sampled:'已寄样',negotiating:'谈判中',order:'订单待核实'};
  for(const row of candidates.slice(0,6)){
    const card=btn('',()=>{
      openRegister('leads');
      directoryPanel.inspect(row);
    },'','lead-card');
    card.append(el('small',stages[row.stage]||'查看详情'),
      el('strong',row.company||row.name||row.email||'待核对联系人'),
      el('span',row.product||row.summary||'查看邮件依据'),
      el('small',row.crm_id?'已匹配客户 · 新建询盘 →':'核对并建档 →'));
    cards.append(card);
  }
  section.append(header,cards);
}
function leadNotice(){
  const eligible=['customers','deals','due','kanban'].includes(view);
  $('leadSummary').hidden=!eligible||!(registerTotal||registerReview);
  $('viewLeads').textContent=registerCompanies+' 家公司 · '+registerTotal+' 位联系人 →';
  $('viewLeads').hidden=!registerTotal;
  $('viewReview').textContent=registerReview+' 条待核对';
  $('viewReview').hidden=!registerReview;
}
function showRegister(key){
  const active=key==='register';
  registerPane.hidden=!active;
  $('crmGrid').hidden=active;
  $('openImport').parentElement.hidden=active;
  $('crmFooter').parentElement.hidden=active;
  leadNotice();
  if(!active)return false;
  current=null;
  for(const b of $('views').children)b.setAttribute('aria-pressed',String(b.dataset.view===key));
  directoryPanel.show();
  return true;
}
function openRegister(filter){
  switchTo('register');
  directoryPanel.show(filter);
}
$('viewLeads').onclick=()=>openRegister('leads');
$('viewReview').onclick=()=>openRegister('review');
function participantHistory(customer){
  if(!customer?.email)return null;
  const record=mailContacts.find(r=>r.crm_id===customer.id&&r.email?.toLowerCase()===customer.email.toLowerCase());
  if(!record)return null;
  return btn('邮箱往来',()=>{
    openRegister('leads');
    directoryPanel.inspect(record);
  },'','link');
}
async function openRegistered(row,action,thread){
  try{
    await load();
    const c=customers.get(row.crm_id);
    if(!c||c.archived||c.email.trim().toLowerCase()!==row.email.trim().toLowerCase()){
      notice('客户资料已经变化，请刷新后再核对。',true);
      return;
    }
    if(thread){
      const linked=state.deals.find(d=>d.thread_id===thread.id||d.id===thread.deal_id);
      if(linked){switchTo('deals',linked.id);return;}
    }
    if(action==='joinExisting'){linkContact(c,thread);return;}
    if(action==='customer'){switchTo('customers',c.id);notice('');return;}
    dealForm(null,c.id,thread);
    const f=$('form').elements;
    const suggested={pending_quote:'review',quoted:'quoted',pending_sample:'sample',sampled:'sample',negotiating:'review',order:'review'};
    f.namedItem('source').value='mail';
    f.namedItem('title').value=(thread?.title||row.product||row.summary||'').slice(0,255);
    f.namedItem('stage').value=suggested[row.stage]||'new';
    f.namedItem('next_step').value=row.next||'核对需求并跟进';
    f.namedItem('due').value=row.due||dateAfter();
    f.namedItem(site==='orbit'?'qty':'first_qty').value=row.quantity||'';
    f.namedItem('note').value=[row.summary,row.price&&'历史单价线索 '+row.price,'来源　云端客户登记表'].filter(Boolean).join('\n');
    $('formHint').textContent='已从客户登记表带入资料。请核对客户、规格和跟进时间，保存后才会加入商机看板。';
  }catch{notice('未能打开关联客户，请刷新后重试。',true);}
}
function openThread(thread,action){
  const c=customers.get(thread.customer_id);
  if(!c||c.archived||c.site!==site){
    notice('请刷新后核对该需求对应的客户。',true);return;
  }
  openRegistered({...thread,crm_id:c.id,email:c.email},action,thread);
}
const cardCustomer=email=>email&&customers&&Array.from(customers.values()).find(c=>c.site===site&&c.email?.toLowerCase()===email.toLowerCase());
function openCard(card,lines){
  if(!state||$('editor').open)return;
  const known=cardCustomer(card.email);
  if(known?.archived){recycle();return;}
  if(known){switchTo('customers',known.id);return;}
  customerForm();
  const inputs=$('form').elements;
  for(const k of ['name','company','email','phone'])if(card[k])inputs.namedItem(k).value=card[k];
  inputs.namedItem('note').value=[card.title,card.whatsapp&&'WhatsApp '+card.whatsapp].filter(Boolean).join('\n');
  $('formHint').textContent='名片识别候选。请核对身份与邮箱，保存后才会建档。'+(lines?.length?' 未标注字段 · '+lines.join(' · '):'');
}
function matchCosts(offer,currency,rate){
  if(!state||!offer?.model||!priceUnits(offer.qty)||!Object.hasOwn(currencyLabels,currency)||
    (offer.currency===currency?rate!=='1':!validOfferRate(rate)))return [];
  const matches=new Map();
  const code=offer.model.toUpperCase();
  if(/^(M\d{1,3}|IP\d{2}|6061|6063|6082)$/.test(code))return [];
  function add(deal,source,tag,quote,thread){
    if(!deal||deal.site!==site||source.currency!==currency||!source.items?.length)return;
    const customer=customers.get(deal.customer_id);
    if(!customer||customer.site!==site)return;
    source.items.forEach((item,index)=>{
      const name=String(item.name).normalize('NFKC').toUpperCase();
      const codes=name.match(/[A-Z0-9][A-Z0-9._/-]*/g)||[];
      const qty=String(item.qty),sale=String(item.unit_price);
      if(!codes.includes(code)||priceUnits(qty)!==priceUnits(offer.qty)||priceUnits(sale)===null)return;
      const unit=/\b(?:KG|KGS)\b|千克|公斤/.test(name)?'kg':/\bSETS?\b|套/.test(name)?'set':/\(M(?:ETERS?)?\)|\/M\b|每米/.test(name)?'m':'pcs';
      if(unit!==offer.unit)return;
      const label=customer.name+' · '+tag+' · '+item.name+' · '+qty+' × '+currency+' '+sale;
      matches.set(JSON.stringify([deal.id,tag,index,label]),{label,deal,source,index,quote,thread,sale,discount:item.discount||'0'});
    });
  }
  for(const q of state.quotes)if(q.site===site&&q.is_latest&&q.status!=='declined')add(deals.get(q.deal_id),q,quotation(q),q,null);
  for(const t of mailThreads.values()){
    const source=t.verifiedPrices;
    if(source&&(!t.site||t.site===site)&&!dealQuotes.get(t.deal_id)?.length)add(deals.get(t.deal_id),source,source.label,null,t);
  }
  return [...matches.values()];
}
function validOfferRate(rate){
  return !!rate&&convertedCost(1000000n,1000000n,0n,rate)!==null;
}
function canSeedCost({quote,thread,deal,index},supplierId){
  return state&&deals.get(deal.id)===deal&&deal.site===site&&!$('editor').open&&
    (!supplierId||state.suppliers?.some(s=>s.site===site&&s.active&&String(s.id)===supplierId))&&
    (quote?state.quotes.includes(quote)&&!quoteCosts(quote).has(index):
      mailThreads.get(thread.id)===thread&&!dealQuotes.get(deal.id)?.length);
}
function seedCost(choice,unit,costCurrency,rate,supplierId){
  if(!canSeedCost(choice,supplierId)||priceUnits(unit)===null||!Object.hasOwn(currencyLabels,costCurrency)||
    (costCurrency===choice.source.currency?rate!=='1':!validOfferRate(rate)))return;
  const {deal,source,index,quote}=choice;
  if(quote)editCosts(quote);
  else{
    const rows=(source.tiers?[source.items[index]]:source.items).map(i=>({name:i.name,qty:String(i.qty),unit_price:String(i.unit_price),tax:'0',discount:'0'}));
    quoteForm(deal,null,{items:rows,currency:source.currency,verifiedLabel:source.label},true);
  }
  const line=$('fields').querySelectorAll('.profit-line')[source.tiers?0:index];
  if(!line)return;
  const put=(name,value,type)=>{
    const input=line.querySelector('[name='+name+']');
    input.value=value;
    input.dispatchEvent(new Event(type,{bubbles:true}));
    return input;
  };
  if(supplierId)put('supplier_id',supplierId,'change');
  put('cost_currency',costCurrency,'change');
  if(costCurrency!==source.currency)put('fx_rate',rate,'input');
  put('unit_cost',unit,'input').focus();
}
const directoryPanel=mountRegister(registerRoot,site,{
  companyKey:companyId,companyFor:registeredCompany,
  pendingTeam:r=>pendingTeam(customers?.get(r.crm_id)),
  cardCustomer,openCard,matchCosts,canSeedCost,seedCost,
  currencies:()=>currencyLabels,
  suppliers:select=>fillSuppliers(select,''),
  validOfferRate,
  profit(qty,sale,cost,discount,rate){
    const figures=profitFigures({qty,unit_price:sale,discount},cost,'0',rate);
    return figures?{gross:amountText(figures.gross),cost:amountText(figures.cost),rate:figures.rate,negative:figures.gross<0n}:null;
  },
  hidden:()=>registerPane.hidden,
  linked:t=>state?.deals.find(d=>d.thread_id===t.id||d.id===t.deal_id),
  async openDeal(d){
    try{
      await load();
      if(!deals.has(d.id))throw Error('missing deal');
      switchTo('deals',d.id);
    }catch{notice('未能打开对应询盘，请刷新后再试。',true);}
  },
  createThread:t=>openThread(t,'makeDeal'),
  attachThread:t=>openThread(t,'joinExisting'),
  counts(leads,review,rows,threads){
    const changed=rows!==mailContacts;
    if(changed)mailThreads=new Map(threads.map(t=>[t.id,t]));
    mailContacts=rows;
    registerTotal=leads.length;registerReview=review;
    registerCompanies=firmCounts(leads,registeredCompany).named;
    candidates=leads.filter(row=>!row.crm_removed&&!row.deal_id&&!closed(row.stage));
    $('register').querySelector('b').textContent=registerCompanies+' 家';
    $('register').title=contactCount(leads,registeredCompany)+'，另有 '+review+' 位待核对';
    leadNotice();
    if(view==='kanban')showMailBoard(boardEmpty);
    if(changed&&current&&['customers','deals','due'].includes(view))detail(current);
  },
  async changed(){
    try{await load();notice('已更新客户档案。再次打开此联系人，可关联已有询盘或新建询盘。');}
    catch{notice('客户已建档，请刷新 CRM 后查看。',true);}
  },
  open:openRegistered
});
