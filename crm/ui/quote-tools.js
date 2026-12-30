'use strict';

// Quantity and unit price use six decimal places. The discounted line net is in cents.
function priceUnits(value) {
  if (typeof value!=='string'||!/^(?:[0-9]{1,12}(?:\.[0-9]{1,6})?|\.[0-9]{1,6})$/.test(value))return null;
  const [whole,part='']=value.split('.');
  return BigInt(whole+part.padEnd(6,'0'));
}
function priceNet(qty,price,discount) {
  const gross=(qty*price+5000000000n)/10000000000n;
  return gross-(gross*discount+50000000n)/100000000n;
}
function priceDecimal(n) {
  return (n/1000000n)+'.'+String(n%1000000n).padStart(6,'0').replace(/0{1,4}$/,'');
}
function pricePercent(delta,base) {
  if (!base)return '—';
  const abs=delta<0n?-delta:delta;
  const value=(abs*10000n+base/2n)/base;
  return (delta<0n?'−':'')+amountText(value)+'%';
}
function priceMargin(row,unit,extra,margin,fxRate='1') {
  // Compare the exact extended costs to the actual rounded revenue, not a rounded margin.
  const cents=10000000000n,scale=100000000n;
  const cost=convertedCost(row.qty,unit,extra,fxRate);
  if(cost===null)return null;
  const income=row.net*cents;
  const qualifies=value=>value>0n && value*(scale-margin)>=cost*scale;
  let low=0n,high=999999999999999999n;
  const enough=p=>qualifies(priceNet(row.qty,p,row.discount)*cents);
  const possible=enough(high);
  if(possible)while(low<high){
    const mid=(low+high)/2n;
    if(enough(mid))high=mid;else low=mid+1n;
  }
  const gross=income-cost;
  const profit=gross<0n?-((-gross+cents/2n)/cents):(gross+cents/2n)/cents;
  return {profit,rate:pricePercent(gross,income),floor:possible?low:null,ok:qualifies(income)};
}

function openPriceBook(customerId=0,quoteId=0) {
  if(!state||$('priceBook'))return;
  const book=el('dialog');
  book.id='priceBook';
  book.setAttribute('aria-labelledby','pbTitle');
  book.innerHTML=`
    <div class="between pb-head"><h2 id="pbTitle"></h2><button type="button" class="btn" id="pbClose">关闭</button></div>
    <div class="pb-filters">
      <label>客户<select id="pbCustomer"></select></label>
      <label>报价状态<select id="pbStatus">
        <option value="issued">不含草稿</option><option value="">全部状态</option>
        <option value="sent">已发出</option><option value="accepted">已接受</option>
        <option value="declined">已拒绝</option><option value="draft">草稿</option>
      </select></label>
      <label>产品关键词<input id="pbSearch" type="search" placeholder="输入型号或名称" autocomplete="off"></label>
      <label>产品 / 规格<select id="pbProduct"></select></label>
      <label>币种<select id="pbCurrency"></select></label>
      <label>数量<select id="pbQty"></select></label>
    </div>
    <p id="pbEmpty" hidden></p>
    <div class="pb-content">
      <section>
        <div class="between"><h3>客户价格走势</h3><small id="pbSeries"></small></div>
        <div class="between"><strong id="pbCurrent"></strong><span id="pbDelta"></span></div>
        <div id="pbGraph"></div>
        <p class="muted">折后未税单价按行净额除以数量计算。仅比较同客户、同名产品、同币种、同数量的记录，按报价日期依次排列。</p>
        <div class="between pb-sub"><h3 id="pbCount"></h3><div id="pbPages" class="row"></div></div>
        <div id="pbRows"></div>
      </section>
      <section id="pbCost">
        <div class="between"><h3>内部利润测算</h3><button type="button" class="link" id="pbQuote">打开原报价 ↗</button></div>
        <p id="pbSource"></p><p id="pbValues"></p>
        <form autocomplete="off">
          <!-- @book-fx --><label>单位成本<input id="pbUnit" inputmode="decimal" maxlength="19" placeholder="按成本币种填写"></label>
          <div class="pb-pair">
            <label>本行额外费用<input id="pbExtra" inputmode="decimal" maxlength="19"></label>
            <label>目标毛利率 %<input id="pbMargin" inputmode="decimal" maxlength="19" placeholder="选填，留空按 0%"></label>
          </div>
          <dl><dt>折后未税收入</dt><dd id="pbRevenue"></dd><dt>折算成本</dt><dd id="pbConverted"></dd><dt>毛利</dt><dd id="pbProfit"></dd>
            <dt>毛利率</dt><dd id="pbRate"></dd><dt>最低报价单价</dt><dd id="pbFloor"></dd></dl>
          <p id="pbCheck" role="status"></p><p id="pbRounded" hidden></p>
          <p class="muted">底价保留本行折扣，按目标毛利率反推税前、折前单价，精确到 6 位小数。成本只在内部查看，不打印。</p>
          <button type="submit" id="pbSave" class="btn primary">保存本行成本</button>
          <p id="pbResult" role="status"></p>
        </form>
      </section>
    </div>`;
  document.body.append(book);
  const rows=[];
  for(const q of state.quotes){
    const d=deals.get(q.deal_id),c=d&&customers.get(d.customer_id);
    if(!c||[c,d,q].some(r=>r.site&&r.site!==site))continue;
    q.items.forEach((item,i)=>{
      const qty=priceUnits(item.qty),price=priceUnits(item.unit_price),discount=priceUnits(item.discount||'0');
      if(!qty||price===null||discount===null||discount>100000000n)return;
      const net=priceNet(qty,price,discount);
      const product=item.name.trim().toLowerCase().replace(/\s+/g,' ');
      rows.push({q,c,item,i,product,qty,discount,net,day:q.issued_on||q.created.slice(0,10),
        unit:(net*10000000000n+qty/2n)/qty});
    });
  }
  rows.sort((a,b)=>b.day.localeCompare(a.day)||b.q.created.localeCompare(a.q.created)||b.q.id-a.q.id||a.i-b.i);
  const customer=$('pbCustomer'),product=$('pbProduct'),currency=$('pbCurrency'),quantity=$('pbQty'),status=$('pbStatus');
  const search=$('pbSearch'),form=book.querySelector('form'),save=$('pbSave');
  const inputs=[$('pbUnit'),$('pbExtra'),$('pbMargin')];
  const controls=[customer,product,currency,quantity,status,search];
  let chosen,visible=[],page=0,original='',busy=false,filterValues=[];
  const values=()=>inputs.map((i,n)=>i.value.trim()||(n?'0':''));
  const fx=bookCurrency(book,()=>chosen,calculate);
  const allValues=()=>values().concat(fx.values());
  const dirty=()=>!!chosen&&allValues().join('|')!==original;
  const discard=()=>!busy&&(!dirty()||confirm('离开将放弃本行未保存的成本，继续吗？'));
  const leave=e=>{if(dirty()||busy){e.preventDefault();e.returnValue='';}};
  const close=()=>{window.removeEventListener('beforeunload',leave);book.close();book.remove();};
  $('pbClose').onclick=()=>{if(discard())close();};
  book.oncancel=e=>{e.preventDefault();if(discard())close();};
  window.addEventListener('beforeunload',leave);
  $('pbTitle').textContent=brand+' · 产品价格库';
  if(!rows.length)priceBookStart(book,customerId,close);
  $('pbQuote').onclick=()=>{
    if(!discard())return;
    close();switchTo('quotes',chosen.q.id);
    $('summary').scrollIntoView({block:'nearest'});
  };
  function fill(control,entries,value) {
    control.replaceChildren();
    for(const [id,name] of entries)control.add(new Option(name,id));
    if(entries.has(value))control.value=value;
    control.disabled=!entries.size;
  }
  const initial=rows.find(r=>r.q.id===quoteId);
  const contacts=new Map([['','全部客户']]);
  for(const {q} of rows)for(const p of dealParticipants(deals.get(q.deal_id))){
    const owner=customers.get(p.customer_id);
    if(owner&&!owner.archived)contacts.set(String(owner.id),label(owner)+' · #'+owner.id);
  }
  if(customerId&&!contacts.has(String(customerId))&&customers.has(customerId)&&!customers.get(customerId).archived)contacts.set(String(customerId),label(customers.get(customerId)));
  fill(customer,contacts,String(initial?.c.id||customerId||''));
  if(initial?.q.status==='draft')status.value='draft';
  function filter(first=false) {
    const key=search.value.trim().toLowerCase();
    let picked=rows.filter(r=>(!customer.value||hasParticipant(deals.get(r.q.deal_id),Number(customer.value)))&&
      (status.value==='issued'?r.q.status!=='draft':!status.value||r.q.status===status.value)&&r.product.includes(key));
    const names=new Map();
    for(const r of picked)if(!names.has(r.product))names.set(r.product,r.item.name);
    fill(product,names,first&&initial?initial.product:product.value);
    product.title=product.selectedOptions[0]?.textContent||'';
    picked=picked.filter(r=>r.product===product.value);
    fill(currency,new Map(picked.map(r=>[r.q.currency,currencyLabels[r.q.currency]||r.q.currency])),first&&initial?initial.q.currency:currency.value);
    picked=picked.filter(r=>r.q.currency===currency.value);
    const amounts=new Set(picked.map(r=>String(r.qty)));
    const quantities=new Map([['','所有数量']]);
    for(const v of [...amounts].sort((a,b)=>BigInt(a)<BigInt(b)?-1:1))quantities.set(v,priceDecimal(BigInt(v)).replace(/\.00$/,''));
    fill(quantity,quantities,first?'':quantity.value);
    visible=picked.filter(r=>!quantity.value||quantity.value===String(r.qty));
    filterValues=controls.map(c=>c.value);
    $('pbEmpty').hidden=!!visible.length;
    $('pbEmpty').textContent=rows.length?'没有匹配的价格。可调整客户、产品或状态筛选，查看草稿请选择「全部状态」。':'当前品牌暂无报价。试算不会登记报价，确认保存后才写入。';
    book.querySelector('.pb-content').hidden=!visible.length;
    page=0;chosen=first&&visible.includes(initial)?initial:visible[0];
    if(chosen){page=Math.floor(visible.indexOf(chosen)/30);selectRow(chosen);}
  }
  function applyFilters(){
    if(!discard()){
      controls.forEach((c,i)=>c.value=filterValues[i]);
      return;
    }
    filter();
  }
  for(const c of controls)c.onchange=applyFilters;
  search.onchange=null;search.oninput=applyFilters;
  function showRows(){
    const count=Math.ceil(visible.length/30);
    const container=$('pbRows');
    container.replaceChildren();
    $('pbCount').textContent='同款报价 · '+visible.length+' 条';
    pageControls($('pbPages'),page,count,'同款报价',i=>{
      if(discard()){page=i;selectRow(visible[page*30]);container.scrollTop=0;}
    });
    for(const r of visible.slice(page*30,page*30+30)){
      const b=btn('',()=>{
        if(r!==chosen){
          if(!discard())return;
          selectRow(r);
        }
        if(matchMedia('(max-width:800px)').matches)$('pbCost').scrollIntoView({block:'start'});
      },null,'pb-row');
      b.setAttribute('aria-pressed',String(r===chosen));
      const a=el('span'),m=el('span'),price=el('span');
      a.append(el('b',label(r.c)),el('small',r.day+' · '+quotation(r.q)));
      m.append(el('span',statusText[r.q.status]),el('small','数量 '+r.item.qty));
      price.append(el('b',r.q.currency+' '+priceDecimal(r.unit)),el('small','原价 '+r.item.unit_price+' · 折扣 '+(r.item.discount||0)+'%'));
      b.append(a,m,price);container.append(b);
    }
  }
  function chart(row) {
    const points=visible.filter(r=>r.c.id===row.c.id&&r.qty===row.qty).reverse();
    const prev=points.slice(0,points.indexOf(row)).reverse().find(r=>r.q.id!==row.q.id);
    $('pbSeries').textContent=label(row.c)+' · 数量 '+row.item.qty+' · '+points.length+' 条';
    $('pbCurrent').textContent=row.q.currency+' '+priceDecimal(row.unit);
    const diff=prev?row.net-prev.net:0n;
    $('pbDelta').textContent=!prev?'暂无更早同口径报价':!prev.net?'上次单价为零，暂无涨跌幅':
      '较上次 '+(diff>0n?'+':'')+pricePercent(diff,prev.net);
    const graph=$('pbGraph');
    graph.replaceChildren();
    if(points.length<2){
      graph.append(el('small','再有一条同口径报价即可查看趋势。'));return;
    }
    const ns='http://www.w3.org/2000/svg';
    const svg=document.createElementNS(ns,'svg');
    svg.setAttribute('viewBox','0 0 600 105');svg.setAttribute('preserveAspectRatio','none');
    svg.setAttribute('aria-label','历次折后未税单价，时间从左到右');
    const values=points.map(r=>r.net);
    const lo=values.reduce((m,v)=>v<m?v:m),hi=values.reduce((m,v)=>v>m?v:m);
    const x=i=>7+586*i/(points.length-1);
    const y=v=>hi===lo?52:95-85*Number(v-lo)/Number(hi-lo);
    const line=document.createElementNS(ns,'polyline');
    line.setAttribute('points',values.map((v,i)=>x(i)+','+y(v)).join(' '));
    svg.append(line);
    points.forEach((r,i)=>{
      if(points.length>100&&r!==row)return;
      const point=document.createElementNS(ns,'circle');
      point.setAttribute('cx',x(i));point.setAttribute('cy',y(r.net));point.setAttribute('r',r===row?6:3);
      const title=document.createElementNS(ns,'title');
      title.textContent=r.day+' · '+quotation(r.q)+' · '+r.q.currency+' '+priceDecimal(r.unit);
      point.append(title);svg.append(point);
    });
    const axis=el('div',null,'between');
    axis.append(el('small',points[0].day),el('small',points.at(-1).day));
    const unit=net=>priceDecimal((net*10000000000n+row.qty/2n)/row.qty);
    const range=el('small',row.q.currency+' 区间 '+unit(lo)+' – '+unit(hi)+(prev?'　上次 '+unit(prev.net):''));
    graph.append(range,svg,axis);
  }
  function selectRow(row){
    chosen=row;
    showRows();chart(row);
    const saved=state.costs?.find(m=>m.quote_id===row.q.id&&m.line_index===row.i);
    $('pbSource').textContent=quotation(row.q)+' · 第 '+(row.i+1)+' 行 · '+label(row.c);
    $('pbValues').textContent=row.item.name+' · '+row.item.qty+' × '+row.q.currency+' '+row.item.unit_price+' · 折扣 '+row.item.discount+'%';
    inputs[0].value=saved?.unit_cost??'';
    inputs[1].value=saved?.extra_cost??'0';
    inputs[2].value=saved?.target_margin??'';
    fx.load(saved);
    original=allValues().join('|');
    $('pbResult').textContent=state.offline?'当前为只读副本，联网后可保存。':saved?'已读取本行保存的成本。':'仅试算。需要保留时请点击保存。';
    calculate();
  }
  function calculate(){
    const [unit,extra,margin]=values().map(priceUnits);
    const valid=unit!==null&&extra!==null&&margin!==null&&margin<100000000n;
    const converted=valid?convertedCost(chosen.qty,unit,extra,fx.rate()):null;
    $('pbConverted').textContent=converted===null?'—':chosen.q.currency+' '+amountText((converted+5000000000n)/10000000000n);

    const money=value=>chosen.q.currency+' '+amountText(value);
    $('pbRevenue').textContent=money(chosen.net);
    for(const id of ['pbProfit','pbRate','pbFloor'])$(id).textContent='—';
    save.disabled=!valid||busy||!dirty()||!!state.offline;
    $('pbRounded').hidden=true;
    if(!valid){
      $('pbCheck').classList.remove('warn');
      $('pbCheck').textContent='请输入非负成本、费用和低于 100% 的目标毛利率，最多 12 位整数、6 位小数。';
      return false;
    }
    if(converted===null){
      $('pbCheck').textContent='请输入大于零的手动汇率，最多 8 位小数。';
      save.disabled=true;
      return false;
    }
    const m=priceMargin(chosen,unit,extra,margin,fx.rate());
    $('pbProfit').textContent=money(m.profit);
    $('pbRate').textContent=m.rate;
    $('pbFloor').textContent=m.floor==null?'无可行单价':chosen.q.currency+' '+priceDecimal(m.floor);
    if(m.floor!==null&&m.floor%10000n){
      const cents=(m.floor+9999n)/10000n;
      $('pbRounded').textContent=cents<100000000000000n?'若单价保留两位小数，至少报 '+money(cents)+'。':'两位小数报价无法达到目标。';
      $('pbRounded').hidden=false;
    }
    $('pbCheck').textContent=!chosen.net?'收入为零，无法计算毛利率。':m.ok?'已达到目标毛利率。':'当前报价低于目标毛利率。';
    $('pbCheck').classList.toggle('warn',!m.ok);
    return true;
  }
  form.oninput=()=>{$('pbResult').textContent=dirty()?'有未保存的成本变更。':'';calculate();};
  form.onsubmit=async e=>{
    e.preventDefault();
    if(!chosen||busy||state.offline||!dirty()||!calculate())return;
    const [unit_cost,extra_cost,target_margin]=values();
    busy=true;book.inert=true;
    try{
      await saveQuoteCost({quote_id:chosen.q.id,line_index:chosen.i,unit_cost,extra_cost,target_margin,...fx.data()});
      original=allValues().join('|');
      $('pbResult').textContent='已保存此行内部成本。';
    }catch(err){$('pbResult').textContent=err.message||'保存失败，请刷新核对。';}
    finally{busy=false;book.inert=false;calculate();}
  };
  book.showModal();
  filter(true);
}

// Compare only unambiguous line identities. Never convert currencies or guess a quantity tier.
function renderOrderCheck(container,result,deal) {
  const doc=result?.document,source=result?.source||{};
  const retained=source.fingerprint&&container.dataset.fingerprint===source.fingerprint&&container.dataset.deal===String(deal?.id)
    ? container.querySelector('select')?.value : '';
  container.replaceChildren();
  container.hidden=!doc?.kind;
  if(container.hidden)return;
  container.dataset.fingerprint=source.fingerprint||'';
  container.dataset.deal=String(deal?.id);
  const kind={po:'采购订单 PO',pi:'形式发票 PI',ambiguous:'多份单据待拆分'}[doc.kind];
  const heading=[kind,doc.number].filter(Boolean).join(' · ');
  const meta=[['日期',doc.date],['交期',doc.delivery],['条款',doc.terms],['单据总额',doc.total&&[result.currency,doc.total].filter(Boolean).join(' ')]]
    .filter(([,v])=>v).map(([k,v])=>k+' '+v);
  container.append(el('h3',heading));
  if(meta.length){
    const fields=el('div',null,'oc-meta');
    fields.append(...meta.map(value=>el('span',value)));
    container.append(fields);
  }
  for(const text of doc.warnings)container.append(el('p',text,'oc-alert'));
  if(doc.evidence.length){
    const proof=el('details');
    proof.append(el('summary','查看单据依据'),...doc.evidence.map(s=>el('p',s)));
    container.append(proof);
  }
  if(doc.kind==='ambiguous')return;
  function preview(target){
    if(!result.items.length)return;
    const currency=result.currency?result.currency+' ':'';
    const lines=el('div',null,'oc-lines oc-preview');
    for(const [i,item] of result.items.entries()){
      const line=el('div'),values=el('span',item.qty+' × '+currency+item.unit_price);
      const total=doc.line_totals?.[i];
      if(total!=null)values.append(el('b','复算 '+currency+total));
      line.append(el('strong',item.name),values);
      lines.append(line);
    }
    const sum=doc.calculated_total!=null?' · 复算合计 '+currency+doc.calculated_total:'';
    target.append(el('p','单据明细 · '+result.items.length+' 项'+sum,'oc-count'),lines);
  }
  if(!deal||deal.site!==site||source.site!==site||source.deal_id&&source.deal_id!==deal.id){
    if(!deal&&source.site===site)preview(container);
    container.append(el('p','请先选择本品牌对应的询盘。'));
    return;
  }
  const choices=state.quotes.filter(q=>q.site===site&&q.deal_id===deal.id&&q.is_latest&&
    (q.status==='accepted'||q.status==='sent'&&!q.expired&&q.valid_until>=dateAfter()));
  const select=el('select'),summary=el('div');
  if(choices.length){
    const label=el('label','对照报价');
    select.add(new Option('有多份可用报价，请选择',''));
    for(const q of choices)select.add(new Option(quotation(q)+' · '+statusText[q.status],q.id));
    if(choices.length===1)select.remove(0);
    else if(choices.some(q=>String(q.id)===retained))select.value=retained;
    label.append(select);
    container.append(label);
  }else{
    container.append(el('p','没有可对照的报价。仅使用已接受，或已发出且未过期的最新版本。','oc-alert'));
  }
  container.append(summary);
  function draw(){
    summary.replaceChildren();
    const q=choices.find(row=>String(row.id)===select.value);
    if(!q)preview(summary);
    if(choices.length&&!q)return;
    const report=[heading,...meta,'来源 '+[source.id?'邮件 #'+source.id:'',source.name,source.fingerprint].filter(Boolean).join(' · ')];
    const flags=[...doc.warnings,...(result.warnings||[])];
    if(source.peer&&!contactMatch(deal,source.peer)){
      flags.push('往来邮箱与客户档案不同，请核对归属。');
      summary.append(el('p',flags.at(-1),'oc-alert'));
    }
    if(q){
      const same=!!result.currency&&result.currency===q.currency;
      report.push('对照 '+quotation(q)+' · '+statusText[q.status]+' · '+q.currency+' '+q.total);
      if(!same||!doc.total)summary.append(el('p','报价总额 '+q.currency+' '+q.total));
      if(!same&&result.currency){
        const text='币种不同，单据 '+result.currency+'，报价 '+q.currency+'，仅核对品项与数量。';
        flags.push(text);summary.append(el('p',text,'oc-alert'));
      }
      if(q.terms){
        summary.append(el('p','报价条款 · '+q.terms));
        report.push('报价条款 '+q.terms);
      }
      const norm=v=>v.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
      const amount=v=>{
        const [whole,fraction='']=String(v).split('.');
        return BigInt(whole+fraction.padEnd(6,'0'));
      };
      const groups=new Map();
      for(const [key,rows] of [['quote',q.items],['order',result.items]])for(const row of rows){
        const id=norm(row.name);
        if(!groups.has(id))groups.set(id,{name:row.name,quote:[],order:[]});
        groups.get(id)[key].push(row);
      }
      const lines=el('div',null,'oc-lines');
      let matches=0,issues=0;
      if(!result.items.length)flags.push('单据无可靠明细，无法核对项目。');
      if(result.items.length)for(const {name,order,quote} of groups.values()){
        const diff=[];
        if(order.length>1||quote.length>1)diff.push('同名多行或阶梯价，需核对数量档');
        else if(!quote.length)diff.push('仅单据有此项，核对是否更名');
        else if(!order.length)diff.push('单据未识别此报价项，核对原件');
        else{
          const [a]=quote,[b]=order;
          for(const [field,title] of [['qty','数量'],['unit_price','单价'],['discount','折扣 %'],['tax','税率 %']]){
            if(field==='unit_price'&&!same)continue;
            if(amount(a[field]??'0')!==amount(b[field]??'0'))diff.push(title+' '+(a[field]??'0')+' → '+(b[field]??'0'));
          }
        }
        if(diff.length)issues++;
        else if(same)matches++;
        const line=el('div');
        line.append(el('strong',name),el('span',diff.join('，')||(same?'明细一致':'数量一致，单价未比'),diff.length?'oc-alert':''));
        const text=(arr)=>arr.map(r=>r.qty+' × '+r.unit_price).join('、')||'—';
        const values='报价 '+text(quote)+'　单据 '+text(order);
        line.append(el('small',values));
        lines.append(line);
        if(diff.length)report.push(name+' · '+diff.join('，')+' · '+values);
      }
      const count=result.items.length?'逐项核对 · '+(same?matches+' 项一致':'单价未比')+' · '+issues+' 项需查验':'单据无可靠明细，无法核对项目。';
      report.splice(1,0,count);
      summary.append(el('p',count,'oc-count'));
      if(same&&doc.total){
        const delta=amount(doc.total)-amount(q.total);
        const equal=delta===0n;
        const abs=delta<0n?-delta:delta;
        const fraction=String(abs%1000000n).padStart(6,'0').replace(/0+$/,'').padEnd(2,'0');
        const change=(delta>0n?'+':'−')+(abs/1000000n)+'.'+fraction;
        const info=(equal?'单据总额与报价一致':'总额不同，差额 '+change)+' · '+q.currency+' '+q.total+' → '+doc.total;
        summary.append(el('p',info,equal?'':'oc-alert'));report.push(info);
      }
      if(lines.childElementCount){
        summary.append(el('p','报价 → 单据。按完整项目名匹配，未写折扣和税率按 0 显示。请另核对单位、条款及运费。','muted'),lines);
      }
    }else report.push('当前无可对照的报价。');
    if(flags.length)report.splice(1,0,...flags);
    const note=report.join('\n');
    const save=btn(q?'核对结果带入跟进':'单据摘要带入跟进',()=>{
      if(state.offline||!check.checked)return;
      const brief=note.length>5000?note.slice(0,4920)+'\n记录已节选，请查看原件。':note;
      window.recordOrderCheck(deal,brief);
    },'orderDraft');
    const check=el('input'),verify=el('label',null,'sheet-verify');
    check.type='checkbox';
    verify.append(check,document.createTextNode('已核对单据归属、原文及差异。下一步仍可编辑。'));
    save.disabled=true;
    check.onchange=()=>{save.disabled=!check.checked||!!state.offline;};
    summary.append(verify,save);
  }
  select.onchange=draw;
  draw();
}

'use strict';
async function saveQuoteCost(record){
  const saved=await api('crm/cost',record);
  if(Number.isSafeInteger(saved.revision))state.revision=saved.revision;
  state.costs=(state.costs||[]).filter(c=>c.quote_id!==record.quote_id||c.line_index!==record.line_index);
  state.costs.push({...record,site});
  if(view==='quotes'&&current?.id===record.quote_id)detail(current);
}

function editReminder(q){
  form('reminder','报价跟进设置',quotation(q)+' · 未指定跟进日时，发出 2 天后提醒。确认回复日留空可重新启用提醒。',data=>({...data,quote_id:q.id}));
  field('sent_on','实际发出日期',q.sent_on||q.issued_on||q.created.slice(0,10),'date',true).max=dateAfter();
  field('follow_on','指定跟进日',q.follow_on,'date');
  field('reply_on','已确认客户回复日',q.reply_on,'date').max=dateAfter();
  openForm();
}

function quoteAlerts(){
  const today=dateAfter(),end=dateAfter(7),lastIn=new Map();
  for(const m of state.emails||[]){
    if(m.folder==='inbox'&&m.date>(lastIn.get(m.deal_id)||''))lastIn.set(m.deal_id,m.date);
  }
  const rows=[];
  for(const q of state.quotes){
    const d=deals.get(q.deal_id);
    if(!q.is_latest||!d||closed(d.stage)||!['draft','sent'].includes(q.status))continue;
    const due=q.valid_until<=end;
    const sent=q.sent_on||q.issued_on||q.created.slice(0,10);
    const follow=q.follow_on||new Date(Date.parse(sent)+172800000).toISOString().slice(0,10);
    const waiting=q.status==='sent'&&follow<=today&&!q.reply_on&&(lastIn.get(d.id)||'').slice(0,10)<=sent;
    if(!due&&!waiting)continue;
    const reason=[];
    if(due)reason.push((q.valid_until<today?'已过期':q.valid_until===today?'今天到期':'即将到期')+' · '+q.valid_until);
    if(waiting)reason.push('未见关联回复 · 应跟进 '+follow);
    rows.push({q,d,reason,day:due&&(!waiting||q.valid_until<follow)?q.valid_until:follow});
  }
  return rows.sort((a,b)=>a.day.localeCompare(b.day));
}
function showAlerts(){
  const list=$('alertRows'),rows=quoteAlerts();
  list.replaceChildren();
  $('alertTitle').textContent=brand+' · 报价提醒';
  for(const {q,d,reason} of rows){
    const line=el('article'),actions=el('div',null,'tools');
    const open=()=>{$('quoteAlerts').close();switchTo('quotes',q.id);};
    actions.append(btn('查看报价',open));
    if(q.status==='sent')actions.append(btn('跟进设置',()=>{open();editReminder(q);}));
    line.append(el('strong',label(customers.get(d.customer_id))+' · '+d.title),
      el('p',quotation(q)+' · '+statusText[q.status]+' · '+q.currency+' '+q.total),
      el('p',reason.join('　'),'warn'),actions);
    list.append(line);
  }
  if(!rows.length)list.append(el('p','没有需要处理的最新报价。'));
  $('quoteAlerts').showModal();
}
window.refreshQuoteTools=()=>{
  if(!state||!deals||!state.quotes)return;
  $('quoteTools').hidden=false;
  $('dueQuoteCount').textContent=quoteAlerts().length;
};
window.recordOrderCheck=(d,text)=>{
  if(!d||!quoteSource?.document?.kind||d.site!==site||state.offline||quoteBusy||
     Number($('sheetDeal').value)!==d.id||quoteSource.source.deal_id&&quoteSource.source.deal_id!==d.id)return;
  $('readSheet').close();
  switchTo('deals',d.id);
  logForm(d,text,quoteSource.source.cloud||quoteSource.source.id?'email':'note');
  $('editor').dataset.imported='yes';
};
$('openPriceBook').onclick=()=>openPriceBook();
$('dueQuotes').onclick=showAlerts;
$('closeAlerts').onclick=()=>$('quoteAlerts').close();
window.refreshQuoteTools();
