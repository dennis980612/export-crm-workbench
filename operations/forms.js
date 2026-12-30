import {units,yuan,sum} from './math.mjs';
const moneyCodes={USD:'USD 美元',CNY:'CNY 人民币',EUR:'EUR 欧元'};
const channels={web:'网站',mail:'邮件',whatsapp:'WhatsApp',outbound:'主动开发',manual:'手工',other:'其他'};
const types={receipt:'收款',purchase:'采购成本',freight:'运费',other:'其他费用'};
const quoteStatus={draft:'草稿',sent:'已发送',accepted:'已接受',declined:'已拒绝'};
function el(tag,text,cls){
  const n=document.createElement(tag);
  if(text)n.textContent=text;
  if(cls)n.className=cls;
  return n;
}
const validAmount=s=>/^\d{1,9}(?:\.\d{1,2})?$/.test(s)&&units(s)>0n;
const validRate=s=>/^\d{1,5}(?:\.\d{1,6})?$/.test(s)&&units(s,6)>0n;
function money(n){
  return (n/100n).toLocaleString('zh-CN')+'.'+String(n%100n).padStart(2,'0');
}
function reviewReceipt(evidence,field,date,amount,currency,today,fail){
  const include=field('includeReceipt','同时登记一笔实际到账（可选）',false,'checkbox',true);
  const group=el('fieldset',null,'op-wide op-fields op-receipt');
  include.parentElement.after(group);
  const hint=el('small','仅登记已核实的银行入账。同一笔汇款的水单、邮件只需选一次。','op-wide');
  const source=field('receiptSource','收款参考','',{'':'手动填写实际到账'},true);
  const paid=field('receiptAmount','实际到账金额',''),when=field('receiptDate','实际到账日期','','date');
  const checked=field('receiptConfirmed','已核实银行入账，并确认此笔尚未登记',false,'checkbox',true);
  group.append(hint,...[source,paid,when,checked].map(input=>input.parentElement));
  when.max=today;paid.inputMode='decimal';paid.required=when.required=checked.required=true;
  function reset(){
    checked.checked=false;
    when.min=date.value||'1900-01-01';
    paid.placeholder=currency.value+' · 最多 2 位小数';
  }
  function options(){
    source.length=1;paid.value=when.value='';
    for(const r of evidence.payments){
      if(r.currency!==currency.value||!validAmount(r.amount))continue;
      source.add(new Option([r.currency+' '+r.amount,r.date,r.name].filter(Boolean).join(' · '),r.id));
    }
    source.parentElement.hidden=source.length===1;
    reset();
  }
  include.onchange=()=>{
    group.disabled=group.hidden=!include.checked;
    reset();
  };
  include.onchange();options();
  source.onchange=()=>{paid.value=evidence.payments.find(r=>r.id===source.value)?.amount||'';reset();};
  currency.addEventListener('change',options);
  paid.oninput=()=>{source.value='';reset();};
  when.oninput=date.oninput=reset;
  amount.addEventListener('input',reset);
  return ()=>{
    if(!include.checked)return null;
    if(!validAmount(paid.value.trim())||units(paid.value.trim())>units(amount.value.trim()))
      return fail(paid,'到账金额须大于零且不超过本单成交金额。');
    if(!when.value||when.value<date.value||when.value>today)return fail(when,'请核对到账日期。');
    if(!checked.checked)return fail(checked,'请先核实银行实际入账。');
    return {confirmed:true,amount:paid.value.trim(),date:when.value};
  };
}
export function openForm({kind,deal,entry,site,today,save,evidence}){
  if(document.getElementById('opForm'))return;
  const order=deal.order,isOrder=kind==='order',receipt=kind==='receipt';
  const action=kind==='trash'||kind==='restore',record=isOrder?order:entry;
  const title=action?(kind==='trash'?'删除':'恢复')+types[entry.kind]:
    isOrder?(order?'编辑订单':'补录订单'):(entry?'编辑':'登记')+types[kind];
  const dialog=el('dialog'),form=el('form'),head=el('h2',title+' · '+(window.tdBrands?.[site]?.name||(site==='orbit'?'Orbit':'Meadow')));
  dialog.id='opForm';head.id='opHeading';dialog.setAttribute('aria-labelledby',head.id);
  form.autocomplete='off';
  const grid=el('div',null,'op-fields'),error=el('p',null,'error'),buttons=el('div',null,'op-actions');
  error.id='opError';error.setAttribute('role','alert');
  const cancel=el('button','取消','btn'),submit=el('button',action?(kind==='trash'?'移入回收站':'确认恢复'):
    isOrder?'保存订单':receipt?'保存收款':'保存费用','btn primary');
  cancel.id='opCancel';cancel.type='button';cancel.onclick=()=>dialog.close();
  submit.id='opSave';submit.type='submit';
  buttons.append(error,cancel,submit);
  const client=[deal.company,deal.name].filter(Boolean).join(' · ');
  form.append(head,el('p','#'+deal.id+' · '+deal.title+(client?' · '+client:''),'op-source'),grid,buttons);
  dialog.append(form);
  function field(name,caption,value,type='text',wide=false){
    const label=el('label',caption,wide?'op-wide':'');
    const input=el(typeof type==='object'?'select':type==='textarea'?'textarea':'input');
    if(typeof type==='object')for(const [code,text] of Object.entries(type))input.add(new Option(text,code));
    if(input.tagName==='INPUT')input.type=type;
    input.name=name;
    if(type==='checkbox'){
      label.classList.add('op-check');input.checked=!!value;label.prepend(input);
    }else{input.value=value??'';label.append(input);}
    grid.append(label);
    return input;
  }
  function note(text){
    const hint=el('small',text,'op-wide');grid.append(hint);return hint;
  }
  function fail(input,message){input.focus();error.textContent=message;}
  let payload;
  if(action){
    const trash=kind==='trash';
    grid.append(el('strong',entry.date+' · '+types[entry.kind]+' · '+entry.currency+' '+entry.amount,'op-wide'));
    if(entry.note)note(entry.note);
    note(entry.kind==='receipt'?'确认后将重新计算这笔订单的已收款和应收余额。':
      '变更费用后，请重新核齐成本再统计毛利。');
    if(trash){note('可在此订单下方的「流水回收站」恢复。');submit.classList.add('op-remove');}
    payload=()=>({action:kind,deal_id:deal.id,id:entry.id});
  }else{
    const receipts=deal.entries.filter(r=>r.kind==='receipt');
    const fixed=receipt||isOrder&&receipts.length>0;
    const paid=sum(receipts.filter(r=>!r.removed&&r.id!==entry?.id),r=>units(r.amount));
    const balance=receipt?units(order.amount)-paid:0n;
    if(receipt)note('本次可收 '+order.currency+' '+money(balance)+'，按订单币种和汇率登记。');
    let number,channel,quote,quoteInfo,complete,confirmed,readReceipt;
    const suggestion=evidence?.selected;
    if(isOrder){
      if(evidence){
        const ref=suggestion?[suggestion.name,suggestion.date?'单据日 '+suggestion.date:''].filter(Boolean).join(' · '):'手动填写';
        grid.append(el('div','成交依据 · '+ref+'。请核实实际成交日期及未税金额。','op-wide op-preview'));
      }
      number=field('number','订单号（选填）',order?.number||evidence?.number);number.maxLength=80;
      channel=field('channel','获客渠道',order?.channel||(channels[deal.source]?deal.source:'other'),channels);
      if(deal.quotes.length&&!evidence){
        quote=field('quote','参考报价（选填）','',{'':'手动填写实际成交金额'},true);
        for(const q of deal.quotes){
          const option=new Option(q.number+' · V'+q.revision,q.id);
          option.disabled=!moneyCodes[q.currency]||fixed&&q.currency!==order.currency;
          quote.add(option);
        }
        quoteInfo=el('output',null,'op-wide op-preview op-quote-reference');
        quoteInfo.hidden=true;
        grid.append(quoteInfo);
      }
    }
    const date=field('date',(isOrder?'成交':receipt?'收款':'支出')+'日期',evidence?suggestion?.date:record?.date||(isOrder?deal.stage_since:today),'date');
    date.required=true;date.min=receipt?order.date:'1900-01-01';date.max=today;
    const currency=field('currency','币种',record?.currency||(isOrder?'USD':receipt?order.currency:'CNY'),moneyCodes);
    if(evidence){
      currency.prepend(new Option('请核对币种',''));
      currency.value=moneyCodes[suggestion?.currency]?suggestion.currency:'';
      currency.required=true;
    }
    currency.disabled=fixed;
    const amount=field('amount',isOrder?'未税成交金额':receipt?'本次收款金额':'支出金额',suggestion?.amount||record?.amount);
    const rate=field('rate','汇率',record?.rate||(receipt?order.rate:''));
    for(const input of [amount,rate]){input.inputMode='decimal';input.required=true;}
    amount.placeholder='最多 2 位小数';rate.placeholder='最多 6 位小数';
    const hint=note('');
    const preview=el('output',null,'op-wide op-preview');grid.append(preview);
    function update(){
      const code=currency.value;
      const a=amount.value.trim(),r=rate.value.trim();
      preview.hidden=!validAmount(a)||!validRate(r)||code==='CNY';
      if(!preview.hidden)preview.textContent='折合人民币 '+money(yuan({amount:a,rate:r}))+' 元';
      if(confirmed)confirmed.checked=false;
    }
    function changeCurrency(){
      const code=currency.value;
      rate.readOnly=fixed||code==='CNY';
      rate.value=code==='CNY'?'1':code===record?.currency?record.rate:code===order?.currency?order.rate:'';
      if(isOrder&&fixed){
        hint.textContent=receipts.every(r=>r.removed)?
          '所有收款已移入「流水回收站」。为保留恢复能力，订单币种和汇率仍锁定。需更正收款金额时，请先恢复对应流水再编辑。':
          '已有收款记录，订单币种和汇率已锁定。';
      }else hint.textContent=!code?'请选择本单实际成交币种。':code==='CNY'?'人民币按 1 计算。':'汇率填写 1 '+code+' 可兑换的人民币元数。';
      update();
    }
    function clearQuote(){
      if(quote){quote.value='';quoteInfo.hidden=true;}
    }
    amount.oninput=()=>{clearQuote();update();};
    rate.oninput=update;
    currency.onchange=()=>{clearQuote();changeCurrency();};
    if(quote)quote.onchange=()=>{
      const q=deal.quotes.find(r=>String(r.id)===quote.value);
      quoteInfo.hidden=!q;
      quoteInfo.textContent=q?q.number+' · V'+q.revision+' · '+quoteStatus[q.status]+' · 未税 '+q.currency+' '+q.net:'';
      amount.value=q?.net||record?.amount||'';
      currency.value=q?.currency||record?.currency||'USD';
      changeCurrency();
    };
    changeCurrency();
    const memo=field('note','备注（选填）',record?.note,'textarea',true);
    memo.maxLength=500;memo.rows=2;
    if(evidence){
      note('成本可稍后在订单详情填写。未登记收款不代表客户尚未付款。');
      readReceipt=reviewReceipt(evidence,field,date,amount,currency,today,fail);
    }else if(!receipt){
      const hasCosts=deal.entries.some(r=>r.kind!=='receipt'&&!r.removed);
      complete=field('complete','采购、运费及其他费用已录齐，计入毛利',hasCosts&&order?.complete,'checkbox',true);
      complete.disabled=isOrder&&!hasCosts;
      note(complete.disabled?'请先保存订单并登记费用，再核齐成本。':'删除费用后需重新核齐。未核齐的订单不计入已核算毛利。');
    }
    if(isOrder){
      confirmed=field('confirmed','我已核对成交日期、实际未税金额、币种和汇率',false,'checkbox',true);
      confirmed.required=true;
      date.addEventListener('input',()=>{confirmed.checked=false;});
    }
    payload=()=>{
      if(!validAmount(amount.value.trim()))return fail(amount,'金额须大于 0，最多 9 位整数和 2 位小数。');
      if(!validRate(rate.value.trim()))return fail(rate,'汇率须大于 0，最多 5 位整数和 6 位小数。');
      const a=units(amount.value.trim());
      if(receipt&&a>balance)return fail(amount,'本次收款超过订单剩余应收款，请核对金额。');
      if(isOrder&&a<paid)return fail(amount,'订单金额不能低于已收款 '+money(paid)+'。');
      if(isOrder&&receipts.some(r=>!r.removed&&r.date<date.value))return fail(date,'成交日期不能晚于已登记的收款日期。');
      const deposit=readReceipt?.();
      if(evidence&&deposit===undefined)return;
      return {deal_id:deal.id,date:date.value,amount:amount.value.trim(),currency:currency.value,rate:rate.value.trim(),note:memo.value.trim(),
        ...(isOrder?{action:'order',number:number.value.trim(),channel:channel.value}:{action:'entry',kind,id:entry?.id??null}),
        ...evidence&&{evidenceRevision:evidence.revision,receipt:deposit,complete:false},
        ...complete&&{complete:complete.checked}};
    };
  }
  dialog.oncancel=e=>{if(form.inert)e.preventDefault();};
  dialog.onclose=()=>dialog.remove();
  form.onsubmit=async e=>{
    e.preventDefault();
    if(form.inert)return;
    error.textContent='';
    const data=payload();
    if(!data)return;
    const label=submit.textContent;
    form.inert=true;submit.textContent='保存中…';
    try{await save(data);dialog.close();}
    catch(err){error.textContent=err.message;}
    finally{form.inert=false;submit.textContent=label;}
  };
  document.body.append(dialog);
  dialog.showModal();
}
