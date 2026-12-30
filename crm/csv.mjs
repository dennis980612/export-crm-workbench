// Same column order and labels as the desktop CRM's crm_csv.py.
import registry from '../core/brands.json' with {type:'json'};
const brands={orbit:registry.orbit.name,meadow:registry.meadow.name};
const customer={name:'联系人',company:'公司',email:'邮箱',phone:'电话',country:'国家',note:'客户备注',grade:'客户等级'};
const deal={title:'询盘标题',stage:'阶段',source:'来源',next_step:'下一步',due:'跟进日期',note:'询盘备注'};
const specs={
  orbit:{coding:'规格',pins:'型号',wiring:'材质',length:'尺寸',qty:'数量'},
  meadow:{drawing:'图纸',alloy:'材料',finish:'表面处理',first_qty:'首单数量',annual_qty:'年用量'}
};
const stages={new:'新询盘',waiting:'待补资料',review:'评审中',quoted:'已报价',sample:'打样中',won:'成交',lost:'关闭'};
const sources={manual:'手工登记',mail:'邮件',web:'网站',whatsapp:'WhatsApp',other:'其他'};
const channels={email:'邮件',phone:'电话',whatsapp:'WhatsApp',note:'内部记录'};
const status={draft:'草稿',sent:'已发出',accepted:'已接受',declined:'已拒绝'};
const aging={ok:'正常',warning:'留意',overdue:'逾期',closed:'已结束'};
const customerHeader=['品牌',...Object.values(customer),'客户编号','客户登记时间'];
const dealMeta=['客户编号','询盘编号','阶段开始','阶段提醒','询盘登记时间'];
const projectHeader=['品牌','客户编号','联系人','公司','邮箱','询盘编号','询盘标题'];
const template=columns=>['品牌',...Object.values(customer),...Object.values(deal),...Object.values(columns)];
export function validField(label){
 return !/^(?:site|brand)$|^[=@+-]/i.test(label)&&![...template({}),...customerHeader,...dealMeta].includes(label);
}
function columnsFor(site,profile){
 return Object.fromEntries(Object.entries(specs[site]).map(([k,label],i)=>[k,profile?.fields?.[i]||label]));
}
const code=(options,value,fallback)=>Object.keys(options).find(k=>options[k]===value)||value.toLowerCase()||fallback;
const fields=(columns,row)=>Object.fromEntries(Object.entries(columns).map(([k,label])=>[k,row[label]??'']));
const values=(columns,row)=>Object.keys(columns).map(key=>row[key]??'');
function guard(ok,message){
  if(!ok)throw Object.assign(new Error(message),{publicStatus:400});
}
function brandFor(site){
  guard(typeof site==='string'&&Object.hasOwn(brands,site),'请选择 Orbit 或 Meadow。');
  return brands[site];
}

// A field can contain line breaks only inside quotes. Consume the terminator
// with the field so malformed closing quotes cannot silently shift columns.
function* readRows(text,maxColumns){
  const token=/(?:"((?:[^"]|"")*)"|([^",\r\n][^,\r\n]*|))(,|\r\n?|\n|$)/y;
  let line=1,records=0;
  while(token.lastIndex<text.length){
    // Count logical records before skipping empties, so blank padding cannot
    // bypass the import limit. Quoted multiline cells still count just once.
    guard(++records<=1001,'一次最多导入 1000 行，请拆分 CSV 文件。');
    const cells=[];
    let end;
    do{
      const match=token.exec(text);
      guard(match,`第 ${line} 行引号格式不正确。`);
      guard(cells.length<maxColumns,`第 ${line} 行列数过多。`);
      const raw=match[1]??match[2];
      guard(raw.length<=131072,`第 ${line} 行字段过长。`);
      if(match[1]!==undefined)line+=(raw.match(/\r\n?|\n/g)||[]).length;
      cells.push((match[1]===undefined?raw:raw.replaceAll('""','"')).trim());
      end=match[3];
    }while(end===',');
    if(cells.length>1||cells[0])yield {cells,line};
    line++;
  }
}

export function parseCRMCSV(site,bytes,profile){
  const brand=profile?.name||brandFor(site),columnsSpec=columnsFor(site,profile);
  guard(bytes instanceof Uint8Array&&bytes.byteLength<=3*1024*1024,'请上传不超过 3 MiB 的 CSV 文件。');
  let text;
  try{text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);}
  catch{guard(false,'请使用 UTF-8 编码并检查 CSV 格式。');}
  guard(!text.includes('\0'),'请检查 CSV 文件和 UTF-8 编码。');
  const dealHeader=[...template(columnsSpec),...dealMeta];
  const allowed=new Set([...dealHeader,...customerHeader]);
  const rows=readRows(text,allowed.size);
  // Old spreadsheets may use the original five headings. Custom headings always win.
  const aliases=site==='orbit'?['编码','针数','接线要求','线长','数量']:['图纸或保密协议状态','合金','表面处理','首单数量','年用量'];
  const columns=(rows.next().value?.cells||[]).map(v=>{
    if(/^(site|brand)$/i.test(v))return '品牌';
    const i=aliases.indexOf(v);
    return !profile?.fields&&i>=0?Object.values(columnsSpec)[i]:v;
  });
  const keys=new Set(columns);
  guard(keys.size===columns.length&&['品牌','联系人','邮箱'].every(k=>keys.has(k))&&columns.every(k=>allowed.has(k)),
    `请使用 ${brand} 模板，必须包含品牌、联系人、邮箱，列名不可重复。`);
  // Only reverse the extra apostrophe on recognized exports, including pre-grade headers.
  keys.add('客户等级');
  const exported=[customerHeader,dealHeader].some(h=>h.length===keys.size&&h.every(k=>keys.has(k)));
  const result=[];
  for(const {cells,line} of rows){
    guard(cells.length===columns.length,`第 ${line} 行与表头列数不符。`);
    if(!cells.some(Boolean))continue;
    const row=Object.fromEntries(columns.map((k,i)=>{
      const v=cells[i];
      return [k,exported&&/^'+[=@+-]/.test(v)?v.slice(1):v];
    }));
    guard([site,registry[site].host,brand.toLowerCase()].includes(row['品牌'].toLowerCase()),`第 ${line} 行品牌须为 ${brand}，整批未导入。`);
    const c=fields(customer,row);
    guard(c.name&&c.email,`第 ${line} 行须填写联系人和邮箱。`);
    c.email=c.email.toLowerCase();
    c.grade=c.grade==='未分级'?'':c.grade.toUpperCase();
    const d=row['询盘标题']?fields(deal,row):null;
    if(d){
      d.stage=code(stages,d.stage,'new');
      d.source=code(sources,d.source,'manual');
      d.specs=fields(columnsSpec,row);
    }
    result.push({customer:c,deal:d});
  }
  guard(result.length,'表格中没有可导入的客户或询盘。');
  return result;
}

export function exportCRMCSV(site,resource,records,profile){
  const brand=profile?.name||brandFor(site),columnsSpec=columnsFor(site,profile);
  const reversible=['customers','deals','due'].includes(resource);
  const cell=value=>{
    let v=String(value??'');
    if(/^\s*[=@+-]/.test(v)||(reversible&&/^'+[=@+-]/.test(v)))v="'"+v;
    return /[",\r\n]/.test(v)?'"'+v.replaceAll('"','""')+'"':v;
  };
  const lines=[];
  const write=row=>lines.push(row.map(cell).join(','));
  const scoped=key=>(records[key]||[]).filter(r=>r.site===site);
  if(resource==='template')write(template(columnsSpec));
  else{
    guard(['customers','deals','contacts','due','logs','quotes'].includes(resource),'请选择可导出的 CRM 表格。');
    const customers=new Map(scoped('customers').map(c=>[c.id,c]));
    if(resource!=='customers')for(const c of records.recordTrash?.customer||[]){
      if(c.site===site)customers.set(c.id,c);
    }
    const deals=new Map(scoped('deals').map(d=>[d.id,d]));
    if(resource==='customers'){
      write(customerHeader);
      for(const c of customers.values())write([brand,...values(customer,c),c.id,c.created]);
    }else if(resource==='contacts'){
      const roles={procurement:'采购',technical:'技术',finance:'财务',decision:'决策',logistics:'物流',other:'其他'};
      write(['品牌','询盘编号','询盘标题','阶段','客户编号','联系人','公司','邮箱','电话','单内角色','主联系人']);
      for(const d of deals.values())for(const p of d.contacts||[{customer_id:d.customer_id,role:'other'}]){
        const c=customers.get(p.customer_id);
        guard(c,'询盘缺少关联客户，请刷新后重试。');
        write([brand,d.id,d.title,stages[d.stage],c.id,c.name,c.company,c.email,c.phone,
          roles[p.role],c.id===d.customer_id?'是':'否']);
      }
    }else if(resource==='deals'||resource==='due'){
      write([...template(columnsSpec),...dealMeta]);
      let projects=[...deals.values()];
      if(resource==='due'){
        const today=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
        projects=projects.filter(d=>!['won','lost'].includes(d.stage)&&d.due&&d.due<=today)
          .sort((a,b)=>a.due.localeCompare(b.due));
      }
      for(const d of projects){
        const c=customers.get(d.customer_id);
        guard(c,'询盘缺少关联客户，请刷新后重试。');
        write([brand,...values(customer,c),d.title,stages[d.stage],sources[d.source],d.next_step,d.due,d.note,
          ...values(columnsSpec,d.specs),c.id,d.id,d.stage_since,aging[d.aging],d.created]);
      }
    }else{
      write([...projectHeader,...(resource==='logs'?['跟进编号','登记时间','方式','跟进内容','下一步','跟进日期']:
        ['报价记录编号','报价单号','版本','最新版本','登记时间','状态','有效期至','已过期','币种','行号','项目','数量','单价','折扣 %','税率 %','行含税金额','整单未税净额','整单税额','整单总额','条款','内部备注'])]);
      for(const r of scoped(resource)){
        const d=deals.get(r.deal_id),c=customers.get(d?.customer_id);
        guard(d&&c,'记录缺少关联询盘或客户，请刷新后重试。');
        const ref=[brand,c.id,c.name,c.company,c.email,d.id,d.title];
        if(resource==='logs')write([...ref,r.id,r.created,channels[r.channel],r.text,r.next_step,r.due]);
        else r.items.forEach((item,i)=>write([...ref,r.id,r.number,r.revision,r.is_latest?'是':'否',r.created,
          status[r.status],r.valid_until,r.expired?'是':'否',r.currency,i+1,item.name,item.qty,item.unit_price,
          item.discount,item.tax,item.total,r.net,r.tax_amount,r.total,r.terms,r.note]));
      }
    }
  }
  return '\ufeff'+lines.join('\r\n')+'\r\n';
}
