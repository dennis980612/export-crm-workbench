import {orderRefs} from '../crm/order-links.mjs';

// Evidence for human review only. Never emit a whole text line (bank data).
const history=/^(?:>|-{2,}\s*(?:original message|forwarded message|原始?邮件|转发邮件)|_{5,}|(?:from|sent|von|gesendet|发件人|寄件人|发送时间)\s*:|begin forwarded message|(?:on |am ).*(?:wrote|schrieb).*:)|(?:写道|wrote)\s*:/im;
const draft=/\b(?:draft|template|cancelled|canceled|revoked|void|example)\b|草稿|模板|已取消|作废|示例/i;
const quote=/\b(?:quotation|quote|rfq|request for (?:a )?quote|price list|angebot)\b|报价单|询价单/i;
const proof=/\b(?:swift copy|mt103|bank receipt|remittance (?:advice|receipt)|payment (?:slip|receipt|advice|proof|confirmation)|(?:bank|wire) transfer (?:confirmation|receipt)|proof of payment)\b|水单|银行回单|(?:转账|付款|汇款)凭证/i;
const receipt=/\b(?:we(?:'ve| have)?(?: already| just| successfully)? (?:received|confirm(?:ed)? receipt of) (?:the |your )?(?:full |advance |partial |final |balance )?(?:payment|funds|deposit|remittance|wire transfer|USD|EUR|CNY)|(?:payment|deposit|funds) (?:has been |have been |was |were |is )?(?:received|credited|cleared))\b|(?:已(?:经)?收到|确认收到)(?:贵司|您|你方|贵方)?的?(?:全额|全部|首笔|预付)?(?:货款|款项|付款|订金|定金|尾款|全款)|(?:货款|定金|尾款|全款|款项)已(?:经)?到账|已收款/i;
const paid=/\b(?:we(?:'ve| have)? (?:paid|remitted|transferred|sent (?:the |our )?payment|made (?:the |our )?payment)|payment (?:has been |was )?(?:made|sent|transferred))\b|已(?:经)?(?:支付|付清|付款|汇款)/i;
const uncertain=/\b(?:if|when|once|after|before|unpaid|awaiting|expect|will|would|could|upon|pending|no(?!\.|:| *\d)|not|never|reversed|refund\w*|failed|declined|whether|unless|supplier|vendor|terms|instructions|please confirm)\b|n['’]t\b|[?？]|未|尚待|如已|一旦|退款|条件|失败|收到.{0,6}后/i;
const notFunds=/\b(?:payment|transfer|deposit|remittance) (?:confirmation|details|information|advice|proof|notification|notice|schedule|plan|slip|copy|email|receipt|record|request|document)\b|凭证|通知|回单|水单|证明/i;
const total=/\b(?:(?:grand|order|invoice|po|net)\s+total|total(?:\s+(?:amount(?:\s+(?:payable|due))?|payable|value|price|invoiced))?|amount (?:payable|due)|order (?:value|amount)|gesamtbetrag|gesamtsumme|nettobetrag|gesamtpreis|totalbetrag)\b|应付总(?:金额|额)|订单总(?:金额|额|价)|总金额|合计金额|价税合计|总计|合计/i;
const paidAmount=/\b(?:(?:payment|transaction|transfer|remittance|settlement|instructed|credit)\s+amount|amount(?:\s+(?:paid|transferred|remitted|credited))?)\b|汇款金额|转账金额|交易金额|收款金额|付款金额/i;
const tender=/(?:USD|EUR|CNY|RMB|US\$|€|美元|欧元|人民币)\s*\d|\d[\d.,'’ ]{0,16}\s*(?:USD|EUR|CNY|RMB|US\$|€|美元|欧元|人民币)/ig;
const currency=v=>({'US$':'USD','€':'EUR',RMB:'CNY',美元:'USD',欧元:'EUR',人民币:'CNY'}[v?.toUpperCase()]||v?.toUpperCase()||'');
function decimal(s){
  // A lone separator followed by three digits is ambiguous between money and a unit price.
  if(/^\d{1,3}(?:,\d{3}){1,2}\.\d{2}$/.test(s))s=s.replaceAll(',','');
  if(/^\d{1,3}(?:\.\d{3}){1,2},\d{2}$/.test(s))s=s.replaceAll('.','');
  if(/^\d{1,3}(?:[ '’]\d{3}){1,2}[,.]\d{2}$/.test(s))s=s.replace(/[ '’]/g,'');
  if(!/^\d{1,9}(?:[,.]\d{1,2})?$/.test(s))return '';
  const [whole,part='']=s.split(/[,.]/);
  return +whole||+part?Number(whole)+'.'+part.padEnd(2,'0'):'';
}
const money=/^(?:(USD|EUR|CNY|RMB|US\$|€|美元|欧元|人民币)\s*)?(\d(?:[\d.,'’ ]{0,16}\d)?)\s*(USD|EUR|CNY|RMB|US\$|€|美元|欧元|人民币)?(?=$|[ ;,。，)]|\.(?!\d))/i;
function readMoney(raw,defaultCode){
  const v=raw.replace(/^[\s:=|]+/,'').replace(/^\((USD|EUR|CNY|RMB)\)\s*:?\s*/i,'$1 ').replace(/\/-(?=\s|$)/,'');
  const m=v.match(money);
  if(!m||m[1]&&m[3]&&currency(m[1])!==currency(m[3]))return;
  const rest=v.slice(m[0].length);
  if(/^\s*(?:[/×%+-]|[.,]?\d|per\b|each|pcs|件|个|套)|(?:USD|EUR|RMB|CNY|€|美元|欧元|人民币)\s*\d/i.test(rest))return;
  const cur=currency(m[1]||m[3])||defaultCode,n=decimal(m[2]);
  if(cur&&n)return cur+' '+n;
}
const months='jan feb mar apr may jun jul aug sep oct nov dec'.split(' ');
function readDate(s){
  let y,m,d;
  const numeric=s.match(/^(\d{1,4})[./年-](\d{1,2})[./月-](\d{1,4})(?!\d)/);
  if(numeric){
    const [,a,b,c]=numeric;
    if(a.length===4)[y,m,d]=[a,b,c];
    else if(+a>12||a===b||numeric[0].includes('.'))[d,m,y]=[a,b,c];
    else if(+b>12)[m,d,y]=[a,b,c];
  }else{
    const named=s.match(/^(?:(\d\d?)[ -]([a-z]{3,9})|([a-z]{3,9})[ -](\d\d?))(?:st|nd|rd|th)?[,\s-]+(\d{4})\b/i);
    if(named){
      d=named[1]||named[4];m=months.indexOf((named[2]||named[3]).slice(0,3).toLowerCase())+1;y=named[5];
    }
  }
  if(!y||!/^(?:19|20)\d\d$/.test(y))return '';
  const iso=[y,String(m).padStart(2,'0'),String(d).padStart(2,'0')].join('-');
  return Number.isFinite(Date.parse(iso))&&new Date(iso).toISOString().startsWith(iso)?iso:'';
}

const normalize=s=>String(s||'').normalize('NFKC').toUpperCase().trim();
export function sameOrder(a,b){
  a=normalize(a);b=normalize(b);
  return !!a&&!!b&&(a===b||/^[A-Z]+\d{3,}$/.test(b)&&a.endsWith('/'+b)||/^[A-Z]+\d{3,}$/.test(a)&&b.endsWith('/'+a));
}
function orderIds(text,name){
  const raw=normalize(text),ids=orderRefs(raw);
  for(const [,id] of raw.matchAll(/(?:BESTELL(?:UNG|NUMMER)|AUFTRAGSNUMMER|BESTELL-NR)[ :.#-]*(?:NR\.? *)?([A-Z0-9/-]{4,36})(?![A-Z0-9/-])/g)){
    if(/\d{3}/.test(id))ids.push(id);
  }
  for(const [,id] of normalize(name).matchAll(/(?:^|[-_ ])(P\d{5,10}|\d{7,9})(?=[-_. ]|$)/g)){
    // Filenames often carry either YYYYMMDD, DDMMYYYY or MMDDYYYY, never a verified order date.
    if(!/^(?:20\d{2}(?:0[1-9]|1[0-2])(?:[012]\d|3[01])|(?:[012]\d|3[01])(?:0[1-9]|1[0-2])20\d{2}|(?:0[1-9]|1[0-2])(?:[012]\d|3[01])20\d{2})$/.test(id))ids.push(id);
  }
  for(const [,id] of normalize(name).matchAll(/(?:^|[-_ ])(?:PURCHASE[-_ ]ORDER|PO|INVOICE)[-_ ]+([A-Z]{1,5}\d{3,10})(?=[-_. ]|$)/g)){
    if(!/^(?:PO|PI|INV)\d/.test(id))ids.push(id);
  }
  return [...new Set(ids)].sort((a,b)=>b.length-a.length);
}
function documentKind(header,name){
  if(quote.test(header)||quote.test(name))return 'other';
  if(/\bpro\s*-?\s*forma\s+invoice\b|形式发票|^PI\s*(?:no|#|:|$)/im.test(header))return 'pi';
  if(proof.test(header)||proof.test(name))return 'payment';
  if(/^(?:commercial\s+)?invoice\b|商业发票/im.test(header))return 'invoice';
  if(/\bpurchase order\b|\bbestellung\b|^PO\s*(?:no|#|:|$)|采购单|采购订单|^order\s+(?:no|number|#|\d{5,})/im.test(header))return 'po';
  if(/\b(?:pi|proforma)\b/i.test(name))return 'pi';
  if(/\b(?:po|purchase order)\b/i.test(name))return 'po';
  if(/\binvoice\b/i.test(name))return 'invoice';
  return 'other';
}
const badAmount=/\b(?:sub[ -]?total|freight|unit price|per unit|exchange rate|conversion rate|bank charge|fee|commission|tax|VAT|quantity|qty)\b|单价|汇率|手续费|数量|运费|小计/i;
const orderDate=/(?:^date|\b(?:purchase order|order|confirmation|invoice|p\.?o\.?|pi|issue|document)\s+date|\bbestelldatum|\bdatum|下单日期|订单日期|开票日期|成交日期|单据日期|^日期)[\s:|-]+/i;
const payDate=/(?:^date|\b(?:value|credit|payment|transaction|transfer|remittance|settlement)\s+date|到账日期|付款日期|交易日期|汇款日期|^日期)[\s:|-]+/i;
export function extractOrder({text='',name='',subject='',folder,source,refs=[]}){
  const mail=source==='body';
  const out={kind:mail?'mail':'other',number:'',amount:'',currency:'',date:'',signal:'',conflict:false,reason:''};
  const skip=(reason,conflict=false)=>({...out,amount:'',currency:'',date:'',signal:'',number:'',conflict,reason});
  if(typeof text!=='string'||text.length>180000)return skip('内容过长或不可读，请核对原件。');
  let clean=text.normalize('NFKC').replace(/\r\n?/g,'\n').replace(/[\t |]+/g,' ').replace(/^ +/gm,'');
  if(mail)clean=clean.split(history,1)[0].split(/<blockquote\b|<div [^>\n]{0,160}(?:gmail_quote|yahoo_quoted)/i,1)[0];
  clean=clean.trim();
  if(!clean||mail&&/^(?:fw|fwd|转发)\s*:/i.test(subject))return skip('缺少新正文，请核对原件。');
  const file=mail?'':String(name).slice(0,220).replace(/[_.-]+/g,' ');
  const header=clean.slice(0,1200);
  if(!mail)out.kind=documentKind(header,file);
  if(!mail&&/\bwise deposit note\b/i.test(file)){
    out.kind='payment';
    return skip('汇款附言或付款说明，不能据此认定已经汇出或到账。',true);
  }
  if(draft.test(header+' '+file)||/ignore (?:all |the |previous )?instructions|<script|javascript:|忽略.*指令|[\u202a-\u202e\u2066-\u2069]/i.test(clean))
    return skip('草稿、撤销或异常内容，请人工核对。',out.kind!=='other'&&!mail);
  const numbers=orderIds((mail?String(subject).slice(0,500)+'\n':'')+clean,mail?'':name);
  const known=refs.map(normalize).filter(Boolean);
  if(numbers.some(id=>known.length&&!known.some(n=>sameOrder(n,id)))||numbers.some(id=>!sameOrder(id,numbers[0])))
    return skip('订单编号不符或涉及多笔订单，请核对来源。',true);
  out.number=numbers[0]||'';
  if(out.kind==='other')return skip('未确认单据类型，报价和询价不作为成交凭据。');
  // A PDF often paints each label and its value in separate text objects.
  if(!mail&&out.kind!=='other'){
    clean=clean.replace(/^((?:grand |order |invoice )?total(?: amount(?: due| payable)?)?|shipping|goods subtotal|payment amount|transfer amount|transaction amount)\s*(?:\((USD|EUR|CNY)\))?[ :]*\n[ ]*(?=(?:USD|EUR|CNY|US\$|€|\$)?[ ]*\d[\d.,]*[ ]*(?:USD|EUR|CNY|€)?[ ]*$)/gim,
      (m,label,unit)=>label.trim()+' '+(unit?unit.toUpperCase()+' ':''))
      .replace(/\bUSD\s*\$(?=\d)/gi,'USD ');
    if(/\btotal *\(US\$\)/i.test(clean)&&/\bin words *: *USD\b/i.test(clean))
      clean=clean.replace(/^total[ :]+(\d{1,3}(?:,\d{3}){1,2})$/gim,(_,n)=>'Total USD '+n.replaceAll(',','')+'.00');
  }
  const lines=clean.split('\n').map(s=>s.trim()).filter(Boolean);
  if(lines.length>3000||lines.some(s=>s.length>2000))return skip('内容不完整，请核对原件。');
  const evidence=new Set(mail?lines.filter(s=>!uncertain.test(s)&&(folder==='sent'?receipt.test(s)&&!proof.test(s)&&!notFunds.test(s):paid.test(s)||proof.test(s)&&/attach|附上|查收/i.test(s))):[]);
  if(out.kind==='payment'){
    if(/\b(?:pending|failed|reversed|refunded|declined|cancelled|unsuccessful)\b|未付款|失败|退款|待处理/i.test(clean))return skip('汇款状态未确认或存在撤销信息。',true);
    out.signal='payment';
  }else if(evidence.size)out.signal=folder==='sent'?'receipt':'payment';
  if(mail&&!out.signal&&quote.test(header))return skip('报价或询价不能作为成交凭据。');
  const dates=new Set(),amounts=new Set(),codes=new Set();
  for(const s of lines){
    const c=s.match(/^(?:currency|币种|货币|währung)\s*:?\s*(USD|EUR|CNY|RMB|美元|欧元|人民币)\s*$/i);
    if(c)codes.add(currency(c[1]));
  }
  const defaultCode=codes.size===1?[...codes][0]:'';
  for(const [i,s] of lines.entries()){
    const dateLabel=out.kind==='po'&&/\bpo no\b/i.test(lines[i-1]||'')?s.match(/\bdate[\s:|-]+/i):s.match(out.signal?payDate:orderDate);
    if(dateLabel&&!/^(?:your ref|quote ref|quotation|reference|requested receipt|delivery|due date)\b/i.test(s)&&
        !(/^date\b/i.test(s)&&/\b(?:your ref|quotation ref|quote ref)\b/i.test(lines[i-1]||''))){
      const date=readDate(s.slice(dateLabel.index+dateLabel[0].length));
      if(date)dates.add(date);
    }
    if(badAmount.test(s)||mail&&!out.signal&&(uncertain.test(s)||/please (?:remit|pay|transfer)|请(?:付|汇)|预计/i.test(s)))continue;
    const label=s.match(out.signal?paidAmount:total);
    // A payment confirmation may mention the order's full value next to a smaller instalment.
    if(mail&&out.signal&&!evidence.has(s)&&(!label||/^amount$/i.test(label[0])))continue;
    if(out.signal&&/\b(?:order|invoice|total|outstanding|balance|remaining)\s+(?:amount|value|total)\b|订单金额|总金额|欠款|尚欠/i.test(s))continue;
    const values=(label||evidence.has(s))?[...s.matchAll(tender)]:[];
    if(values.length>1)return skip('同一行存在多个金额，须核对付款批次与币种。',true);
    let value=label&&readMoney(s.slice(label.index+label[0].length),defaultCode);
    if(evidence.has(s)){
      if(values.length)value=readMoney(s.slice(values[0].index),'');
      const date=readDate(s.match(/\bon\s+(.+)$/i)?.[1]||'');
      if(date)dates.add(date);
    }
    if(value)amounts.add(value);
  }
  if(mail&&out.signal==='payment'&&proof.test(subject)&&!uncertain.test(subject)){
    const label=subject.match(/\b(?:swift copy|payment advice|remittance advice)\s*(?:[:\-]\s*)?((?:USD|CNY|EUR)\s*[\d,.]+)(?=\/-|[ ]|$)/i);
    const value=label&&readMoney(label[1],'');
    if(value)amounts.add(value);
  }
  if(amounts.size>1||codes.size>1||defaultCode&&amounts.size&&![...amounts][0].startsWith(defaultCode+' '))
    return skip('存在不同总额或币种，请核对原件。',true);
  if(amounts.size)[out.currency,out.amount]=[...amounts][0].split(' ');
  if(dates.size===1)out.date=[...dates][0];
  out.reason=out.signal==='receipt'?'我方发件有收款确认，请核对实际到账。':out.signal?'汇款线索，不能证明已到账。':
    out.amount?'明确标注总额，请核对税费及实际成交日期。':'未找到明确总额及币种。';
  if(dates.size>1)out.reason+='日期冲突。';
  if(!mail&&out.amount&&out.currency==='USD'){
    const goods=clean.match(/^goods subtotal[ :]+(?:USD\s*|\$)([\d,.]+)$/im);
    const shipping=clean.match(/^shipping[ :]+(?:USD\s*|\$)([\d,.]+)$/im);
    const net=decimal(goods?.[1]||''),fee=decimal(shipping?.[1]||'');
    if(net&&fee&&BigInt(net.replace('.',''))+BigInt(fee.replace('.',''))===BigInt(out.amount.replace('.','')))
      out.reason='含货款 USD '+net+' 和运费 USD '+fee+'，不要重复加运费。';
  }
  return out;
}
