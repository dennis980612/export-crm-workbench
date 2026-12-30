// One message at a time. Neither a subject line nor quoted history proves progress.
import {parseQuote} from '../reader/parse.mjs';
import {orderRefs} from '../crm/order-links.mjs';
const short=(value,max=120)=>String(value||'').replace(/\s+/g,' ').trim().slice(0,max);
const clean=(value,max)=>String(value||'').slice(0,max).normalize('NFKC')
  .replace(/\r\n?/g,'\n').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g,'');
import {ownedAddress,brandOf,mention} from '../core/identity.mjs';
const system=/^(?:mail(er)?-?daemon|postmaster|bounce[s]?|no[-_.]?reply|do[-_.]?not[-_.]?reply|notifications?)(?:[+.-][^@]*)?@/i;
const privateNotice=/验证码|动态口令|动态密码|登录提醒|登录验证|专用密码|重置密码|授权码|一次性密码|\b(?:otp|security alert|verification code|security code|one[- ]time (?:password|code)|sign[- ]in code|password reset|reset (?:your )?password|access token|authentication code|login code)\b/i;
const automated=/自动回复|退信|投递失败|无法送达|退订|不再联系|请勿联系|\b(?:undeliver\w*|auto(?:matic)?[- ]?(?:reply|response)|delivery (?:failure|status notification|report)|mail delivery|mailbox full|unsubscribe|remove me from|opt[- ]?out|do not (?:contact|email) me)\b/i;
const noticeWords=/\b(?:out of (?:the )?office|delivery status)\b/i;
const purchaseQuestion=/\b(?:(?:can|could|would) you (?:please )?(?:supply|deliver|manufacture|produce|quote)|(?:check|update|confirm|advise|what is|when).{0,60}(?:delivery status|lead time|unit price)|delivery status.{0,36}(?:purchase order|po\b|order #))|能否供货|能否供应|请确认.{0,12}(?:交期|单价)/i;
const editorial=/投稿|外链|媒体合作|征稿|赞助文章|\b(?:guest (?:post|blog|article)s?|editorial|sponsored (?:post|article)|backlinks?|link building|seo services?|article submission|media kit|link exchange|article pitch)\b/i;
const promotion=/广告投放|促销|展会邀请|中奖|领取奖金|加密货币|\b(?:newsletter|webinar|limited time offer|lottery|crypto investment|claim your prize|bulk mailing)\b/i;
const supplier=/我司(?:供应|主营|生产)|厂家直销|欢迎询价|\b(?:we (?:supply|manufacture|speciali[sz]e in)|we are (?:a |an )?(?:\w+ ){0,3}(?:supplier|manufacturer|exporter|factory)|our (?:factory|price list|catalogue?|quotation)|we offer competitive prices)\b/i;
export const buyer=/请.{0,8}(?:报价|价格|单价)|需要采购|询价单|\b(?:we (?:need|require|want to buy|would like to buy)|looking for|request for (?:a )?quot(?:e|ation)|(?:please|(?:can|could) you(?: please)?) (?:quote|(?:send|provide|advise on)\b.{0,36}\b(?:quot(?:e|ation)|pricing|prices?|samples?))|wir benötigen|bitte.{0,30}\bangebot|nous souhaitons acheter|solicito presupuesto)\b/i;
const history=/^(?:>|-{2,}\s*(?:original message|forwarded message|原始?邮件|转发邮件)|_{5,}|(?:from|sent|von|gesendet|från|发件人|寄件人|发送时间)\s*:|begin forwarded message)|(?:wrote|写道|schrieb)\s*:/im;
const signOff=/^(?:--|best(?: regards| wishes)?|(?:kind |warm |thanks (?:and|&) )?regards|sincerely|mit freundlichen gr(?:ü|ue)(?:ß|ss)en|cordialement|saludos(?: cordiales)?|atenciosamente|此致|顺颂商祺|祝商祺)[,!.。 ]*$|^sent from my |^confidentiality notice/im;
const forms=/网站询盘|官网询盘|网站留言|表单提交|\b(?:new (?:connector |website |product )?(?:inquiry|enquiry|rfq)|(?:website|contact|quote|inquiry) form|form submission|(?:inquiry|enquiry|rfq) from (?:the )?(?:[\w.-]+ )?website)\b/i;
const business=/询价|询盘|报价|交期|单价|价格|数量|订单|采购|连接器|线束|铝型材|样品|寄样|图纸|\b(?:inquir(?:y|ies)|enquir(?:y|ies)|rfq|quotes?|quotations?|prices?|pricing|samples?|connectors?|cable assembl\w+|alumin(?:i)?um (?:extrusion|profile)s?|drawings?|lead time|moq|order|NMEA ?2000)\b/i;
const uncertain=/[?？]|未|没|暂|不|否|计划|准备|明天|预计|如果|草稿|\b(?:not|no(?![.#:\d])|never|without|if|pending|might|may|could|would|will|soon|tomorrow|plan|target|estimate[ds]?|draft|preliminary)\b|n['’]t\b|['’]ll\b/i;
const thirdParty=/贵司|对方|供应商|客户|收到(?:你|您)|\b(?:your (?:quotation|quote|price)|supplier|vendor|customer|client|you (?:have )?(?:sent|shipped|quoted)|received (?:the |a )?(?:quotation|quote)|counteroffer)\b/i;
const draft=/草稿|暂估|内部参考|未定稿|(?:^|[\W_])(?:draft|tentative|preliminary|not final|estimate only|internal only)(?=$|[\W_])/i;
const noRequest=/不再|无需|不需|暂不|不用|已收到|取消|\b(?:no longer|no need|do not|not (?:requesting|seeking)|received|cancel(?:led)?)\b|don['’]t\b/i;
const model=/\b(?:M(?:8|12)\s+[ADX][ -]coded|M(?:5|8|12|15|16|23|40)(?:[-/][\w]{1,12}){0,4}|[567]\d{3}[- ]T\d{1,3}|RJ45|NMEA ?2000)\b/ig;
const qty=/\b(?:quantity|qty)\s*[:=]?\s*\d[\d,.]{0,14}(?:\s*(?:pcs?|pieces?|units?|sets?|kg))?|数量\s*[:=]?\s*\d[\d,.]{0,14}(?:\s*(?:个|件|套|根|米|公斤|千克))?|(?:^|[^\d.,])(\d[\d,.]{0,14}\s*(?:pcs?|pieces?|units?|sets?|kgs?|tons?|tonnes?|件|套|个|根|米|公斤|千克|吨))(?![a-z])/ig;
const quote=/报价|价格|单价|询价|多少钱|\b(?:rfq|quotes?|quotations?|pricing|prices?|how much)\b/i;
const sample=/样品|样件|打样|寄样|\b(?:samples?|prototypes?)\b/i;
const sentQuote=/已.{0,5}(?:报价|报过价|发出|发送|发给)|请查收|附件.{0,6}报价|\b(?:sent|submitted|attached|provided|enclosed|issued|we (?:have )?quoted)\b/i;
const priceLabel=/单价|价格[是为:]|报价[是为:]|\b(?:unit price|our price|we (?:offer|quote)|our quotation|price per)\b/i;
const price=/((?:USD|EUR|GBP|CNY|RMB|JPY|AUD|CAD|HKD|US\$|[$£€¥])\s*\d[\d,.]{0,15}|\d[\d,.]{0,15}\s*(?:USD|EUR|GBP|CNY|RMB|JPY|AUD|CAD|HKD|美元|人民币|欧元|元))(?:\s*(?:(?:\/|per)\s*(?:pcs?|pieces?|units?|sets?|kg|件|套|个|米)|each))?/ig;

export function copiedContacts(cc,account,peer){
  return addresses(cc.join(', '),account.toLowerCase()).filter(v=>v!==peer&&!system.test(v));
}
function addresses(value,account){
  const items=String(value||'').toLowerCase().match(/[a-z0-9!#$%&'*+/=?^_\x60{|}~.-]{1,64}@(?:[a-z0-9-]{1,63}\.){1,10}[a-z]{2,24}\b/g)||[];
  return [...new Set(items.filter(v=>v!==account&&!ownedAddress(v)&&v.length<=254&&!v.includes('..')&&!v.startsWith('.')&&!v.includes('.@')))];
}

export function mailContacts(source,account){
  return addresses(source,account.toLowerCase()).filter(email=>!system.test(email)&&!/@(?:[\w-]+\.)*web3forms\.com$/i.test(email));
}
function lineValues(lines,pattern){
  const matches=[];
  for(const line of lines){
    const match=pattern.exec(line);
    if(match?.[1])matches.push(short(match[1],150));
  }
  return [...new Set(matches)];
}
const single=values=>values.length===1?values[0]:'';
function profile(text,display,form){
  const sig=form?[]:(text.split(signOff)[1]||'').trim().split('\n',12)
    .flatMap(line=>line.split(/\s*[|•·]\s*/)).filter(Boolean);
  const lines=text.split('\n',120).flatMap(line=>line.split(/\s*[|•]\s*/));
  const field=pattern=>single(lineValues(lines,pattern));
  const numbers=pattern=>single([...new Set([...text.matchAll(pattern)].map(m=>short(m[1])))]);
  const fields={
    name:field(/^(?:(?:full|contact|your|customer) )?name\s*[:\t]\s*(.+)/i),
    company:field(/^(?:company(?: name)?|organisation|organization|business name|公司(?:名称)?|企业(?:名称)?)\s*[:\t]\s*(.+)/i),
    country:field(/^(?:country(?:\s*\/\s*region)?|国家(?:\/地区)?|国别)\s*[:\t]\s*(.+)/i),
    website:field(/^(?:company website|website|web|url|公司官网|官网|网址|网站)\s*[:\t]\s*(.+)/i),
    phone:numbers(/(?:^|[\s|•])(?:tel(?:ephone)?|cell|mob(?:ile)?|direct(?: line)?|phone(?: number)?|电话|手机|联系电话)[ .:：\t/-]{1,6}(\+?\d[\d ().-]{5,25}\d)/gim),
    whatsapp:numbers(/(?:^|[\s|•])(?:whats\s*app|wa)[ .:：\t/-]{1,6}(\+?\d[\d ().-]{5,25}\d)/gim)
  };
  fields.name ||= field(/^(?:联系人(?:姓名)?|客户姓名|姓名|称呼|contact person)\s*[:\t]\s*(.+)/i);
  if(!form){
    fields.name ||= short(display&&!/[@<>/:\d]/.test(display)?display:sig[0]);
    fields.company ||= single(sig.filter(s=>/\b(?:gmbh|inc|llc|ag|ltd|limited|sarl|srl|bv|plc|corp|corporation|s\.?a(?:\.?s)?)\.?$|有限公司$/i.test(s)));
    fields.phone ||= single(lineValues(sig,/^(?:T|M|P)\s*[:.]\s*(\+?\d[\d ().-]{5,25}\d)/i));
    if(!fields.whatsapp&&!/whats\s*app\s*:/i.test(text)){
      const wa=single(lineValues(sig,/^(?:https?:\/\/)?wa\.me\/(\d{7,15})\b/i));
      if(wa)fields.whatsapp='+'+wa;
    }
    const emails=addresses(lineValues(sig,/^(?:E|e-?mail|邮箱)\s*:\s*(.+)/i).join(' '),'');
    if(emails.length===1&&!system.test(emails[0]))fields.signatureEmail=emails[0];
    fields.website ||= single(lineValues(sig,/^W\s*:\s*(\S+)/i));
    fields.website ||= sig.find(s=>/^(?:https?:\/\/|www\.)(?!wa\.me\/)\S+$/i.test(s))||'';
  }
  if(fields.website){
    try{
      const u=new URL(/^https?:\/\//i.test(fields.website)?fields.website:'https://'+fields.website);
      if(!u.hostname.includes('.')||u.hostname==='wa.me'||u.username||u.password||ownedAddress('@'+u.hostname))throw Error();
      fields.website=u.origin;
    }catch{fields.website='';}
  }
  if(fields.name===fields.company||/[@<>/:\d]|^(\s*|sales|info|admin|support|contact|unknown|n\/a|null|none|-)$/i.test(fields.name))fields.name='';
  if(/[@<>]|^(?:n\/a|null|none|-)$/i.test(fields.company))fields.company='';
  if(fields.country.length>70||/[<>@]/.test(fields.country))fields.country='';
  return fields;
}

function take(text,pattern){
  const all=[];
  for(const r of text.matchAll(pattern)){
    const v=short(r[1]||r[0],48).replace(/[.,]+$/,'');
    if(!all.includes(v))all.push(v);
    if(all.length===4)break;
  }
  return all.slice(0,3).join('、')+(all.length>3?' 等':'');
}

function facts(text,title){
  const labelled=text.match(/(?:^|\s)(?:p\/?n|part (?:number|no\.?)|sku|model(?: no\.?)?|型号|产品型号|料号)\s*[:#=]\s*([a-z0-9][a-z0-9._/-]{0,36})/i)?.[1];
  const product=labelled||take(text,model)||take(title,model)||short(text.match(/^(?:product(?: name)?|产品(?:名称)?)\s*[:\t]\s*([^\n<>@]{1,80})$/im)?.[1]);
  const bodyQty=take(text,qty);
  return {product,quantity:(bodyQty||take(title,qty)).replace(/^(?:qty|quantity|数量)\s*[:=]?\s*/i,''),quantitySource:bodyQty?'body':'title'};
}
export function factSummary(record){
  return short([record.reason,record.product&&'产品 '+record.product,record.quantity&&'数量 '+record.quantity,record.price&&'我方单价 '+record.price].filter(Boolean).join('　'),220);
}
function unitPrice(s){
  if(/总价|小计|运费|总计|金额|模具费|样品费|目标价|\b(?:grand total|total|amount|shipping|freight|deposit|tooling|sample fee|packing fee|tax|discount|target price)\b|\/\s*\d/i.test(s))return '';
  if(!priceLabel.test(s)&&!/(?:\/|per )\s*(?:pcs?|pieces?|units?|sets?|kg|件|个|套)|\beach\b/i.test(s))return '';
  const matches=s.match(price)||[];
  return matches.length===1?short(matches[0].replace(/[.,]+$/,''),50):'';
}

function quoteTable(file){
  const pdf=/\.pdf$/i.test(file.name),text=clean(file.text,pdf?60000:10000);
  const lines=text.split('\n',pdf?2400:150);
  const currencies=[...new Set((text.match(/\b(?:USD|EUR|GBP|CNY|RMB|JPY|AUD|CAD|HKD)\b/ig)||[]).map(x=>x.toUpperCase()))];
  if(currencies.length>1||draft.test(pdf?text:lines.slice(0,6).join(' ')))return null;
  const currency=single(currencies);
  let columns,items=[],incomplete=false;
  for(const [i,line] of lines.entries()){
    if(line.length>1800){incomplete=true;continue;}
    const row=line.split(line.includes('\t')?'\t':/ {2,}/).map(v=>v.trim());
    // Flattened PDF rows are accepted only with two explicit currency values.
    // The same CRM reader checks quantity × unit price against the line amount.
    if(pdf&&!columns&&currency&&/\d\s*(?:pcs?|pieces?|sets?|kg|件|个)\b/i.test(line)&&
       /(?:USD|EUR|GBP|CNY|RMB|JPY|AUD|CAD)\s*[\d.,]+\s+(?:USD|EUR|GBP|CNY|RMB|JPY|AUD|CAD)\s*[\d.,]+\s*$/i.test(line)){
      const parsed=parseQuote(line.replace(/\s+/g,' '),'pdf');
      if(parsed.items.length===1&&parsed.currency){
        const item=parsed.items[0];
        items.push({product:short(item.name,40),quantity:item.qty,price:parsed.currency+' '+item.unit_price,line:i+1});
      }else incomplete=true;
      continue;
    }
    if(row.length<3)continue;
    const heads=row.map(v=>v.toLowerCase().replace(/\b(?:usd|eur|gbp|cny|rmb|jpy|aud|cad|hkd|pcs?|pieces?)\b/g,'').replace(/[\s():./$¥€£-]/g,''));
    const unit=heads.findIndex(v=>/^(?:unitprice|priceper|unitcost|单价)$/.test(v));
    const count=heads.findIndex(v=>/^(?:qty|quantity|数量)$/.test(v));
    if(unit>=0&&count>=0){
      if(heads.filter(v=>/^(?:unitprice|priceper|unitcost|单价|qty|quantity|数量)$/.test(v)).length!==2)return null;
      columns={unit,count,item:heads.findIndex(v=>/^(?:product|productname|productdescription|partno|itemname|itemdescription|model|partnumber|sku|description|descriptionspecification|型号|产品名称|品名|产品描述)$/.test(v)),
        amount:heads.findIndex(v=>/^(?:amount|total|totalamount|linetotal|totalprice|金额|合计|总价)$/.test(v)),size:row.length};
      if(/\/\s*\d|per\s+\d|折扣|税|discount|vat/i.test(line))return null;
      continue;
    }
    if(!columns||/^(?:total|subtotal|grand total|合计|总计|运费|freight|shipping)/i.test(line.trim()))continue;
    const q=row[columns.count]||'',p=row[columns.unit]||'';
    if(!p&&!q)continue;
    if(row.length!==columns.size||!/^\d[\d,]*(?:\.\d+)?\s*(?:pcs?|pieces?|units?|kg|sets?|件|套|个)?$/i.test(q)||
        !/^(?:(?:USD|EUR|GBP|CNY|RMB|JPY|AUD|CAD|HKD|[$£€¥])\s*)?\d[\d,]*(?:\.\d+)?(?:\s*\/\s*(?:pcs?|kg|件|套))?$/i.test(p)){
      incomplete=true;continue;
    }
    if(!currency&&/^\d/.test(p)){incomplete=true;continue;}
    if(pdf){
      const amount=row[columns.amount]||'';
      const numeric=v=>v.match(/\d[\d,.]*/)?.[0]||'';
      const numbers=[q,p,...(amount?[amount]:[])].map(numeric);
      if(amount&&!/^(?:(?:USD|EUR|GBP|CNY|RMB|JPY|AUD|CAD|HKD|[$£€¥])\s*)?[\d.,]+$/i.test(amount)||
         !numbers.every(n=>/^(?:\d{1,9}|\d{1,3}(?:,\d{3}){1,2})(?:\.\d{1,6})?$/.test(n))||
         !row[columns.item]||columns.amount>=0&&!amount){incomplete=true;continue;}
      const [count,price,total]=numbers.map(v=>Number(v.replaceAll(',','')));
      if(!count||!price||amount&&Math.abs(count*price-total)>0.005001){incomplete=true;continue;}
    }
    items.push({product:short(row[columns.item],40),quantity:short(q,27),price:short(/^\d/.test(p)?currency+' '+p:p,36),line:i+1});
  }
  if(!items.length)return null;
  const list=k=>items.slice(0,3).map(row=>row[k]||'—').join(' | ');
  return {price:list('price'),quantity:list('quantity'),product:items[0].product?list('product'):'',
    evidence:'附件 '+short(file.name,60)+' 第 '+items.slice(0,3).map(r=>r.line).join('、')+' 行',
    reason:'我方发出的报价表，识别 '+items.length+' 项'+(items.length>3?'，只列前 3 项':'')+(incomplete?'，另有未匹配行':'')+'。'};
}

// Only suggest a review. The CRM owner's decision, not a keyword, determines a win.
const orderReasons={
  receipt:'我方明确确认收款，优先核对到账范围和成交状态。',
  shipment:'我方说明货物已发出，请核对订单及履约状态。',
  payment:'客户提供付款信息，尚未确认到账，请核对。',
  delivery:'客户表示已收到货物，请核对交付状态。',
  po:'客户提交采购单或明确下单，请核对订单。'
};
const conditional=/\b(?:when|once|after|until|before|whether|unless|awaiting|unpaid|unconfirmed|pending|would|should|can|could|expect|upon|cancel(?:led|ed)?|reversed|refunded|failed|declined|terms|instructions|template)\b|后(?:再|将|安排|发货)|(?:付款|交货)条件|待付|尚未|一旦|取消|撤销|退款|作废|到账后|未付|失败|示例/i;
const receipt=/\b(?:we(?:'ve| have)?(?: already| just| successfully)? (?:received|confirm(?:ed)? receipt of) (?:the |your )?(?:full |advance |partial |final |balance )?(?:payment|funds|deposit|remittance|wire transfer)(?: in full)?\b(?!\s+(?:confirmation|advice|receipt|notice|slip|details|copy|proof|request|schedule|document|email))|(?:payment|deposit|funds) (?:has been|have been|was|were|is) (?:received|credited|cleared)\b)|(?:已(?:经)?收到|确认收到)(?:贵司|您|你方|贵方)?的?(?:全额|全部|首笔|预付)?(?:货款|款项|付款|订金|定金|尾款|全款)(?!凭证|通知|回单|资料|信息)|(?:货款|定金|尾款|全款|款项)已(?:经)?到账/i;
const payment=/\b(?:we(?:'ve| have)? (?:paid|remitted|sent (?:the |our )?payment|made (?:the |our )?payment)|(?:payment (?:slip|proof|receipt)|swift copy|proof of payment|remittance advice) (?:is )?attached|attached (?:is )?(?:the |our )?(?:proof of payment|payment (?:slip|proof|receipt)|swift copy|remittance advice))\b|已(?:经)?(?:支付|付清|付款|汇款|安排汇款)|(?:请查收|附上)(?:付款凭证|银行回单|汇款凭证)/i;
const dispatched=/\b(?:we(?:'ve| have)? (?:shipped|dispatched) (?:the |your )?(?:goods|order|shipment|products|cables|connectors)|(?:goods|order(?: #?[a-z0-9/-]{0,25}\d{3,10}[a-z0-9/-]{0,10})?|shipment|products|cables|connectors) (?:has been|have been|was|were|is) (?:shipped|dispatched))\b|(?:订单|货物|产品|我方|我们|我司)已(?:经)?(?:发货|发出|寄出)|^已发货/i;
const delivered=/\bwe(?:'ve| have)? received (?:the |our |your )?(?:goods|shipment|products|cables|connectors)\b|(?:订单|货物|产品)已(?:经)?签收|已(?:经)?收到(?:货物|产品)/i;
const placed=/\b(?:attached|enclosed|attachment)\b.{0,55}\b(?:our po|po\b|purchase order)\b|\b(?:our po|purchase order|po)\b.{0,32}\b(?:attached|enclosed)\b|\bwe (?:hereby (?:place|confirm)|have (?:placed|issued)) (?:an? |the |our )?(?:order|po|purchase order)\b|(?:附件|附上|请查收).{0,16}(?:采购单|采购订单|订单|PO\b)|确认下单|已下单/i;
function transaction(body,title,files,inbound){
  if(draft.test(title+'\n'+body)||/^(?:fw|fwd|转发)\s*:/i.test(title))return;
  // Check actual text, not filenames. A repeat purchase often reuses an older subject.
  const orders=files.filter(f=>!f.partial&&!draft.test(f.name)).map(f=>clean(f.text,2000))
    .filter(s=>/\b(?:purchase order|order\s+[A-Z0-9-]*\d{4,})\b|采购订单|采购单/i.test(s)&&
      !/\b(?:invoice|quotation|pro[- ]?forma|cancelled|sample|template)\b|形式发票|样本|作废/i.test(s)&&!draft.test(s));
  const lines=body.split(/\n|[。;!]|(?<=[.?])\s+/,120).filter(s=>!uncertain.test(s)&&!conditional.test(s));
  function cue(signal,proof,document=''){
    const refs=orderRefs([title,body,document,...orders].join('\n'));
    if(refs.length>1)return {orderSignal:signal,orderRef:'',orderConflict:true,
      reason:'主题、正文或附件中出现不同订单号，须核对是否为复购。',evidence:'待核对单号 · '+refs.slice(0,4).join(' / ')};
    const ref=refs.length===1?refs[0]:'';
    return {orderSignal:signal,orderRef:ref,reason:orderReasons[signal],
      evidence:short(proof+(ref?' · '+ref:''),180)};
  }
  if(!inbound){
    const standalone=/^(?:payment received|已收款|已收到货款)[.!。！]*$/i;
    const paid=lines.find(s=>(receipt.test(s)||standalone.test(s))&&!/\b(?:supplier|vendor|on behalf|refund)\b|供应商|代收/i.test(s));
    if(paid)return cue('receipt',paid.match(receipt)?.[0]||paid);
    const sent=lines.find(s=>!sample.test(s)&&dispatched.test(s));
    if(sent)return cue('shipment',sent.match(dispatched)[0]);
    return;
  }
  for(const [kind,pattern] of [['payment',payment],['delivery',delivered],['po',placed]]){
    const line=lines.find(s=>pattern.test(s)&&(kind!=='delivery'||!sample.test(s)));
    if(line)return cue(kind,line.match(pattern)[0]);
  }
  if(/(?:未|取消|作废|撤销|退款)|\b(?:unpaid|not|cancel\w*|pending|example|sample|template)\b/i.test(body))return;
  for(const file of files){
    if(file.partial)continue;
    const header=clean(file.text,2000);
    if(!header||draft.test(file.name+'\n'+header)||privateNotice.test(header)||
       /\b(?:invoice|pro[- ]?forma|quotation|rfq|cancel\w*|reversed|refunded|declined|unpaid|pending|failed|sample|template)\b|形式发票|报价|询价|取消|付款失败|未付款|样本/i.test(header))continue;
    if(/(?:^|\n)\s*(?:(?:bank )?(?:remittance advice|payment receipt|wire transfer confirmation)\b|银行回单|汇款凭证)/im.test(header)&&
      /\bstatus\s*:?\s*(?:completed|success(?:ful)?|settled)\b|状态\s*:?\s*(?:交易成功|已完成)/i.test(header))
      return cue('payment','附件 · 付款凭证，交易状态为完成',header);
    if((/(?:^|\n)\s*(?:purchase order\b|采购订单|采购单)/im.test(header)||orders.includes(header))&&orderRefs(header).length===1)
      return cue('po','附件 · 采购订单及单号',header);
  }
}

export function mailModels(text){
  const matches=String(text||'').toUpperCase().match(/\b(?:M\d{1,3}(?=\b|X\d)|(?:AL|AA)?(?:1050|3003|5052|6005|6060|6061|6063|6082|7075)(?=\b|T\d))/g)||[];
  return [...new Set(matches.map(m=>m.replace(/^(?:AL|AA)/,'')))];
}
export function analyze({site,account,folder,subject,from,to,text,attachments=[],incomplete=false}){
  const empty={email:'',name:'',company:'',country:'',website:'',phone:'',whatsapp:'',stage:'review',product:'',quantity:'',price:'',summary:'',evidence:'',reason:''};
  const reject=(stage,reason)=>({...empty,stage,reason,summary:reason});
  const inbound=folder==='inbox';
  if(!['orbit','meadow'].includes(site)||(!inbound&&folder!=='sent'))return reject('excluded','来源不明确。');
  const title=short(clean(subject,400),400);
  let fresh=clean(text,12000).replace(/<blockquote\b[^]*|<div [^>\n]{0,160}(?:gmail_quote|yahoo_quoted)[^]*/i,'')
    .replace(/<(?:br|\/p|\/div)\b[^>]{0,150}>/ig,'\n').replace(/<[^<>\n@]{1,150}>/g,' ')
    .split('\n',180).map(s=>s.trim()).filter(Boolean).join('\n').split(history,1)[0];
  if(inbound)fresh=fresh.replace(/^([a-z \u4e00-\u9fff/-]{1,38}:)\n(?=[^\n:]{1,150}$)/gim,'$1 ');
  const body=fresh.split(signOff,1)[0],lead=title+'\n'+body.slice(0,1200);
  if(inbound&&/成人娱乐内容|成人视频网站|在线博彩平台|线上赌场|\b(?:adult entertainment platform|online casino bonuses)\b/i.test(fresh))
    return reject('spam','表单或邮件含无关推广内容。');
  if(inbound&&/\b(?:our (?:web|website) design packages|our (?:seo|digital marketing) (?:services|packages)|rank your (?:website|site) on (?:the )?first page)\b/i.test(lead)&&
      !/\b(?:please quote|request for quotation|we need)\b.{0,50}\b(?:connectors?|cables?|extrusions?|profiles?)\b/i.test(body))
    return reject('spam','网站建站或营销服务推介。');
  if(inbound&&/^(?:réponse automatique\s*:|we['’]ve got you\s*-\s*case#?:\s*\d+|your site .+ is now listed on )/i.test(title))
    return reject('excluded','自动回复或收录通知。');
  if(inbound&&!buyer.test(lead)&&
     (/\bsales desk for your\b.{0,75}\/month/i.test(title)||
      /first search page|google rankings|proposal for web development/i.test(title)&&
      /packages|price list|seo (?:proposal|services?)|website design|search engine optimization/i.test(body)))
    return reject('spam','网站推广、建站或销售外包推介。');
  if(inbound&&/\bprice\s*:\s*[\d., ]+(?:euro|eur|usd)\s+FCA\s+trucks loaded\b/i.test(body)&&!buyer.test(lead))
    return reject('supplier','发件人提供设备销售价格。');
  if(privateNotice.test(title+'\n'+fresh)||automated.test(lead)||/^out of (?:the )?office\b/i.test(title))
    return reject('excluded','系统通知、自动回复或退订邮件，未提取内容。');
  if(editorial.test(lead))return reject('editor','疑似外链投稿或编辑往来。');
  // A buyer may mention their factory, an absence or our newsletter in a real request.
  const notice=noticeWords.test(lead),ad=promotion.test(lead);
  const selling=inbound&&supplier.test(body.slice(0,1800))&&!buyer.test(body);
  const conflict=inbound&&(notice||ad||selling)&&(buyer.test(body)||purchaseQuestion.test(lead));
  if(!conflict){
    if(notice)return reject('excluded','系统通知、自动回复或退订邮件，未提取内容。');
    if(ad)return reject('spam','疑似群发推广，需核对。');
    if(selling)return reject('supplier','疑似供应商推介或来价。');
  }
  const source=clean(inbound?from:to,1000),own=String(account||'').toLowerCase();
  const relay=inbound&&/^notify(?:\+[\w.-]+)?@web3forms\.com$/i.test(single(addresses(source,own)));
  const notification=inbound&&(forms.test(title)||relay);
  const senderDomain=brandOf(source.match(/@([\w.-]+)/)?.[1]);
  const website=mention(title,true);
  if(notification&&((senderDomain&&senderDomain!==site)||(website&&website!==site)))
    return reject('review','官网通知与邮箱品牌不一致，请核实来源。');
  // Ordinary inquiries may carry another person's email in a signature.
  const branded=mention(title);
  if(relay&&branded!==site)return reject('review','官网转发通知未能确认所属品牌，请核对。');
  const notifier=relay||senderDomain===site||(website===site&&system.test(single(addresses(source,own))));
  const form=notification&&notifier&&/(?:e-?mail(?:[ _-]address)?|邮箱|电子邮件)\s*[:\t]/i.test(fresh);
  if(relay&&!form)return reject('review','转发通知缺少明确的客户邮箱。');
  const candidates=addresses(form?lineValues(fresh.split('\n',120),/^(?:(?:your|business|work|contact|customer|company)[ _-])?(?:e-?mail(?:[ _-]address)?|邮箱(?:地址)?|联系邮箱|电子邮件)\s*[:\t]\s*(.+)/i).join(' '):source,own);
  const email=single(candidates);
  if(!email)return reject(candidates.length||form?'review':'excluded',candidates.length?'涉及多个外部联系人，未自动归属。':'无法确认外部客户地址。');
  if(/@web3forms\.com$/i.test(email))return reject('review','转发服务地址不能作为客户。');
  if(/@(?:[\w-]+\.)*(?:dhl|fedex|ups)\.com$/i.test(email)&&/\b(?:awb|air waybill|tracking number)\b|运单号/i.test(title))
    return reject('excluded','承运商运单往来，不能用作客户成交或到账依据。');
  if(system.test(email))return reject('excluded','系统发件地址。');
  const display=source.split(/[,;](?=[^<>]*<)/).find(s=>s.toLowerCase().includes(email))?.match(/^\s*"?([^<"]{1,90})"?\s*</)?.[1]||'';
  const person={...empty,email,...(inbound?profile(fresh,display,form):{name:short(display)})};
  if(form)person.formSite=site;
  const files=(Array.isArray(attachments)?attachments:[]).slice(0,4).filter(f=>f?.name);
  const pricing=files.filter(f=>{
    const header=f.name+' '+short(f.text,180);
    return /quote|quotation|pricing|报价|pro[ -]?forma invoice|形式发票|(?:^|[^a-z0-9])PI(?=$|[^a-z])/i.test(header)&&
      !/supplier|purchase order|request for quot|rfq|询价|采购订单|供应商|target price|目标价/i.test(header);
  });
  const info=facts(body,title);
  // Keep the fresh body separate from a product inherited through a reply subject.
  info.bodyModel=mailModels(body).slice(0,8).join(' ');
  const orders=orderRefs(body),quotes=body.toUpperCase().match(/\b(?:QA|QB)-\d{6}-\d{4,}\b/g);
  if(orders.length)info.bodyOrders=orders;
  if(quotes)info.bodyQuotes=[...new Set(quotes)];
  if(/\b(?:(?:new|next|repeat|another|separate|different|additional)\s+(?:purchase\s+)?(?:orders?|PO|batch|rfq|inquir(?:y|ies)|enquir(?:y|ies)|project|request|requirements?)|re-?order(?:s|ing)?)\b|(?:新|另一个|另一笔|另外一份|额外)的?(?:订单|采购单|项目|需求|询盘|询价)|复购|返单|补单|下一批|追加订单/i.test(body))info.newRequest=true;
  function result(stage,reason,focus='',extra={}){
    const record={...person,...info,stage,reason,evidence:short(focus,200),...extra};
    // A new PO can arrive as an unreadable scan on a previously completed order.
    if(inbound&&!record.orderConflict&&(incomplete||/^(?:re|aw|回复|答复)\s*[:：]/i.test(title))&&
       (record.orderSignal==='po'||/\b(?:next|new|repeat|another) (?:order|batch|rfq|inquiry|project)\b|新(?:订单|询价|需求)|复购|下一批/i.test(body))&&
       orderRefs(title).length&&!orderRefs(body).length&&!files.some(f=>!f.partial&&orderRefs(f.text).length)){
      record.orderConflict=true;
      record.orderRef='';
      record.reason='沿用旧主题，未能从本次正文或完整附件确认单号，请核对新需求。';
      if(record.orderSignal==='po')record.evidence='客户提到采购单，单号待核对。';
    }
    if(extra.quantity)record.quantitySource='attachment';
    record.summary=factSummary(record);
    return record;
  }
  const parts=body.split(/\n|[。;!?]|(?<=\.)\s+/,120).map(s=>s.trim()).filter(Boolean);
  if(conflict)return result('review','采购或交付需求与通知、推广或供应商用语同时出现，请核对原邮件。',
    parts.find(s=>buyer.test(s)||purchaseQuestion.test(s))||title,{intentConflict:true});
  if(!inbound&&/供应商(?:能力|资质)?预审|supplier (?:pre[- ]?)?qualification/i.test(title)){
    const proof=parts.find(s=>/感谢|贵司|预审|合作需求|your (?:request|inquiry|evaluation)/i.test(s));
    return result('review','供应商资质和合作需求往来，先确认客户意向及具体规格。',proof||title);
  }
  const certain=parts.filter(s=>!uncertain.test(s));
  if(inbound){
    const loss=certain.find(s=>/selected another supplier|go with another supplier|(?:project|order) (?:has been |is )?cancell?ed|项目已取消|已选择其他供应商/i.test(s));
    if(loss)return result('lost','客户表示项目取消或另选供应商，请复核。',loss);
  }
  const outbound=short(from,500).match(/^(?:[^<>]*<([^<>]+)>|([^<>]+))$/);
  const sender=(outbound?.[1]||outbound?.[2]||'').trim().toLowerCase();
  const isDraft=draft.test(title+' '+body+' '+files.map(f=>f.name).join(' '));
  const signal=(inbound||sender===own&&!isDraft)&&transaction(body,title,files,inbound);
  const table=!inbound&&!isDraft&&pricing.length===1&&!pricing[0].partial&&!/supplier|vendor|competitor|供应商|对方报价/i.test(body)&&quoteTable(pricing[0]);
  if(signal){
    const proof=table?signal.evidence+' · '+table.evidence:signal.evidence;
    return result('order',signal.reason,proof,{...table,...signal,evidence:short(proof,200)});
  }
  if(inbound){
    const bargaining=parts.find(s=>!noRequest.test(s)&&/too (?:high|expensive)|better price|lower (?:the |your )?price|target price|reduce (?:the |your )?(?:unit )?price|discount|counteroffer|降价|太贵|目标价|议价|折扣|优惠/i.test(s));
    if(bargaining)return result('negotiating','客户讨论价格或折扣。',bargaining);
  }else if(!isDraft){
    const ownLines=certain.filter(s=>!thirdParty.test(s));
    const shipped=ownLines.find(s=>sample.test(s)&&/shipped|sent|dispatched|mailed|已.{0,5}(?:寄出|发出|寄样|发货)/i.test(s)&&!/photo|drawing|report|invoice|quote|quotation|request|图纸|图片|报价|发票|报告/i.test(s));
    if(shipped)return result('sampled','我方说明样品已寄出。',shipped);
    const offered=ownLines.find(s=>sentQuote.test(s)&&(quote.test(s)||pricing.length));
    if(table)return result('quoted',table.reason,table.evidence,table);
    const prices=ownLines.map(unitPrice).filter(Boolean);
    const tiers=ownLines.flatMap(line=>{
      const q=line.match(/^\s*(\d{1,3}(?:,\d{3})+|\d{1,9})\s*(pcs?|pieces?|units?|sets?|kg)\s*[:：-]?\s*(?=USD|EUR|GBP|CNY|RMB|JPY|AUD|CAD|HKD|US\$|[$€£¥])/i);
      const p=q&&unitPrice(line);
      return p&&/(?:\/|per )\s*(?:pcs?|pieces?|units?|sets?|kg)\b/i.test(p)?[[q[1]+' '+q[2],p]]:[];
    });
    if(tiers.length>1&&tiers.length===prices.length&&new Set(tiers.map(([q])=>q)).size===tiers.length){
      const shown=tiers.slice(0,3);
      info.quantity=shown.map(([q])=>q).join('、');
      info.quantitySource='body';
      return result('quoted',tiers.length>3?'正文含多档单价，仅展示前三档。':'按正文逐行匹配数量与单价，请核对报价有效期。',
        shown.map(t=>t.join(' × ')).join(' | '),{price:shown.map(([,p])=>p).join(' | ')});
    }
    if(prices.length||offered){
      const value=prices.slice(0,3).join(' | ');
      const reason=prices.length>3?'我方列出多项单价，只显示前 3 项。':prices.length?'我方明确给出单价。':'我方说明已提供报价，金额待核对。';
      return result('quoted',reason,ownLines.find(unitPrice)||offered,{price:value});
    }
  }
  const ask=parts.filter(s=>!noRequest.test(s));
  const samples=ask.find(s=>sample.test(s)&&/\b(?:send|ship|request|provide|need|arrange|available|can|could|want)\b|请寄|需要|安排|寄样|打样|寄出/i.test(s));
  if(samples)return result('pending_sample','提及索样或安排寄样，未确认寄出。',samples);
  const request=ask.find(s=>quote.test(s)&&(inbound?/please|request|can|could|what|how much|quote for|pricing for|need|rfq|请|报价|询价|多少钱/i.test(s):/prepar|will|working on|正在|准备|稍后|将/i.test(s)));
  if(request)return result('pending_quote','提及询价或待报价，未确认已发出。',request);
  const detail=parts.find(s=>/decided|decisi[o]n|proceed with|on hold|not (?:going to |to )?proceed|other (?:solution|supplier)|暂停项目|决定采购|另选供应商/i.test(s))||
    parts.find(s=>/^(?:message|requirements?|details|需求|留言)\s*:/i.test(s)&&s.length>15)||
    parts.find(s=>!/https?:\/\/|referrer\s*:|@|\d{10,}/i.test(s)&&
      /specifications?|drawing|technical|requirements?|quotation|m(?:5|8|12|16)\b|please (?:provide|confirm)|规格|供货|供应商|询价|报价|样品|图纸|需求|采购|合作|附件|产能|匹配/i.test(s));
  if(inbound&&(form||business.test(lead)||info.product))return result('inquiry','发现业务线索，请核对具体需求。',detail||parts.find(s=>business.test(s))||title);
  return result('review','缺少足够的客户进展证据。',detail);
}
