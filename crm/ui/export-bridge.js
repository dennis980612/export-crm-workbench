// Load the same mail editor as the inbox only when requested. The PDF remains in memory.
let quoteMailAssets;
function loadQuoteComposer(){
  if(!quoteMailAssets){
    const style=el('link'),script=el('script');
    style.rel='stylesheet';style.href='/cloud-mail-assets/compose.css';
    script.src='/cloud-mail-assets/compose.js';
    const assets=window.tdComposer?[style]:[style,script];
    quoteMailAssets=Promise.all(assets.map(node=>new Promise((resolve,reject)=>{
      node.onload=resolve;
      node.onerror=()=>reject(Error('无法加载写信窗口，请检查网络或重新登录。'));
      document.head.append(node);
    }))).catch(err=>{quoteMailAssets=null;style.remove();script.remove();throw err;});
  }
  return quoteMailAssets;
}

async function quoteMail(pdf,data,verify,current){
  if($('qeMail')||$('tdCompose')?.open)return;
  const box=el('dialog'),sender=el('select'),back=el('button','返回','btn'),write=el('button','打开写信窗口','btn primary');
  box.id='qeMail';box.setAttribute('aria-labelledby','qeMailTitle');
  const title=el('h2','核对报价邮件');title.id='qeMailTitle';
  const label=el('label','发件邮箱'),tools=el('div',null,'tools'),note=el('p','正在读取当前品牌邮箱…');
  note.setAttribute('role','status');
  label.append(sender);sender.id='qeSender';
  sender.add(new Option('请选择发件邮箱',''));
  sender.disabled=write.disabled=true;
  back.onclick=()=>box.close();
  const type=pdf.kind==='pi'?'Proforma Invoice':'Quotation';
  const labels={DRAFT:'草稿',SUPERSEDED:'历史版本',EXPIRED:'已过期',DECLINED:'已拒绝'};
  const caution=Object.keys(labels).filter(key=>data.flags.includes(key)||key==='EXPIRED'&&pdf.until&&pdf.until<dateAfter());
  const confirm=el('input');confirm.type='checkbox';
  const warning=el('label');warning.className='qe-check';
  warning.append(confirm,'我已核实单据状态（'+caution.map(k=>labels[k]).join('、')+'），仍要带入');
  tools.append(back,write);
  box.append(title,el('p',data.brand+' · '+type+' '+pdf.number+(data.revision?' · V'+data.revision:'')+' · '+data.currency+' '+data.total),
    el('p','收件人　'+pdf.buyer+' · '+pdf.to),el('p','附件　'+pdf.filename+(pdf.bank?'（含收款信息）':'')),label);
  if(caution.length)box.append(warning);
  box.append(note,tools);document.body.append(box);
  box.onclose=()=>box.remove();box.showModal();
  const available=async()=>{
    const {accounts}=await api('cloud-mail?site='+data.site);
    return accounts.filter(a=>a.site===data.site&&a.enabled&&a.account&&a.id);
  };
  try{
    const accounts=await available();
    if(!box.open||!current())return;
    if(!accounts.length){
      const link=el('a','管理云端邮箱 ↗');
      link.href='/cloud-mail?site='+data.site;link.target='_blank';link.rel='noopener';
      note.replaceChildren('当前品牌还没有可用邮箱。',link);return;
    }
    const roles={customer:'询盘',editor:'外链',prospect:'开发',mixed:'混合'};
    for(const a of accounts)sender.add(new Option(a.account+' · '+roles[a.purpose],a.id));
    sender.disabled=false;sender.focus();
    note.textContent='仅带入本次 PDF、收件人和主题，邮件仍需预览并确认发送。';
    sender.onchange=confirm.onchange=()=>{
      write.disabled=!sender.value||caution.length>0&&!confirm.checked;
      note.textContent=sender.value?'发件人　'+sender.selectedOptions[0].text+'。预览并确认后才会发送。':'请先选择发件邮箱。';
    };
    write.onclick=async()=>{
      if(write.disabled||!current())return;
      const choice=accounts.find(a=>a.id===sender.value);
      sender.disabled=confirm.disabled=write.disabled=true;
      note.textContent='正在核对报价、客户和邮箱…';
      try{
        const [fresh]=await Promise.all([available(),verify(),loadQuoteComposer()]);
        if(!box.open||!current())return;
        if(!fresh.some(a=>a.id===choice.id&&a.account===choice.account&&a.purpose===choice.purpose))
          throw Error('发件邮箱已变化，请返回重新选择。');
        const ctx={site:data.site,box:choice.id,account:choice.account,enabled:true};
        const subject=[caution.length&&'['+caution.join(' / ')+']',data.brand,type,pdf.number,data.revision&&'V'+data.revision].filter(Boolean).join(' ');
        const file=new File([pdf.blob],pdf.filename,{type:'application/pdf'});
        if(!window.tdComposer||window.tdComposer.mount(el('div'),ctx)===false||
           window.tdComposer.open('quote',{site:data.site,box:choice.id,to:[pdf.to],subject,body:'',files:[file]})===false)
          throw Error('无法打开写信窗口，请返回后重试。');
        box.close();
      }catch(error){note.textContent=error.message;}
    };
  }catch(error){note.textContent=error.message;}
}

// Read only customer-facing fields. Never serialize the whole editor or its cost/image panels.
function quoteExportDraft(dealId){
  const read=(root,key)=>root.querySelector('[name="'+key+'"]').value.trim();
  const value=key=>read($('fields'),key);
  const valid_until=value('valid_until');
  return {
    site,deal_id:dealId,status:'draft',
    currency:value('currency'),issued_on:value('issued_on'),valid_until,terms:value('terms'),
    expired:!!valid_until&&valid_until<dateAfter(),is_latest:true,
    items:Array.from($('items').querySelectorAll('.item'),row=>({
      name:read(row,'name'),qty:read(row,'qty'),unit_price:read(row,'unit_price'),
      discount:read(row,'discount'),tax:read(row,'tax')
    }))
  };
}

async function verifyQuoteExport(row,button,draft){
  if(button.disabled)return;
  button.disabled=true;
  const current=()=>button.isConnected&&(!draft||($('editor').open&&$('editor').dataset.kind==='quote'&&!$('save').disabled));
  const changed=()=>Error('报价、询盘或客户资料已变化，请刷新后重新核对。');
  const dealId=draft?row.id:row.deal_id;
  const quoteId=draft?Number(button.dataset.quoteId||0):row.id;
  function selected(source){
    if(row.site!==site||source?.site!==site||!current())throw changed();
    const deal=source.deals.find(x=>x.id===dealId);
    const contact=source.customers.find(x=>x.id===deal?.customer_id)||source.recordTrash?.customer?.find(x=>x.id===deal?.customer_id);
    if(deal?.site!==site||contact?.site!==site||(draft&&deal.customer_id!==row.customer_id))throw changed();
    const {id,name,company,email,phone,country}=contact;
    const c={site,id,name,company,email,phone,country};
    let base=null;
    if(quoteId||!draft){
      const record=source.quotes.find(x=>x.id===quoteId);
      if(record?.site!==site||record.deal_id!==dealId||(draft&&!record.is_latest))throw changed();
      const {number,revision,status,expired,is_latest,currency,valid_until,terms,net,tax_amount,total}=record;
      const issued_on=record.issued_on||record.created?.slice(0,10);
      const items=record.items.map(({name,qty,unit_price,discount,tax,total})=>({name,qty,unit_price,discount,tax,total}));
      base={site,id:quoteId,deal_id:dealId,number,revision,status,expired,is_latest,currency,issued_on,valid_until,
        terms,net,tax_amount,total,items};
    }
    return {q:draft?quoteExportDraft(dealId):base,c,base:draft?base:null};
  }
  try{
    const initial=selected(state);
    const expected=JSON.stringify(initial);
    const data=exportQuoteData(initial.q,initial.c,site,{draft});
    async function verify(){
      const fresh=await api('crm?site='+site);
      if(JSON.stringify(selected(fresh))!==expected)throw changed();
    }
    await verify();
    await openQuoteExport(data,verify);
  }catch(err){
    if(current()){
      if(draft)report('problem',err);
      else notice(err.message,true);
    }
  }finally{button.disabled=false;}
}
