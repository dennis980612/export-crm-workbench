const currencyLabels={USD:'USD · 美元',EUR:'EUR · 欧元',CNY:'CNY · 人民币',GBP:'GBP · 英镑',CAD:'CAD · 加元',AUD:'AUD · 澳元',JPY:'JPY · 日元'};
for(const option of $('sheetCurrency').options)if(Object.hasOwn(currencyLabels,option.value))option.textContent=currencyLabels[option.value];
function suppliersHere(){
  return (state?.suppliers||[]).filter(v=>v.site===site).sort((a,b)=>Number(b.active)-Number(a.active)||a.name.localeCompare(b.name,'zh-CN'));
}
function fillSuppliers(select,selectedId){
  select.replaceChildren(new Option('未指定',''));
  const id=String(selectedId??'');
  for(const v of suppliersHere()){
    if(v.active||String(v.id)===id)
      select.add(new Option(v.name+(v.active?'':'（已停用）'),String(v.id)));
  }
  select.value=id;
  if(select.selectedIndex<0)select.value='';
}

function openSuppliers(onChoose){
  if(!state||$('vendorDialog'))return;
  const dialog=el('dialog');
  dialog.id='vendorDialog';
  dialog.setAttribute('aria-labelledby','vendorTitle');
  dialog.innerHTML='<div class="between vendor-head"><h2 id="vendorTitle"></h2><button class="btn" id="vendorClose" type="button">关闭</button></div>'+
    '<div id="vendorBar"><input id="vendorQuery" autocomplete="off" type="search" placeholder="搜索供应商、联系人、邮箱或电话" aria-label="搜索供应商"><select id="vendorView" aria-label="供应商状态"><option value="active">使用中</option><option value="all">全部</option><option value="inactive">已停用</option></select><button class="btn primary" type="button" id="vendorAdd">新增供应商</button></div>'+
    '<p class="muted" id="vendorCount"></p><div id="vendorRows"></div><form id="vendorForm" autocomplete="off" hidden></form>'+
    '<p id="vendorMessage" role="status" hidden></p>';
  document.body.append(dialog);
  const list=$('vendorRows'),form=$('vendorForm'),query=$('vendorQuery'),view=$('vendorView'),message=$('vendorMessage');
  let busy=false,changed=false;
  function info(s='',error=false){
    message.textContent=s;message.hidden=!s;message.classList.toggle('error',error);
  }
  function finish(id){
    if(busy||changed&&!confirm('放弃未保存的供应商资料？'))return;
    window.removeEventListener('beforeunload',leave);
    dialog.close();dialog.remove();
    if(onChoose)onChoose(id);
  }
  function leave(e){if(busy||changed){e.preventDefault();e.returnValue='';}}
  window.addEventListener('beforeunload',leave);
  function render(){
    form.hidden=true;form.replaceChildren();changed=false;
    $('vendorTitle').textContent=brand+' · 供应商名单';
    list.hidden=$('vendorBar').hidden=$('vendorCount').hidden=false;
    const term=query.value.trim().toLowerCase();
    const vendors=suppliersHere().filter(v=>(view.value==='all'||!!v.active===(view.value==='active'))&&
      [v.name,v.contact,v.phone,v.email].some(x=>String(x||'').toLowerCase().includes(term)));
    $('vendorCount').textContent=vendors.length+' 家 · 仅限本品牌内部使用，报价单不显示供应商信息。';
    list.replaceChildren();
    if(!vendors.length)list.append(el('p',term?'没有匹配项，试试联系人或邮箱。':view.value==='inactive'?'没有已停用的供应商。':'暂无供应商。新增后可在每行成本中选用。','vendor-empty'));
    for(const v of vendors){
      const line=el('article'),meta=el('div'),actions=el('div',null,'row');
      meta.append(el('strong',v.name),el('small',[currencyLabels[v.currency],v.active?'':'已停用'].filter(Boolean).join(' · ')));
      const contact=[v.contact,v.email,v.phone].filter(Boolean).join(' · ');
      if(contact)meta.append(el('p',contact));
      if(v.note)meta.append(el('small',v.note));
      actions.append(btn('编辑',()=>edit(v),null,'btn'),btn(v.active?'停用':'启用',()=>{
        if(v.active&&!confirm('停用「'+v.name+'」？历史成本与汇率将保留。'))return;
        persist({...v,active:!v.active},false);
      },null,'link'));
      if(onChoose&&v.active)actions.append(btn('选用',()=>finish(v.id),null,'btn primary'));
      line.append(meta,actions);list.append(line);
    }
  }
  function edit(v){
    info();form.replaceChildren();
    $('vendorTitle').textContent=brand+' · '+(v?'编辑':'新增')+'供应商';
    list.hidden=$('vendorBar').hidden=$('vendorCount').hidden=true;
    form.hidden=false;
    const add=(k,l,type='text',required=false)=>field(k,l,v?.[k]??(k==='currency'?'CNY':''),type,required,form);
    const name=add('name','供应商名称','text',true);
    add('currency','默认采购币种',currencyLabels,true);
    add('contact','联系人');add('phone','电话','tel');add('email','邮箱','email');
    add('note','内部备注','textarea');
    const controls=el('div',null,'full vendor-actions');
    controls.append(btn('取消',()=>{if(!changed||confirm('放弃未保存的供应商资料？')){info();render();}}));
    const save=el('button','保存供应商','btn primary');save.type='submit';save.id='vendorSave';
    controls.append(save);form.append(controls);
    form.oninput=()=>{changed=true;};
    form.onsubmit=e=>{
      e.preventDefault();
      const fields=Object.fromEntries(Array.from(new FormData(form),([k,x])=>[k,x.trim()]));
      persist({...fields,id:v?.id,active:v?!!v.active:true},true);
    };
    name.focus();
  }
  async function persist(v,editing){
    if(busy)return;
    busy=true;dialog.inert=true;info();
    const {id,name,currency,contact,email,phone,note}=v;
    const record={id,name,currency,contact,email,phone,note,active:!!v.active};
    try{
      const saved=await api('crm/supplier',record);
      if(!saved.id||!Number.isSafeInteger(saved.revision))throw Error('保存状态未知，请刷新列表核对。');
      state.revision=saved.revision;
      const next={...record,...saved.supplier,site,id:saved.id};
      state.suppliers=[...suppliersHere().filter(v=>v.id!==next.id),next];
      query.value='';view.value=next.active?'active':'inactive';
      render();info(editing?'已保存「'+next.name+'」。':next.active?'已启用。':'已停用，历史关联保留。');
    }catch(e){info(e.message||'保存失败。',true);}
    finally{dialog.inert=false;busy=false;}
  }
  $('vendorClose').onclick=()=>finish();
  dialog.oncancel=e=>{e.preventDefault();finish();};
  $('vendorAdd').onclick=()=>edit();
  query.oninput=view.onchange=()=>{info();render();};
  render();dialog.showModal();
}
$('supplierList').onclick=()=>openSuppliers();

// The price book edits the same saved cost row as the quote editor.
function bookCurrency(book,getRow,calculate){
  const vendor=$('pbSupplier'),cost=$('pbCostCurrency'),fx=$('pbFx');
  options(cost,currencyLabels);
  let code;
  function choose(next,rate=''){
    code=cost.value=next;
    const sale=getRow().q.currency;
    fx.disabled=code===sale;
    fx.value=fx.disabled?'1':rate;
    $('pbExchange').querySelector('span').textContent='1 '+sale+' = ? '+code;
    $('pbFxHint').textContent='成本与额外费用均填 '+code+'，折算后用 '+sale+' 计算利润。';
    $('pbUnit').placeholder='按 '+code+' 填写';
  }
  function changed(){book.querySelector('form').oninput();}
  vendor.onchange=()=>{
    const v=suppliersHere().find(x=>String(x.id)===vendor.value);
    if(v&&!$('pbUnit').value&&priceUnits($('pbExtra').value||'0')===0n&&(fx.disabled||!fx.value))
      choose(v.currency);
    changed();
  };
  cost.onchange=()=>{
    if(cost.value===code)return;
    if(($('pbUnit').value||priceUnits($('pbExtra').value||'0')!==0n||(!fx.disabled&&fx.value))&&
       !confirm('更换成本币种会清空本行试算金额和汇率。确认更换？')){
      cost.value=code;changed();return;
    }
    $('pbUnit').value=$('pbExtra').value='';
    choose(cost.value);changed();
  };
  $('pbManage').onclick=()=>openSuppliers(id=>{
    fillSuppliers(vendor,id||vendor.value);
    if(id)vendor.onchange();else calculate();
  });
  return {
    load(saved){
      fillSuppliers(vendor,saved?.supplier_id);
      choose(saved?.cost_currency||getRow().q.currency,saved?.fx_rate);
    },
    values:()=>[vendor.value,code,fx.value.trim()],
    rate:()=>fx.value.trim(),
    data:()=>({supplier_id:Number(vendor.value)||null,cost_currency:code,fx_rate:fx.value.trim()})
  };
}
