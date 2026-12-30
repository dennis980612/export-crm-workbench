// Keep this single export in memory. Only the selected document fields reach the renderer.
async function openQuoteExport(data,verify){
  if($('quoteExport'))return;
  if(!data||data.site!==site||!['orbit','meadow'].includes(site))throw Error('请核对报价所属品牌。');
  if(!data.items?.length||data.items.length>80)throw Error('每份 PDF 可导出 1 至 80 行产品。请先核对明细或拆分报价。');
  const modal=el('dialog');
  modal.id='quoteExport';modal.setAttribute('aria-labelledby','qeTitle');
  modal.innerHTML='<header><div><h2 id="qeTitle">导出报价</h2><small id="qeRef"></small></div><button type="button" id="closeExport" class="btn">关闭</button></header>'+
    '<div class="qe-body"><form autocomplete="off" id="exportFields"></form>'+
    '<section class="qe-preview" aria-label="PDF 预览"><div class="qe-tools"><strong id="qeMeter">A4 预览</strong>'+
    '<button type="button" id="editExport" class="link">返回编辑</button><button type="button" id="qeZoom" class="link" disabled>放大</button></div>'+
    '<div id="qeCanvas"><p id="qeEmpty" role="status"></p><div id="exportPages"></div></div></section></div>'+
    '<div id="exportError" role="alert" hidden></div><div class="qe-end"><small id="qeStatus" role="status"></small>'+
    '<div><button type="button" class="btn" id="previewPDF">更新预览</button><button type="button" class="btn" id="emailPDF" disabled>带入邮件</button><button type="button" class="btn primary" id="downloadPDF" disabled>下载 PDF</button></div></div>';
  document.body.append(modal);
  const form=$('exportFields'),pages=$('exportPages'),empty=$('qeEmpty'),message=$('exportError');
  const preview=$('previewPDF'),download=$('downloadPDF'),zoom=$('qeZoom'),meter=$('qeMeter'),status=$('qeStatus');
  const email=$('emailPDF');
  const brandInfo=window.tdBrands?.[site];
  if(brandInfo)data={...data,brand:brandInfo.name};
  const defaults={
    kind:'quotation',buyerName:data.buyerName||data.buyerContact||'',
    sellerName:brandInfo?.seller||data.brand,
    sellerWeb:brandInfo?.host||'',
    tagline:brandInfo?.tagline||''
  };
  const versionLabel=data.revision?'V'+data.revision:'';
  $('qeRef').textContent=[data.brand,data.number,versionLabel,data.flags].filter(Boolean).join(' · ');
  const fields={};
  function group(title,cls='',expanded=false){
    const box=el('details',null,cls),grid=el('div',null,'qe-grid');
    box.open=expanded;box.append(el('summary',title),grid);form.append(box);return grid;
  }
  function entry(box,key,title,value,type='text',required=false,limit=150){
    const control=field(key,title,value??'',type,required,box);
    control.autocomplete='off';
    if(!['date','select-one'].includes(control.type))control.maxLength=limit;
    if(type==='textarea')control.rows=3;
    return control;
  }
  function add(box,key,title,type='text',required=false,max){
    return fields[key]=entry(box,key,title,defaults[key]??data[key],type,required,max);
  }
  const info=el('div',null,'qe-grid qe-doc');
  form.append(info);
  const kind=add(info,'kind','单据类型',{quotation:'报价单 · Quotation',pi:'形式发票 · PI'},true);
  kind.id='exportKindPDF';
  const number=add(info,'number','报价单号','text',true,80);
  const numbers={quotation:data.number,pi:data.number?'PI-'+data.number:''};
  if(!data.number)number.placeholder='填写本次导出的单号';
  let previousKind='quotation';
  kind.onchange=()=>{
    numbers[previousKind]=number.value;
    previousKind=kind.value;
    number.value=numbers[previousKind];
    number.parentNode.firstChild.data=kind.value==='pi'?'PI 单号 *':'报价单号 *';
    showInvoiceFields();
  };
  add(info,'issued_on','开具日期','date',true);
  add(info,'valid_until','有效期至','date');
  add(info,'po','客户采购单号（选填）').parentNode.classList.add('full');
  info.append(el('small','编辑仅影响本次导出。商品、数量、售价和税费沿用报价。','full'));
  const buyer=group('买方与收货信息','',true);
  buyer.append(el('small','可直接修改买方信息，仅用于本次导出，不会改动客户档案。','full'));
  add(buyer,'buyerName','买方名称','text',true,255).parentNode.classList.add('full');
  add(buyer,'buyerContact','联系人','text',false,255);
  add(buyer,'buyerPhone','电话');
  add(buyer,'buyerEmail','邮箱','email',false,255).parentNode.classList.add('full');
  add(buyer,'buyerAddress','账单地址、收货地址及税号','textarea',false,600);
  const vendor=group('卖方与抬头');
  add(vendor,'sellerName','公司全称','text',true,255).parentNode.classList.add('full');
  add(vendor,'tagline','抬头副标题').parentNode.classList.add('full');
  add(vendor,'sellerWeb','网站');
  add(vendor,'sellerEmail','邮箱','email',false,255);
  add(vendor,'sellerContact','联系人及电话').parentNode.classList.add('full');
  add(vendor,'sellerAddress','公司地址','textarea',false,450);
  const products=group('产品说明与单位 · '+data.items.length+' 行','export-items');
  const entries=data.items.map((item,i)=>{
    const row=el('div',null,'qe-grid qe-item full');
    row.append(el('strong',(i+1)+'. '+item.name,'full'));
    const unit=entry(row,'unit','数量单位',item.unit||'pcs','text',true,18);
    row.append(el('small',item.qty+' × '+data.currency+' '+item.unit_price));
    const description=entry(row,'description','规格说明',item.description,'textarea',false,600);
    products.append(row);
    return {unit,description};
  });
  const terms=group('交付与商务条款');
  add(terms,'delivery','交期');
  add(terms,'incoterm','价格条款');
  add(terms,'payment','付款条件').parentNode.classList.add('full');
  add(terms,'details','附加说明').parentNode.classList.add('full');
  add(terms,'terms','报价条款（客户可见）','textarea',false,5000);
  add(group('客户可见备注'),'notes','备注（选填）','textarea',false,800);
  function check(box,id,title){
    const caption=el('label',null,'qe-check full'),control=el('input');
    control.type='checkbox';control.id=id;
    caption.append(control,el('span',title));box.append(caption);
    return control;
  }
  const bank=el('div',null,'qe-bank'),bankFields=el('fieldset',null,'qe-grid'),bankControls={};
  form.append(bank);
  const include=check(bank,'exportBank','在本次 PDF 中列出收款信息');
  bank.append(bankFields);
  const bankEntry=(key,title,multiline=false,required=false)=>{
    const control=entry(bankFields,key,title,'',multiline?'textarea':'text',required,multiline?500:200);
    bankControls[key]=control;
    if(required)control.parentNode.classList.add('full');
  };
  bankEntry('beneficiary','收款人全称',false,true);
  bankEntry('account','收款账号',false,true);
  bankEntry('name','开户行',false,true);
  bankEntry('swift','SWIFT / BIC');
  bankEntry('country','国家或地区');
  bankEntry('method','支付方式');
  bankEntry('address','银行地址',true);
  bankEntry('instructions','付款说明',true);
  const checked=check(bankFields,'confirmBank','我已核实收款人、账号、银行和币种，确认写入本次 PDF');
  checked.required=true;
  bankFields.disabled=bankFields.hidden=true;
  include.onchange=()=>{
    bankFields.disabled=bankFields.hidden=!include.checked;
    checked.checked=false;
    if(include.checked)bankControls.beneficiary.focus();
  };
  bank.append(el('small','收款信息仅供本次导出。请独立核对，签字与盖章位置留空。'));
  function showInvoiceFields(){
    const invoice=kind.value==='pi';
    terms.parentElement.hidden=bank.hidden=!invoice;
    include.checked=checked.checked=false;
    bankFields.disabled=bankFields.hidden=true;
  }
  showInvoiceFields();
  const read=map=>Object.fromEntries(Object.entries(map).map(([key,input])=>[key,input.value.trim()]));
  function documentData(){
    const values=read(fields);
    const items=data.items.map(({name,qty,unit_price,discount,tax,total},i)=>
      ({name,qty,unit_price,discount,tax,total,...read(entries[i])}));
    const {site,brand,revision,flags,currency,net,tax_amount,total,words}=data;
    return {site,brand:brandInfo?.name||brand,revision,flags,currency,net,tax_amount,total,words,items,...values,bank:values.kind==='pi'&&include.checked?read(bankControls):null};
  }
  function alertUser(text){
    message.textContent=text;message.hidden=!text;
  }
  function edit(){
    modal.classList.remove('qe-show');
    preview.textContent='更新预览';
  }
  let snapshot=null,version=0,building=false,dirty=false;
  function invalidate(e){
    if(e)dirty=true;
    if(e&&e.target!==checked)checked.checked=false;
    version++;snapshot=null;email.disabled=download.disabled=zoom.disabled=true;
    pages.replaceChildren();meter.textContent='A4 预览';
    empty.hidden=false;empty.textContent='内容已修改，更新预览后可下载。';
    alertUser('');status.textContent='修改仅在本次导出中生效。';
  }
  function valid(){
    if(include.checked&&!checked.checked){
      edit();alertUser('请先核实收款信息并勾选确认，或取消列出收款信息。');include.focus();return false;
    }
    const expiry=fields.valid_until;
    expiry.setCustomValidity(expiry.value&&expiry.value<fields.issued_on.value?'有效期不能早于开具日期。':'');
    for(const control of [...Object.values(fields),...entries.map(e=>e.unit),...Object.values(bankControls)]){
      if(control.disabled||!control.willValidate)continue;
      if(control.type!=='date')control.setCustomValidity(control.required&&!control.value.trim()?'请填写此项。':'');
      if(!control.validity.valid){
        edit();
        const section=control.closest('details');if(section)section.open=true;
        control.reportValidity();return false;
      }
    }
    return true;
  }
  async function generate(show){
    if(building||!valid())return;
    const stamp=version,doc=documentData();
    building=preview.disabled=true;
    status.textContent='正在排版…';empty.textContent='正在生成预览…';alertUser('');
    try{
      const result=await renderQuotePDF(doc);
      if(!modal.open||stamp!==version)return;
      if(!result?.blob?.size||!result.pages?.length)throw Error('没有可用的 PDF，请检查单据内容。');
      pages.replaceChildren(...result.pages);
      empty.hidden=true;
      const filename=[doc.brand,doc.kind==='pi'?'PI':'Quotation',doc.number,versionLabel||'DRAFT'].join('_')
        .replace(/[\\/:*?"<>|\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]+/g,'-').slice(0,145)+'.pdf';
      snapshot={blob:result.blob,filename,kind:doc.kind,number:doc.number,buyer:doc.buyerName,
        to:doc.buyerEmail,until:doc.valid_until,bank:!!doc.bank};
      email.disabled=download.disabled=zoom.disabled=false;
      meter.textContent='A4 预览 · '+result.pages.length+' 页';
      status.textContent='合计 '+doc.currency+' '+doc.total+' · 带入后仍需预览确认才会发送。';
      if(show)modal.classList.add('qe-show');
    }catch(e){
      if(!modal.open||stamp!==version)return;
      invalidate();empty.textContent='预览失败';status.textContent='';
      alertUser(e.message||'PDF 生成失败，请稍后重试。');
    }finally{
      building=preview.disabled=false;
    }
  }
  function close(){
    if(!dirty||confirm('导出信息已修改，还没有下载。确定放弃修改并关闭？'))modal.close();
  }
  function warn(e){
    if(dirty&&modal.open){e.preventDefault();e.returnValue=true;}
  }
  modal.oncancel=e=>{e.preventDefault();close();};
  window.addEventListener('beforeunload',warn);
  $('closeExport').onclick=close;
  $('editExport').onclick=edit;
  zoom.onclick=()=>{zoom.textContent=pages.classList.toggle('qe-wide')?'适应宽度':'放大';};
  form.onsubmit=e=>e.preventDefault();
  form.oninput=invalidate;
  preview.onclick=()=>generate(true);
  email.onclick=()=>{
    if(!snapshot||email.disabled)return;
    if(!snapshot.to){
      edit();buyer.parentElement.open=true;
      alertUser('请先填写买方邮箱，再更新预览。');fields.buyerEmail.focus();return;
    }
    if(snapshot.blob.size>8388608)return alertUser('PDF 超过邮件附件 8 MiB 上限，请拆分报价。');
    const ready=snapshot;
    quoteMail(ready,data,verify,()=>modal.open&&snapshot===ready);
  };
  download.onclick=async()=>{
    if(!snapshot||download.disabled)return;
    const ready=snapshot;
    email.disabled=download.disabled=preview.disabled=true;
    form.inert=true;alertUser('');
    try{
      if(await verify()===false)throw Error('报价已变化，请关闭后重新打开。');
      if(!modal.open||snapshot!==ready)return;
      const link=el('a');
      link.href=URL.createObjectURL(ready.blob);link.download=ready.filename;
      document.body.append(link);link.click();link.remove();
      dirty=false;
      setTimeout(()=>URL.revokeObjectURL(link.href),30000);
      status.textContent='已请求下载。报价状态未改变。';
    }catch(e){
      if(modal.open)alertUser(e.message||'无法核对报价，请稍后重试。');
    }finally{form.inert=false;preview.disabled=false;email.disabled=download.disabled=!snapshot;}
  };
  modal.onclose=()=>{
    window.removeEventListener('beforeunload',warn);
    version++;snapshot=null;pages.replaceChildren();form.reset();modal.remove();
  };
  modal.showModal();invalidate();
  if(data.number)await generate(false);
  else{
    empty.textContent='填写单号后，点击「更新预览」。';
    status.textContent='草稿未保存，PDF 将标注 DRAFT。';
    number.focus();
  }
}
