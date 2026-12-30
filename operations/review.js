import {openForm} from './forms.js';

const kinds={po:'采购订单 PO',pi:'形式发票 PI',invoice:'发票',payment:'付款水单',mail:'往来邮件',other:'其他单据'};
const origins={body:'正文',file:'附件',ocr:'OCR',verified:'已核对资料',index:'邮件索引'};
const payment=r=>r.kind==='payment'||r.signal==='payment'||r.signal==='receipt';
const money=r=>[r.currency,r.amount].filter(Boolean).join(' ')||'金额待核对';
function el(tag,text,cls){
  const n=document.createElement(tag);
  if(text)n.textContent=text;
  if(cls)n.className=cls;
  return n;
}
function button(id,label,style='btn'){
  const b=el('button',label,style);
  b.id=id;b.type='button';return b;
}
export function openReview({deal,site,today,save,read}){
  if(deal.order||document.querySelector('#opReview,#opForm'))return;
  const dialog=el('dialog'),title=el('h2','核对成交依据 · '+(window.tdBrands?.[site]?.name||(site==='orbit'?'Orbit':'Meadow')));
  dialog.id='opReview';title.id='opReviewTitle';dialog.setAttribute('aria-labelledby',title.id);
  const close=button('opReviewClose','关闭'),refresh=button('opRescan','重新读取');
  const manual=button('opReviewManual','手动补录'),next=button('opReviewNext','核对并补录','btn primary');
  const header=el('div',null,'between'),bar=el('div',null,'between'),footer=el('div',null,'review-actions');
  const status=el('p'),items=el('div'),warnings=el('div',null,'review-warnings');
  status.id='opReviewStatus';status.setAttribute('role','status');items.id='opReviewItems';
  header.append(title,close);bar.append(status,refresh);footer.append(manual,next);
  dialog.append(header,el('p',['#'+deal.id,deal.title,deal.company,deal.name].filter(Boolean).join(' · '),'muted'),
    bar,warnings,items,footer);
  document.body.append(dialog);
  let timer;
  function edit(evidence){
    dialog.close();
    openForm({kind:'order',deal,site,today,save,evidence});
  }
  manual.onclick=()=>edit();
  close.onclick=()=>dialog.close();
  dialog.onclose=()=>{clearTimeout(timer);dialog.remove();};
  refresh.onclick=()=>load(true);
  function render(data){
    const {done,total,suggestions}=data;
    const scanning=done<total;
    status.textContent=(data.number?'订单号 '+data.number+' · ':'')+
      (scanning?'正在读取 '+done+' / '+total+' 封':total?'已检查 '+total+' 封关联邮件':'暂无已关联邮件');
    warnings.replaceChildren(...(data.warnings||[]).map(t=>el('p',t)));
    items.replaceChildren();
    const documents=suggestions.filter(r=>!payment(r)),payments=suggestions.filter(payment);
    const options=documents.filter(r=>!r.conflict);
    const amounts=new Set(options.filter(r=>r.amount).map(money));
    const conflict=amounts.size>1||suggestions.some(r=>r.conflict);
    if(conflict)warnings.append(el('p','识别结果存在冲突。请核对原件，选择本单依据或手动补录。'));
    let selected=null;
    function row(r,allow){
      const choice=allow&&r&&!r.conflict;
      const line=el(choice?'label':'div',null,'review-row'),info=el('div');
      const signal=r.signal==='receipt'?'邮件提及到账，待核实':payment(r)?'汇款凭据，待核实':kinds[r.kind];
      info.append(el('strong',signal||'邮件依据'),el('span',r.name||'无标题'));
      info.append(el('small',[origins[r.source],r.date?'单据日 '+r.date:'',r.folder==='sent'?'发件':'收件',r.mailDate?.slice(0,10)].filter(Boolean).join(' · ')));
      if(r.reason||r.conflict)info.append(el('small',(r.conflict?'存在冲突 · ':'')+(r.reason||'请核对原件'),r.conflict?'warn':''));
      if(choice){
        const input=el('input');input.type='radio';input.name='evidence';input.value=r.id;
        input.disabled=scanning;
        input.onchange=()=>{selected=r;next.disabled=false;};
        if(!scanning&&!conflict&&options.length===1&&r.amount&&r.currency){
          input.checked=true;selected=r;
        }
        line.append(input);
      }
      line.append(info,el('b',money(r)));items.append(line);
    }
    items.append(el('h3','成交金额依据'),el('p',documents.length?
      '只选一项带入。请核实税费、运费及实际成交日期。':'没有可直接带入的成交金额，仍可手动填写。','muted'));
    for(const r of documents)row(r,true);
    items.append(el('h3','收款情况 · 待核实'),el('p',payments.length?
      '水单和邮件可能对应同一笔汇款，不会累加。请对照银行入账后再登记。':'未找到明确的收款证据，请核对银行记录。','muted'));
    for(const r of payments)row(r,false);
    const evidence=()=>({revision:data.revision,number:data.number,payments:payments.filter(r=>!r.conflict)});
    manual.hidden=!scanning&&!options.length;
    manual.onclick=()=>edit(scanning?undefined:evidence());
    next.disabled=scanning||(!selected&&options.length>0);
    next.textContent=scanning?'读取中…':options.length?'核对并补录':'手动补录';
    next.onclick=()=>edit({...evidence(),selected});
    refresh.disabled=scanning;
    if(scanning)timer=setTimeout(()=>load(false),8000);
  }
  async function load(force){
    clearTimeout(timer);
    if(!dialog.open)return;
    next.disabled=refresh.disabled=true;
    manual.hidden=false;manual.onclick=()=>edit();
    if(force||!items.childElementCount){
      status.textContent='正在读取本单邮件与附件…';warnings.replaceChildren();items.replaceChildren();
    }
    try{
      const result=await read(force);
      if(!dialog.open)return;
      if(result?.site!==site||result.deal_id!==deal.id||!Number.isSafeInteger(result.revision))
        throw Error('当前品牌或订单已变化，请刷新后重新打开。');
      render(result);
    }catch(err){
      if(!dialog.open)return;
      status.textContent='未完成读取';items.replaceChildren();refresh.disabled=false;
      next.textContent='核对并补录';
      warnings.replaceChildren(el('p',err.message||'请稍后重试。'));
    }
  }
  dialog.showModal();load(false);
}
