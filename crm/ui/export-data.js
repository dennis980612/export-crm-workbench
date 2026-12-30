// The export is a new, public-only projection. Never copy the CRM row or an item wholesale.
var {exportQuoteData,exportQuantities}=(()=>{
  const brands={orbit:'ORBIT',meadow:'Meadow'};
  const status={draft:'DRAFT',sent:'ISSUED',accepted:'ACCEPTED',declined:'DECLINED'};
  const units={
    USD:['US Dollar','US Dollars','Cent','Cents'],
    EUR:['Euro','Euros','Cent','Cents'],
    CNY:['Chinese Yuan','Chinese Yuan','Fen','Fen'],
    GBP:['Pound Sterling','Pounds Sterling','Penny','Pence'],
    CAD:['Canadian Dollar','Canadian Dollars','Cent','Cents'],
    AUD:['Australian Dollar','Australian Dollars','Cent','Cents'],
    JPY:['Japanese Yen','Japanese Yen','Sen','Sen']
  };
  const small='Zero One Two Three Four Five Six Seven Eight Nine Ten Eleven Twelve Thirteen Fourteen Fifteen Sixteen Seventeen Eighteen Nineteen'.split(' ');
  const tens='- - Twenty Thirty Forty Fifty Sixty Seventy Eighty Ninety'.split(' ');
  const scales=' Thousand Million Billion Trillion Quadrillion Quintillion Sextillion Septillion Octillion Nonillion Decillion'.split(' ');
  function words(value){
    if(!value)return small[0];
    const parts=[];
    for(let i=0;value;i++,value/=1000n){
      const group=Number(value%1000n),rest=group%100;
      if(!group)continue;
      if(i>=scales.length)throw Error('金额过大，无法生成金额英文。');
      const hundreds=group>=100?small[Math.floor(group/100)]+' Hundred':'';
      const suffix=rest<20?small[rest]:tens[Math.floor(rest/10)]+(rest%10?'-'+small[rest%10]:'');
      parts.unshift([hundreds,rest&&suffix,scales[i]].filter(Boolean).join(' '));
    }
    return parts.join(' ');
  }
  function amountWords(cents,code){
    const [one,many,minor,minors]=units[code],major=cents/100n,fraction=cents%100n;
    return words(major)+' '+(major===1n?one:many)+(fraction?' and '+words(fraction)+' '+(fraction===1n?minor:minors):'')+' Only.';
  }
  function text(value){
    if(value==null)return '';
    if(typeof value!=='string'||value.includes('\0'))throw Error('导出信息格式有误，请核对。');
    return value.trim();
  }
  function decimal(value,title){
    const input=text(value);
    if(!/^(?:\d{1,12}(?:\.\d{1,6})?|\.\d{1,6})$/.test(input))throw Error(title+'须为非负数，最多 12 位整数和 6 位小数。');
    const [whole,part='']=input.split('.');
    return BigInt(whole+part.padEnd(6,'0'));
  }
  function format(value,places=0){
    const fraction=String(value%1000000n).padStart(6,'0').replace(/0+$/,'').padEnd(places,'0');
    return String(value/1000000n)+(fraction?'.'+fraction:'');
  }
  function exportQuantities(items){
    const groups=new Map();
    for(const item of items){
      const unit=text(item.unit)||'pcs';
      const qty=decimal(item.qty,'数量');
      if(!qty)throw Error('数量必须大于零。');
      groups.set(unit,(groups.get(unit)||0n)+qty);
    }
    return Array.from(groups,([unit,total])=>format(total)+' '+unit).join(' / ');
  }
  function exportQuoteData(q,c,site,{draft=false}={}){
    if(!Object.hasOwn(brands,site)||q?.site!==site||c?.site!==site)throw Error('报价与客户的品牌不一致，请刷新并核对。');
    if(!Array.isArray(q.items)||!q.items.length)throw Error('请先添加报价明细。');
    if(!Object.hasOwn(units,q.currency)||typeof q.currency!=='string')throw Error('请核对报价币种。');
    const buyerName=text(c.company)||text(c.name);
    if(!buyerName)throw Error('请核对客户名称。');
    if(!draft&&(!text(q.number)||!Number.isSafeInteger(q.revision)||q.revision<1||!Object.hasOwn(status,q.status)))
      throw Error('缺少有效的报价编号、版本或状态，请刷新核对。');
    const flags=draft?'DRAFT':[q.is_latest===false&&'SUPERSEDED',q.expired&&'EXPIRED',status[q.status]].filter(Boolean).join(' / ');
    const money=(stored,cents,title)=>{
      const amount=String(cents/100n)+'.'+String(cents%100n).padStart(2,'0');
      if((!draft||stored!==undefined)&&amount!==stored)throw Error(title+'与明细不一致，请刷新报价后核对。');
      return amount;
    };
    let net=0n,taxTotal=0n;
    const items=q.items.map((row,i)=>{
      const prefix='第 '+(i+1)+' 项';
      const name=text(row?.name);
      if(!name)throw Error('请填写'+prefix+'名称。');
      const qty=decimal(row.qty,prefix+'数量'),price=decimal(row.unit_price,prefix+'单价');
      const off=decimal(row.discount??'0',prefix+'折扣'),tax=decimal(row.tax??'0',prefix+'税率');
      if(!qty||off>100000000n||tax>100000000n)throw Error(prefix+'数量须大于零，折扣和税率须在 0 至 100 之间。');
      // Match model.mjs: round gross, discount, and tax independently to cents.
      const gross=(qty*price+5000000000n)/10000000000n;
      const base=gross-(gross*off+50000000n)/100000000n;
      const fee=(base*tax+50000000n)/100000000n;
      net+=base;taxTotal+=fee;
      return {name,description:'',qty:format(qty),unit:'pcs',unit_price:format(price,2),
        discount:format(off),tax:format(tax),total:money(row.total,base+fee,prefix+'金额')};
    });
    return {site,brand:brands[site],number:draft?'':q.number.trim(),revision:draft?0:q.revision,flags,
      issued_on:text(q.issued_on)||text(q.created).slice(0,10),valid_until:text(q.valid_until),currency:q.currency,
      terms:text(q.terms),buyerName,buyerContact:text(c.name),buyerEmail:text(c.email),buyerPhone:text(c.phone),
      buyerAddress:text(c.country),items,net:money(q.net,net,'未税金额'),tax_amount:money(q.tax_amount,taxTotal,'税额'),
      total:money(q.total,net+taxTotal,'含税总额'),words:amountWords(net+taxTotal,q.currency)};
  }
  return {exportQuoteData,exportQuantities};
})();
