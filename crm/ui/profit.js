// Net revenue is already in cents. Extend costs at full precision before rounding.
function marginFigures(net,cost){
  const scale=10000000000n;
  const cents=n=>(n<0n?-1n:1n)*((n<0n?-n:n)+scale/2n)/scale;
  const gross=net*scale-cost;
  return {net,cost:cents(cost),gross:cents(gross),rate:pricePercent(gross,net*scale)};
}
function profitFigures(item,unit,extra,fxRate='1'){
  const [qty,price,discount,buy,fees]=[item.qty,item.unit_price,item.discount||'0',unit,extra||'0'].map(priceUnits);
  if(!qty||price===null||discount===null||discount>100000000n||buy===null||fees===null)return null;
  const net=priceNet(qty,price,discount),raw=convertedCost(qty,buy,fees,fxRate);
  if(raw===null)return null;
  return {...marginFigures(net,raw),raw};
}
function quoteCosts(q){
  return new Map((state.costs||[]).filter(c=>c.site===site&&c.quote_id===q.id).map(c=>[c.line_index,c]));
}
function profitMetrics(node,figures,currency){
  node.replaceChildren();
  for(const [title,value] of [['折后未税收入',figures.net],['总成本',figures.cost],['毛利',figures.gross],['毛利率',figures.rate]]){
    const box=el('div');
    box.append(el('small',title),el('strong',typeof value==='bigint'?currency+' '+amountText(value):value,
      figures.gross<0n&&['毛利','毛利率'].includes(title)?'negative':''));
    node.append(box);
  }
}
function costSummary(q){
  const saved=quoteCosts(q),box=el('section',null,'profit-summary');
  const line=el('div',null,'between');
  line.append(el('strong','内部成本与利润'),btn(saved.size?'查看或修改成本':'填写成本',()=>editCosts(q),'editCosts','btn'));
  box.append(line);
  const names=new Set(q.items.map(item=>item.name.trim().toLowerCase()));
  if(names.size!==q.items.length)box.append(el('small','有同名明细，请核对数量档后查看毛利。'));
  else{
    const rows=q.items.map((item,i)=>{
      const c=saved.get(i);
      return profitFigures(item,c?.unit_cost,c?.extra_cost,c?.cost_currency&&c.cost_currency!==q.currency?c.fx_rate||'':'1');
    });
    const missing=rows.filter(row=>!row).length;
    if(missing)box.append(el('small','还有 '+missing+' 行待填成本，整单利润待核算。'));
    else{
      const total=el('div',null,'profit-metrics');
      profitMetrics(total,marginFigures(rows.reduce((n,r)=>n+r.net,0n),rows.reduce((n,r)=>n+r.raw,0n)),q.currency);
      box.append(total);
    }
  }
  if(saved.size){
    const details=el('details',null,'profit-sources');
    details.append(el('summary','供应商与原币成本 · '+saved.size+' 行'));
    for(const [i,c] of saved){
      const vendor=state.suppliers?.find(s=>s.site===site&&s.id===c.supplier_id);
      const code=c.cost_currency||q.currency;
      details.append(el('small',[
        (i+1)+'. '+(q.items[i]?.name||''),
        vendor?vendor.name+(vendor.active?'':'（已停用）'):'未指定供应商',
        '单位成本 '+code+' '+c.unit_cost,
        priceUnits(c.extra_cost)>0n&&'额外费用 '+code+' '+c.extra_cost,
        code!==q.currency&&('1 '+q.currency+' = '+(c.fx_rate||'待填')+' '+code)
      ].filter(Boolean).join(' · ')));
    }
    box.append(details);
  }
  return box;
}
function editCosts(q){
  const d=deals.get(q.deal_id);
  if(!d||q.site!==site||d.site!==site)return;
  form('cost','成本与利润',quotation(q)+' · '+label(customers.get(d.customer_id))+' · '+d.title+
    '。仅保存此版本的内部成本。更改售价请修订报价。',()=>{
    const costs=sheet.changes();
    if(!costs.length)throw Error('还没有成本变更。');
    return {quote_id:q.id,costs};
  });
  const sheet=profitSheet(null,null,q);
  $('fields').append(sheet.root);
  sheet.update();
  $('save').textContent='保存内部成本';
  openForm();
}

// Only a specifically linked and verified price list can seed a draft.
function verifiedProfitStart(panel,d){
  if(d.site!==site)return;
  const choices=new Map();
  for(const t of mailThreads.values()){
    const source=t.verifiedPrices;
    if(t.deal_id!==d.id||!source||t.site&&t.site!==site||!source.items?.length||
      !['USD','EUR','CNY','GBP','CAD','AUD','JPY'].includes(source.currency))continue;
    const items=source.items.map(i=>({name:i.name,qty:String(i.qty),unit_price:String(i.unit_price),discount:'0',tax:'0'}));
    if(items.some(i=>!i.name||!priceUnits(i.qty)||priceUnits(i.unit_price)===null))continue;
    for(const lines of source.tiers?items.map(item=>[item]):[items]){
      const line=lines[0],currency=source.currency;
      const title=source.label+' · '+(source.tiers?line.qty+' × '+currency+' '+line.unit_price:lines.length+' 项 · '+currency);
      choices.set(JSON.stringify([currency,lines]),{t,title,currency,items:lines,tier:source.tiers});
    }
  }
  if(!choices.size)return;
  const box=el('div',null,'profit-start verified-price'),options=[...choices.values()];
  const explicit=choices.size>1||options[0].tier;
  const select=el('select');
  select.id='verifiedPrice';select.setAttribute('aria-label','已核价邮件和数量档');
  if(explicit)select.add(new Option('选择一个来源或数量档',''));
  options.forEach((entry,i)=>select.add(new Option(entry.title,String(i))));
  const use=btn('带入售价试算',()=>{
    const choice=options[select.value];
    if(!choice||$('editor').open||mailThreads.get(choice.t.id)!==choice.t||dealQuotes.get(d.id)?.length)return;
    quoteForm(d,null,{items:choice.items,currency:choice.currency,verifiedLabel:choice.title,
      note:'核价来源 · '+choice.title},true);
  },'verifiedProfit','btn');
  use.disabled=explicit;
  select.onchange=()=>{use.disabled=select.value==='';};
  box.append(select,use);
  panel.append(box);
}

function priceBookStart(book,customerId,close){
  const panel=el('div',null,'profit-start');
  const available=state.deals.filter(d=>d.site===site&&(!customerId||hasParticipant(d,customerId)));
  if(!available.length){
    panel.append(el('span','先登记一条询盘，即可试算报价利润。'));
    if(state.customers.length)panel.append(btn('新建询盘',()=>{close();dealForm(null,customerId||undefined);}));
    else panel.append(btn('新建客户',()=>{close();customerForm();}));
  }else{
    const select=el('select');
    select.id='profitDeal';
    select.setAttribute('aria-label','选择试算询盘');
    select.add(new Option('选择询盘，填写售价和成本',''));
    for(const d of available)select.add(new Option(label(customers.get(d.customer_id))+' · '+d.title,String(d.id)));
    const start=btn('试算利润',()=>{
      const deal=available.find(d=>d.id===Number(select.value));
      if(deal){close();quoteForm(deal,null,null,true);}
    },'profitStart','btn primary');
    start.disabled=true;
    select.onchange=()=>{start.disabled=!select.value;};
    panel.append(select,start);
  }
  book.querySelector('.pb-filters').hidden=true;
  $('pbEmpty').after(panel);
}

// Keys are the editable line elements, so inserting or removing a row cannot shift its costs.
function profitSheet(items,currency,q,open=false){
  const saved=q?quoteCosts(q):new Map(),entries=new Map();
  const root=el(q?'section':'details',null,'profit-sheet full');
  if(!q){
    root.open=open;
    root.append(el('summary','内部成本与利润 · 可选'));
  }
  const guide=el('p',null,'muted'),rows=el('div'),totals=el('div',null,'profit-metrics');
  const note=el('p',null,'profit-note');
  note.setAttribute('role','status');
  const bar=el('div',null,'profit-bar');
  bar.append(guide,btn('供应商名单',()=>openSuppliers(newId=>{
    const target=active.length===1?active[0]:currentRow;
    for(const e of active){
      const chosen=e===target&&newId;
      fillSuppliers(e.supplier,chosen||Number(e.supplier.value)||null);
      if(chosen)e.supplier.onchange();
    }
  }),'profitSuppliers','btn'));
  root.append(bar,rows,note,totals,el('small','折算成本 =（数量 × 单位成本 + 本行额外费用）÷ 汇率。毛利 = 折后未税收入 − 折算成本。毛利率 = 毛利 ÷ 折后未税收入。供应商和成本只在内部显示。'));
  let code=q?.currency||currency.value,active=[],duplicates=false,currentRow;
  function setCurrency(e,next,rate=''){
    e.code=e.costCurrency.value=next;
    e.fx.disabled=next===code;
    e.fx.value=e.fx.disabled?'1':rate;
    e.fx.placeholder='手填汇率';
    e.fx.parentNode.firstChild.data=e.fx.disabled?'汇率 · 同币种':'汇率 · 1 '+code+' = ? '+next;
    e.unit.parentNode.firstChild.data='单位成本 · '+next;
    e.extra.parentNode.firstChild.data='额外费用 · '+next;
  }
  function make(i){
    const original=saved.get(i),row=el('div',null,'profit-line');
    const title=el('strong'),sale=el('small'),desc=el('div',null,'profit-desc');
    desc.append(title,sale);
    const input=(name,value,label)=>{
      const control=field(name,label,value,'text',false,row);
      control.inputMode='decimal';control.maxLength=19;
      control.pattern='(?:[0-9]{1,12}(?:[.][0-9]{1,6})?|[.][0-9]{1,6})';
      control.title='请填写非负数，最多 12 位整数、6 位小数。';
      return control;
    };
    row.append(desc);
    const supplier=field('supplier_id','供应商',null,{},false,row);
    supplier.parentNode.className='profit-supplier';
    fillSuppliers(supplier,original?.supplier_id);
    const costCurrency=field('cost_currency','成本币种',code,currencyLabels,false,row);
    const fx=input('fx_rate','','手填汇率');
    fx.maxLength=21;
    fx.pattern='(?:[0-9]{1,12}(?:[.][0-9]{1,8})?|[.][0-9]{1,8})';
    fx.title='请输入大于零的汇率，最多 8 位小数。';
    const unit=input('unit_cost',original?.unit_cost||'','单位成本');
    const extra=input('extra_cost',original?.extra_cost||'','本行额外费用');
    unit.placeholder='待填写';extra.placeholder='0';
    const result=el('div',null,'profit-values');
    const e={row,title,sale,unit,extra,result,original,supplier,costCurrency,fx};
    setCurrency(e,original?.cost_currency||code,original?.fx_rate);
    row.addEventListener('focusin',()=>{currentRow=e;});
    supplier.onchange=()=>{
      const vendor=state.suppliers?.find(s=>s.site===site&&String(s.id)===supplier.value);
      if(vendor?.currency&&vendor.currency!==e.code&&!unit.value&&!extra.value&&(fx.disabled||!fx.value))
        setCurrency(e,vendor.currency);
      calculate();
    };
    costCurrency.onchange=()=>{
      if(costCurrency.value===e.code)return;
      if((unit.value||priceUnits(extra.value||'0')!==0n||(!fx.disabled&&fx.value))&&
        !confirm('改用 '+costCurrency.value+' 将清空本行的成本、费用和汇率，不会自动换汇。继续吗？')){
        costCurrency.value=e.code;
        return;
      }
      unit.value=extra.value='';
      setCurrency(e,costCurrency.value);
      calculate();
    };
    e.apply=btn('套用到同币种空白行',()=>{
      for(const other of active)if(other.code===e.code&&!other.fx.value)other.fx.value=fx.value;
      calculate();
    },null,'link profit-apply');
    e.apply.hidden=true;
    row.append(result,e.apply);
    return e;
  }
  function update(){
    if(!q&&!root.open&&!entries.size)return;
    if(!q&&code!==currency.value){
      if(active.some(e=>e.unit.value||e.extra.value||!e.fx.disabled&&e.fx.value)&&
        !confirm('报价改为 '+currency.value+'。保留已有成本及其币种，清空旧汇率。请核对售价并重新填写跨币汇率。继续吗？')){
        currency.value=code;
      }else{
        code=currency.value;
        for(const e of active)setCurrency(e,e.unit.value||e.extra.value||e.supplier.value||!e.fx.disabled?e.code:code);
      }
    }
    const source=q?q.items:Array.from(items.children);
    for(const [key,e] of entries)if(!source.includes(key)){e.row.remove();entries.delete(key);}
    const names=new Set();
    duplicates=false;
    active=source.map((key,i)=>{
      const item=q?key:Object.fromEntries(Array.from(key.querySelectorAll('input'),input=>[input.name,input.value.trim()]));
      const name=item.name.toLowerCase().replace(/\s+/g,' ');
      if(name&&names.has(name))duplicates=true;
      if(name)names.add(name);
      if(!entries.has(key))entries.set(key,make(i));
      const e=entries.get(key);
      if(rows.children[i]!==e.row)rows.insertBefore(e.row,rows.children[i]||null);
      e.title.textContent=(i+1)+'. '+(item.name||'未命名项目');
      e.sale.textContent=(item.qty||'—')+' × '+code+' '+(item.unit_price||'—')+' · 折扣 '+(item.discount||'0')+'%';
      e.item=item;
      return e;
    });
    calculate();
  }
  function calculate(){
    guide.textContent='报价币种 '+code+'。单位成本和本行费用使用成本币种。免费项目填 0。';
    let net=0n,raw=0n,missing=0;
    for(const e of active){
      const fx=e.fx.value.trim();
      const validRate=convertedCost(1000000n,1000000n,0n,fx)!==null;
      e.apply.hidden=e.fx.disabled||!validRate||!active.some(other=>other.code===e.code&&!other.fx.value);
      e.fx.setCustomValidity(!validRate&&(fx||e.unit.value)?'请填大于零的汇率，最多 8 位小数。':'');
      const f=validRate&&profitFigures(e.item,e.unit.value.trim(),e.extra.value.trim(),fx);
      e.result.replaceChildren();
      if(!f){
        missing++;
        e.result.append(el('small',!validRate?'请填写换算汇率':e.unit.value?'请核对数量、单价和成本':'成本待填写'));
        continue;
      }
      net+=f.net;raw+=f.raw;
      e.result.append(el('strong','毛利 '+code+' '+amountText(f.gross)+' · '+f.rate,f.gross<0n?'negative':''),
        el('small','未税收入 '+code+' '+amountText(f.net)+' · 成本 '+code+' '+amountText(f.cost)));
    }
    totals.hidden=duplicates||!!missing;
    note.textContent=duplicates?'有同名项目，仅显示逐行利润。阶梯价请只保留本次数量档，报价金额仍按全部项目汇总。':
      missing?'还有 '+missing+' 行待补齐，暂不计算整单利润。':net?'整单利润 · '+code:'收入为零，毛利率不适用。';
    if(!totals.hidden)profitMetrics(totals,marginFigures(net,raw),code);
  }
  function changes(){
    update();
    const result=[];
    active.forEach(({unit,extra,original,supplier,fx,code:cost_currency},line_index)=>{
      const unit_cost=unit.value.trim(),extra_cost=extra.value.trim()||'0';
      const supplier_id=supplier.value?Number(supplier.value):null,fx_rate=fx.value.trim();
      if(!unit_cost){
        if(priceUnits(extra_cost)!==0n)throw Error('第 '+(line_index+1)+' 行有额外费用，请同时填写单位成本。');
        if(!original&&(supplier_id||!fx.disabled&&fx_rate))throw Error('请补填第 '+(line_index+1)+' 行单位成本，或清空供应商和汇率。');
        if(original)result.push({line_index,clear:true});
      }else if(!original||unit_cost!==original.unit_cost||extra_cost!==original.extra_cost||
        cost_currency!==(original.cost_currency||code)||fx_rate!==(original.fx_rate||'1')||supplier_id!==(original.supplier_id||null)){
        if(!profitFigures(active[line_index].item,unit_cost,extra_cost,fx_rate))throw Error('请核对第 '+(line_index+1)+' 行成本及汇率。');
        result.push({line_index,unit_cost,extra_cost,cost_currency,fx_rate,supplier_id,target_margin:original?.target_margin||'0'});
      }
    });
    if(result.some(r=>r.clear)&&!confirm('确认清除本次留空的已有成本？清除后相应利润将变为待核算。'))throw Error('未清除成本。');
    if(!q&&result.length&&duplicates)throw Error('请核对同名项目。阶梯价请只保留一档，不同规格请分别命名。');
    return result;
  }
  root.oninput=event=>{if(event.target.tagName==='INPUT')calculate();};
  if(!q)root.ontoggle=update;
  return {root,changes,update};
}
