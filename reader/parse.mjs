// Produce candidates only. Never infer a missing quantity, divide a total or pair separate lines.
const currencies=/US\$|CA\$|AU\$|(?<![A-Za-z])(?:USD|EUR|GBP|CNY|JPY|CAD|AUD|RMB|CHF|HKD|INR|SGD)(?![A-Za-z])|美元|人民币|欧元|英镑|日元|加元|澳元|[€£¥$]/gi;
const symbols={'US$':'USD','CA$':'CAD','AU$':'AUD',RMB:'CNY',美元:'USD',人民币:'CNY',欧元:'EUR',英镑:'GBP',日元:'JPY',加元:'CAD',澳元:'AUD','€':'EUR','£':'GBP'};
const codes=s=>[...new Set((s.match(currencies)||[]).map(v=>symbols[v.toUpperCase()]||v.toUpperCase()))];
const unit='(?:pcs?|pieces?|ea|sets?|units?|pairs?|kg|tons?|tonnes?|meters?|metres?|m|ft|件|只|个|对|套|根|米|千克|公斤|吨)';
const decimal='(?:[0-9]{1,3}(?:,[0-9]{3}){1,2}|[0-9]{1,9})(?:\\.[0-9]{1,6})?';
const price=new RegExp('^('+decimal+')$');
const quantity=new RegExp('^('+decimal+')\\s*('+unit+')?$','i');
const inline=new RegExp('^(.+?)\\s+(?:(?:qty|quantity|数量)\\s*[:=]?\\s*)?('+decimal+')\\s*('+unit+')\\s*[,;:，；-]?\\s*'+
 '(?:(?:unit\\s*(?:price|cost)|price|单价)\\s*[:=]?\\s*|@\\s*)?('+decimal+')'+
 '(?:\\s*(?:/|per\\s*)'+unit+'|\\s*each)?(?:\\s+('+decimal+'))?$','i');
const reject=/[\/]\s*\d+\s*(?:pcs?|件|个|套|kg)|\b(?:freight|shipping|samples?|tooling|mou?ld fee|deposit|payment|per\s+\d+|delivery fee|target price|budget|counteroffer|subtotal|grand total)\b|运费|样品|模具费|预付|付款|总数量|目标价|还价/i;
const unitTail=new RegExp('(?:\\(|/|\\s)('+unit+')\\)?$','i');
const unitKey=value=>String(value||'').toLowerCase().replace(/^(?:pcs?|pieces?|ea|units?|件|只|个)$/,'pcs').replace(/^(?:kg|公斤|千克)$/,'kg');
const anotherQuantity=new RegExp('\\d\\s*(?:pcs?|pieces?|units?|sets?|公斤|千克|件|套)(?:\\s|$)','i');
const totalRow=/^(?:grand\s*total|total(?:\s+amount(?:\s+payable)?|\s+price)?|总金额|合计|总计|价税合计|总价)\s*[:=]?\s*/i;
const fields={
 name:/^(?:product|description|item|productdescription|itemdescription|productname|itemname|name|名称|产品名称|产品|描述|品名|商品名称|产品描述|项目)$/i,
 model:/^(?:model|modelno|sku|code|pn|partno|partnumber|itemcode|型号|料号|规格型号|产品型号|产品编码|货号)$/i,
 qty:/^(?:qty|quantity|数量|订单数量|采购数量|订购数量)$/i,
 unit:/^(?:unit|uom|单位|计量单位)$/i,
 unit_price:/^(?:unitprice|unitcost|price|单价|未税单价|不含税单价|价格)$/i,
 total:/^(?:total|subtotal|amount|totalamount|linetotal|totalprice|extendedprice|金额|总价|合计|小计)$/i,
 discount:/^(?:disc|discount|折扣|折扣率)$/i,tax:/^(?:tax|taxrate|vat|vatrate|税率|增值税率)$/i
};
function header(cells){
 const result={};
 for(const [i,cell] of cells.entries()){
  const title=cell.replace(currencies,'').trim().replace(unitTail,'').replace(/[\s./()_%:-]/g,'');
  const k=Object.keys(fields).find(k=>fields[k].test(title));
  if(k)result[k]=Object.hasOwn(result,k)?-1:i;
 }
 if(result.qty==null||Object.keys(result).length<2)return;
 if(result.unit_price==null||result.name==null&&result.model==null||Object.values(result).includes(-1))return null;
 const unitOf=i=>unitKey(cells[i].replace(currencies,'').trim().match(unitTail)?.[1]);
 return {...result,size:cells.length,priceUnit:unitOf(result.unit_price),qtyUnit:unitOf(result.qty)};
}
const clean=s=>String(s??'').replace(currencies,' ').trim();
const number=(s,re=price)=>clean(s).match(re)?.[1].replaceAll(',','');
const units=s=>{const [a,b='']=s.split('.');return BigInt(a+b.padEnd(6,'0'));};
const cents=n=>(n/100n)+'.'+String(n%100n).padStart(2,'0');
function calculate({qty,unit_price,discount,tax}){
 const gross=(units(qty)*units(unit_price)+5000000000n)/10000000000n;
 const rate=(amount,p)=>(amount*units(p)+50000000n)/100000000n;
 const net=gross-rate(gross,discount);
 return net+rate(net,tax);
}
function candidate(line,cells,cols){
 if(reject.test(line)||totalRow.test(line))return;
 let name,qty,unit_price,total,measure,tax='0',discount='0';
 if(cols&&cells.length>1){
  if(cells.length!==cols.size)return;
  name=[cells[cols.model],cells[cols.name]].filter(Boolean).join(' · ');
  const measures=new Set([cols.qtyUnit,cols.priceUnit,unitKey(cells[cols.unit]),unitKey(clean(cells[cols.qty]).match(quantity)?.[2])].filter(Boolean));
  if(measures.size>1)return;
  measure=[...measures][0];
  qty=number(cells[cols.qty],quantity);unit_price=number(cells[cols.unit_price]);total=cells[cols.total];
  const rate=k=>{
   const value=cells[cols[k]]?.trim()||'0';
   if(!/^(?:0(?:\.0+)?|\d{1,3}(?:\.\d{1,6})?%)$/.test(value))return;
   return value.replace('%','');
  };
  discount=rate('discount');tax=rate('tax');
 }else{
  if(!codes(line).length&&!/(?:unit\s*(?:price|cost)|单价|@)/i.test(line))return;
  if(/[%]|折扣|税|\b(?:discount|VAT|tax|amount|total)\b/i.test(line))return;
  const m=inline.exec(clean(line).replace(/\s+/g,' '));
  if(!m||anotherQuantity.test(m[1]))return;
  name=m[1].replace(/^\d{1,3}[.)、]?\s+(?=[a-zA-Z\u3400-\u9fff])/,'');
  qty=number(m[2]);unit_price=number(m[4]);total=m[5];measure=unitKey(m[3]);
 }
 if(name&&measure&&measure!=='pcs')name+=' ('+measure+')';
 if(!name||name.length>200||!/[a-zA-Z0-9\u3400-\u9fff]/.test(name)||/^[=+@]/.test(name)||
    !qty||!unit_price||!discount||!tax||+qty<=0||+unit_price<=0||+discount>100||+tax>100)return;
 const item={name,qty,unit_price,tax,discount},amount=calculate(item);
 if(total&&(!number(total)||units(number(total))!==amount*10000n))return;
 return {item,amount};
}
export function parseQuote(text,source){
 const items=[],facts=[],warnings=[],totals=[],types=new Set(),found=new Set();
 const lines=String(text||'').normalize('NFKC').split(/\r?\n/);
 let cols,numberId='',total='',sum=0n,valid_until='';
 for(const [i,raw] of lines.slice(0,2000).entries()){
  if(raw.length>1800){warnings.push('过长行已略过。');continue;}
  const line=raw.trim();if(!line)continue;
  const cells=(raw.includes('|')&&!raw.includes('\t')?raw.trim().replace(/^\||\|$/g,'').split('|'):raw.split('\t')).map(c=>c.trim());
  const heading=header(cells);
  if(heading!==undefined){
   cols=heading;
   if(!heading)warnings.push('表头存在重复列或缺少产品名称，未按列匹配。');
   for(const k of codes(line))found.add(k);
   continue;
  }
  const doc=line.match(/(?:^|\s)(purchase\s+order|pro[ -]?forma\s+invoice|PO|PI|采购订单|形式发票)(?:\s*(?:no\.?|number|编号|#|[:：]))?\s*[:#]?\s*([A-Z0-9][A-Z0-9._/-]{2,49})?(?:\s|$)/i);
  if(doc){
   types.add(/^(purchase|po$|采购)/i.test(doc[1])?'po':'pi');
   if(doc[2])numberId=doc[2];
  }
  const date=line.match(/(?:valid\s*(?:until|through|to)|有效期?至)\s*:?\s*(\d{4}[./年-]\d\d[./月-]\d\d)\b/i)?.[1].replace(/[./年月]/g,'-');
  if(date&&Number.isFinite(Date.parse(date))&&new Date(date).toISOString().slice(0,10)===date)valid_until=date;
  const mark='第 '+(i+1)+' 行',amount=totalRow.test(line)&&number(line.replace(totalRow,''));
  if(amount)total=amount;
  const parsed=cols===null?null:candidate(line,cells,cols);
  if(parsed){
   if(items.length>=100){warnings.push('只保留前 100 条候选，请拆分文件。');break;}
   items.push({...parsed.item,source:mark});totals.push(cents(parsed.amount));sum+=parsed.amount;
  }else{
   if(facts.length<32)facts.push(mark+' · '+line.slice(0,260));
   if(cols&&cells.length>1&&!amount&&!reject.test(line)&&/\d/.test(line))warnings.push('存在列错位、金额不符或信息不完整的行，已保留为线索，请核对原件。');
  }
  if(parsed||totalRow.test(line)||/\bcurrency\b|币种|^(USD|CNY|EUR|GBP|JPY|CAD|AUD)$/i.test(line))
   for(const k of codes(line))found.add(k);
 }
 let currency=[...found][0]||'';
 if(found.size>1){items.length=0;warnings.push('有多种币种或币种符号混用，请按币种拆分后再核对。');}
 if(found.size!==1||!['USD','EUR','CNY','GBP','CAD','AUD','JPY'].includes(currency)){
  currency='';warnings.push('请手动确认币种，未进行货币换算。');
 }
 if(lines.length>2000)warnings.push('仅检查前 2,000 行，请拆分原件。');
 if(items.length>new Set(items.map(i=>i.name.toLowerCase())).size)warnings.push('检测到同名项目或阶梯价，请只选择对应的数量档。');
 if(!items.length)warnings.push('无法可靠配对产品、数量与单价。请核对原件，粘贴带表头的明细或手工录入。');
 const document=types.size?{kind:types.size>1?'ambiguous':[...types][0],number:numberId,total,
  line_totals:totals,calculated_total:items.length?cents(sum):'',warnings:[],evidence:facts.slice(0,10)}:null;
 if(document&&total&&items.length&&units(total)!==sum*10000n)document.warnings.push('单据总额与识别明细不一致，请核对运费、折扣、税额和漏行。');
 return {source,items,currency,warnings:[...new Set(warnings)],facts,valid_until,document};
}
