// Same records and BottleCRM rounding rules as the Windows CRM (see bottle_rules.py).
const tables={customer:'crm_customers',deal:'crm_deals',log:'crm_logs',quote:'crm_quotes',cost:'crm_costs',supplier:'crm_suppliers'};
const visible={...tables,customer:'crm_active_customers',deal:'crm_active_deals',quote:'crm_visible_quotes',log:'crm_active_logs'};
const currencies=['USD','EUR','CNY','GBP','CAD','AUD','JPY'];
const specs={orbit:['coding','pins','wiring','length','qty'],meadow:['drawing','alloy','finish','first_qty','annual_qty']};
const days={new:14,waiting:14,review:14,quoted:10,sample:10,won:0,lost:0};
const roles=['procurement','technical','finance','decision','logistics','other'];
const transitions={draft:['sent'],sent:['accepted','declined'],accepted:[],declined:[]};
const stamp=()=>new Date(Date.now()+8*3600000).toISOString().slice(0,19).replace('T',' ');
const record=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const conflict='此品牌的记录已更新，请刷新页面后核对，勿重复提交。';
function check(valid,message,status=400){
 if(!valid)throw Object.assign(new Error(message),{publicStatus:status});
}
function brand(site){
 check(site==='orbit'||site==='meadow','请选择 Orbit 或 Meadow。');
}
function text(row,key,label,limit=255,required=false){
 const input=row[key]===undefined?'':row[key];
 check(typeof input==='string'&&!input.includes('\0')&&[...input.trim()].length<=limit,label+'须为不超过 '+limit+' 个字的文本。');
 const value=input.trim();
 check(!required||value,'请填写'+label+'。');
 return value;
}
function date(value){
 check(typeof value==='string'&&/^\d{4}-\d\d-\d\d$/.test(value)&&!value.startsWith('0000')&&
   Number.isFinite(Date.parse(value))&&new Date(value).toISOString().slice(0,10)===value,'请填写有效日期，格式为 YYYY-MM-DD。');
 return value;
}
function follow(row,required=false){
 const next_step=text(row,'next_step','下一步',500);
 const due=row.due===undefined||row.due===''?'':date(row.due);
 check((!required||next_step)&&!!next_step===!!due,'请同时填写下一步和跟进日期。');
 return {next_step,due};
}
function customer(row,previous){
 const email=text(row,'email','邮箱').toLowerCase();
 check(!email||/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email),'请填写有效的邮箱地址。');
 const grade=row.grade===undefined?previous?.grade||'':row.grade;
 check(['','A','B','C'].includes(grade),'客户等级仅可选 A、B、C 或未分级。');
 return {name:text(row,'name','联系人',255,true),company:text(row,'company','公司'),email,grade,
   phone:text(row,'phone','电话',100),country:text(row,'country','国家',100),note:text(row,'note','备注',5000)};
}
function deal(site,row,today,previous){
 const {stage}=row,source=row.source||'manual',fields=row.specs===undefined?{}:row.specs;
 check(typeof stage==='string'&&Object.hasOwn(days,stage),'请选择有效的询盘阶段。');
 check(['mail','web','whatsapp','manual','other'].includes(source),'请选择有效的询盘来源。');
 check(record(fields)&&Object.keys(fields).every(k=>specs[site].includes(k)),'请使用所属品牌的规格字段。');
 const values={};
 for(const key of Object.keys(fields))values[key]=text(fields,key,'规格');
 return {title:text(row,'title','询盘标题',255,true),stage,source,note:text(row,'note','备注',5000),
   stage_since:previous?.stage===stage?previous.stage_since:today,specs:JSON.stringify(values),
   ...follow(row,days[stage]>0&&!(previous?.stage===stage&&!previous.due&&!previous.next_step))};
}

async function dealContacts(db,site,primary,contacts,previous){
 check(Array.isArray(contacts)&&contacts.length,'询盘必须包含主联系人。');
 const seen=new Set();
 const list=contacts.map(item=>{
   check(record(item)&&Number.isSafeInteger(item.customer_id)&&item.customer_id>0,'请选择有效的联系人。');
   const {customer_id,role='other'}=item;
   check(!seen.has(customer_id),'同一询盘内不能重复添加联系人。');
   check(roles.includes(role),'请选择有效的联系人角色。');
   seen.add(customer_id);
   return {customer_id,role};
 });
 check(seen.has(primary),'主联系人必须在联系人列表中。');
 const json=JSON.stringify(list);
 // An archived person may stay on the same inquiry, but cannot be added to a different one.
 const valid=await db.prepare("SELECT count(*) AS n FROM json_each(?) j JOIN crm_customers c ON c.id=json_extract(j.value,'$.customer_id') AND c.site=? "+
   "WHERE c.id IN (SELECT id FROM crm_active_customers WHERE site=c.site) OR c.id=? OR "+
   "(c.id<>? AND EXISTS (SELECT 1 FROM crm_deal_contacts p WHERE p.site=c.site AND p.deal_id=? AND p.customer_id=c.id))")
   .bind(json,site,previous?.customer_id??null,primary,previous?.id??null).first();
 check(valid.n===list.length,'存在不属于当前品牌的联系人，请刷新后核对。');
 return json;
}

// Six decimal places in inputs, integer cents after each of gross, discount and tax.
function decimal(value){
 check(typeof value==='string'&&/^(?:[0-9]{1,12}(?:\.[0-9]{1,6})?|\.[0-9]{1,6})$/.test(value),'请填写非负十进制数，最多 12 位整数和 6 位小数。');
 const [whole,frac]=value.split('.');
 return BigInt(whole||'0').toString()+(frac?'.'+frac:'');
}
function units(value){
 const [whole,frac='']=value.split('.');
 return BigInt(whole+frac.padEnd(6,'0'));
}
const round=(n,d)=>(n+d/2n)/d;
const money=cents=>(cents/100n)+'.'+String(cents%100n).padStart(2,'0');
// Store internal costs separately, in the same revision-guarded transaction as the quote.
function supplierData(input,previous){
 const row={currency:'CNY',...previous,...input};
 const name=text(row,'name','供应商名称',255,true);
 const email=text(row,'email','邮箱').toLowerCase();
 check(!email||/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email),'请填写有效的邮箱地址。');
 check(currencies.includes(row.currency),'请核对供应商币种。');
 const active=input.active===undefined?previous?.active!==0:input.active;
 check(typeof active==='boolean','请核对供应商状态。');
 return {name,name_key:name.normalize('NFKC').toLowerCase().replace(/\s+/g,' '),email,
   phone:text(row,'phone','电话',100),contact:text(row,'contact','联系人'),note:text(row,'note','备注',5000),currency:row.currency,active:+active};
}
function asSupplier({id,site,name,contact,email,phone,currency,note,active}){
 return {id,site,name,contact,email,phone,currency,note,active:!!active};
}
function fxRate(value,same){
 if(same&&value===undefined)return '1';
 check(typeof value==='string'&&/^(?:[0-9]{1,12}(?:\.[0-9]{1,8})?|\.[0-9]{1,8})$/.test(value)&&Number(value)>0,'请填写正汇率，最多 12 位整数和 8 位小数。');
 check(!same||Number(value)===1,'同币种汇率必须为 1。');
 return same?'1':value.startsWith('.')?'0'+value:value;
}
async function costChanges(db,site,quoteId,items,costs,currency){
 const count=JSON.parse(items).length,seen=new Set(),values=[],clear=[];
 check(Array.isArray(costs)&&costs.length&&costs.length<=count,'请核对需要保存的成本行。');
 const prior=quoteId?(await db.prepare('SELECT * FROM crm_cost_terms WHERE site=? AND quote_id=?').bind(site,quoteId).all()).results:[];
 const terms=new Map(prior.map(r=>[r.line_index,r]));
 const active=new Set((await db.prepare('SELECT id FROM crm_suppliers WHERE site=? AND active=1').bind(site).all()).results.map(s=>s.id));
 for(const row of costs){
   const i=row?.line_index;
   check(Number.isSafeInteger(i)&&i>=0&&i<count&&!seen.has(i),'请核对报价项目。');
   seen.add(i);
   if(row.clear===true){
     check(quoteId!=null&&row.unit_cost===undefined,'请核对清除成本的行。');
     clear.push(i);
     continue;
   }
   const margin=decimal(row.target_margin??'0');
   check(units(margin)<100000000n,'目标毛利率必须小于 100%。');
   const old=terms.get(i),code=row.cost_currency??old?.cost_currency??currency;
   check(currencies.includes(code),'请核对成本币种。');
   check(row.cost_currency!==undefined||!old||old.cost_currency===currency,'此成本使用外币，请刷新并填写成本币种与汇率。',409);
   const rate=fxRate(row.fx_rate,code===currency);
   const supplier=row.supplier_id===undefined?old?.supplier_id??null:row.supplier_id;
   check(supplier===null||Number.isSafeInteger(supplier)&&supplier>0&&(active.has(supplier)||old?.supplier_id===supplier),'供应商已停用或不属于此品牌。');
   values.push([i,decimal(row.unit_cost),decimal(row.extra_cost??'0'),margin,code,rate,supplier]);
 }
 const changes=[];
 if(clear.length)changes.push(db.prepare('DELETE FROM crm_costs WHERE site=? AND quote_id=? AND line_index IN (SELECT value FROM json_each(?))')
   .bind(site,quoteId,JSON.stringify(clear)));
 if(values.length)changes.push(db.prepare('INSERT INTO crm_costs(site,quote_id,line_index,unit_cost,extra_cost,target_margin) '+
   "SELECT ?,coalesce(?,(SELECT MAX(id) FROM crm_quotes WHERE site=?)),json_extract(value,'$[0]'),json_extract(value,'$[1]'),json_extract(value,'$[2]'),json_extract(value,'$[3]') "+
   'FROM json_each(?) WHERE true ON CONFLICT(site,quote_id,line_index) DO UPDATE SET unit_cost=excluded.unit_cost,extra_cost=excluded.extra_cost,target_margin=excluded.target_margin')
   .bind(site,quoteId,site,JSON.stringify(values)));
 if(values.length)changes.push(db.prepare('INSERT INTO crm_cost_terms(site,quote_id,line_index,cost_currency,fx_rate,supplier_id) '+
   "SELECT ?,coalesce(?,(SELECT MAX(id) FROM crm_quotes WHERE site=?)),json_extract(value,'$[0]'),json_extract(value,'$[4]'),json_extract(value,'$[5]'),json_extract(value,'$[6]') "+
   'FROM json_each(?) WHERE true ON CONFLICT(site,quote_id,line_index) DO UPDATE SET cost_currency=excluded.cost_currency,fx_rate=excluded.fx_rate,supplier_id=excluded.supplier_id')
   .bind(site,quoteId,site,JSON.stringify(values)));
 return changes;
}
function totals(input){
 check(Array.isArray(input)&&input.length,'请添加至少一个报价项目。');
 let net=0n,taxAmount=0n;
 const items=input.map(item=>{
   check(record(item),'请核对报价明细。');
   const name=text(item,'name','报价项目名称',255,true);
   const qty=decimal(item.qty),unit_price=decimal(item.unit_price);
   const discount=decimal(item.discount===undefined?'0':item.discount),tax=decimal(item.tax===undefined?'0':item.tax);
   check(units(qty)>0n&&units(discount)<=100000000n&&units(tax)<=100000000n,'数量须大于零，折扣与税率须在 0 至 100 之间。');
   const gross=round(units(qty)*units(unit_price),10000000000n);
   const taxable=gross-round(gross*units(discount),100000000n);
   const lineTax=round(taxable*units(tax),100000000n);
   net+=taxable;
   taxAmount+=lineTax;
   return {name,qty,unit_price,discount,tax,total:money(taxable+lineTax)};
 });
 const lines=JSON.stringify(items);
 check(new TextEncoder().encode(lines).length<1900000,'报价明细过长，请拆单。');
 return {items:lines,net:money(net),tax_amount:money(taxAmount),total:money(net+taxAmount)};
}
function expired(row,today){
 return row.valid_until<today&&!['accepted','declined'].includes(row.status);
}
async function find(db,site,kind,id){
 check(Number.isSafeInteger(id)&&id>0,'请选择有效的记录。');
 const row=await db.prepare('SELECT * FROM '+visible[kind]+' WHERE site=? AND id=?').bind(site,id).first();
 check(row,'当前品牌下未找到该记录。');
 return row;
}
async function quote(db,row,today,previous){
 const {site,status,currency}=row;
 check(typeof status==='string'&&Object.hasOwn(transitions,status),'请选择有效的报价状态。');
 const base=previous||(row.revise_id!=null?await find(db,site,'quote',row.revise_id):null);
 if(base){
   const newer=await db.prepare('SELECT 1 FROM crm_quotes WHERE site=? AND number=? AND revision>? LIMIT 1')
     .bind(site,base.number,base.revision).first();
   check(!newer,'仅可操作最新版本，请刷新后重试。',409);
 }
 if(previous){
   check(Object.keys(row).length===3,'原报价只能变更状态，调整内容请创建修订版。');
   check(status===base.status||transitions[base.status].includes(status),'请按草稿、已发送、已接受或已拒绝的顺序记录报价状态。');
   check(!['sent','accepted'].includes(status)||!expired(base,today),'报价已过期，请先修订有效期。');
   return status==='sent'&&base.status==='draft'?{status,sent_on:today}:{status};
 }
 await find(db,site,'deal',row.deal_id);
 check(currencies.includes(currency),'请选择有效的报价币种。');
 let number,revision;
 if(base){
   check(base.deal_id===row.deal_id&&base.status!=='accepted','修订必须属于原询盘，已接受的报价请另开新单。');
   number=base.number;
   revision=base.revision+1;
 }else{
   const prefix=(site==='orbit'?'QA-':'QB-')+today.slice(0,7).replace('-','')+'-';
   const max=await db.prepare('SELECT MAX(CAST(substr(number,?) AS INTEGER)) AS n FROM crm_quotes WHERE site=? AND number LIKE ?')
     .bind(prefix.length+1,site,prefix+'%').first();
   number=prefix+String((max.n||0)+1).padStart(4,'0');
   revision=1;
 }
 const issued_on=date(row.issued_on??today);
 check(issued_on<=today,'报价日期不能晚于今天。');
 return {deal_id:row.deal_id,number,revision,status,currency,issued_on,sent_on:status==='sent'?issued_on:'',valid_until:date(row.valid_until),
   terms:text(row,'terms','条款',5000),note:text(row,'note','备注',5000),...totals(row.items)};
}

const version='SELECT revision FROM crm_versions WHERE site=?';
export async function crmRevision(db,site){
 brand(site);
 return (await db.prepare(version).bind(site).first()).revision;
}
export async function readCRM(db,site,withOrders=false){
 brand(site);
 // Order figures are opt-in for private CRM views and record lookup. Keep them out of quote exports.
 const financial=withOrders?[
   db.prepare("SELECT o.site,o.deal_id,o.number,o.date,o.amount,o.currency,o.rate,o.complete FROM crm_orders o "+
     "JOIN crm_active_deals d ON d.site=o.site AND d.id=o.deal_id WHERE o.site=? AND d.stage='won' ORDER BY o.date DESC,o.deal_id DESC").bind(site),
   db.prepare("SELECT e.site,e.deal_id,e.id,e.kind,e.date,e.amount,e.currency,e.rate FROM crm_entries e "+
     "JOIN crm_active_deals d ON d.site=e.site AND d.id=e.deal_id WHERE e.site=? AND d.stage='won' AND e.removed='' ORDER BY e.date DESC,e.id DESC").bind(site)
 ]:[];
 const [v,...rows]=await db.batch([db.prepare(version).bind(site),...Object.values(visible).map(t=>
   db.prepare(t==='crm_costs'?"SELECT c.*,coalesce(t.cost_currency,q.currency) cost_currency,coalesce(t.fx_rate,'1') fx_rate,t.supplier_id FROM crm_costs c JOIN crm_visible_quotes q ON q.site=c.site AND q.id=c.quote_id LEFT JOIN crm_cost_terms t USING(site,quote_id,line_index) WHERE c.site=? ORDER BY c.id DESC":
     'SELECT * FROM '+t+' WHERE site=? ORDER BY id DESC').bind(site)),
   db.prepare('SELECT deal_id,customer_id,role FROM crm_deal_contacts WHERE site=? ORDER BY deal_id,customer_id').bind(site),
   db.prepare('SELECT deal_id,thread_id FROM crm_deal_threads WHERE site=?').bind(site),
   db.prepare('SELECT customer_id,due,next_step,last_followed FROM crm_customer_reminders WHERE site=?').bind(site),
   db.prepare('SELECT d.id,d.title,d.customer_id,d.stage,t.removed FROM crm_deal_trash t JOIN crm_deals d ON d.site=t.site AND d.id=t.deal_id WHERE t.site=? ORDER BY t.removed DESC,d.id DESC').bind(site),
   db.prepare("SELECT c.id,c.site,c.name,c.company,c.email,c.phone,c.grade,c.country,r.removed FROM crm_record_trash r JOIN crm_customers c ON c.site=r.site AND c.id=r.record_id WHERE r.site=? AND r.kind='customer' ORDER BY r.removed DESC,c.id DESC").bind(site),
   db.prepare("SELECT q.id,q.deal_id,q.number,q.revision,d.title,r.removed FROM crm_record_trash r JOIN crm_active_quotes q ON q.site=r.site AND q.id=r.record_id JOIN crm_deals d ON d.site=q.site AND d.id=q.deal_id WHERE r.site=? AND r.kind='quote' ORDER BY r.removed DESC,q.id DESC").bind(site),
   db.prepare("SELECT l.id,l.deal_id,l.created,substr(l.text,1,150) text,d.title,r.removed FROM crm_record_trash r JOIN crm_logs l ON l.site=r.site AND l.id=r.record_id JOIN crm_active_deals d ON d.site=l.site AND d.id=l.deal_id WHERE r.site=? AND r.kind='log' ORDER BY r.removed DESC,l.id DESC").bind(site),
   ...financial]);
 const [customers,deals,logs,quotes,costs,suppliers,links,threads,reminders,trash,people,versions,notes,orders,entries]=rows.map(r=>r.results);
 if(withOrders){
   const byOrder=new Map();
   for(const o of orders){
     o.complete=!!o.complete;
     o.entries=[];
     byOrder.set(o.deal_id,o.entries);
   }
   for(const e of entries)byOrder.get(e.deal_id)?.push(e);
 }
 const recordTrash={customer:people.map(c=>({...c,archived:true})),quote:versions,log:notes};
 const locked=new Set(versions.map(q=>q.deal_id));
 const follows=new Map(reminders.map(r=>[r.customer_id,r]));
 for(const c of customers){
   const r=follows.get(c.id);
   c.due=r?.due||'';c.next_step=r?.next_step||'';c.last_followed=r?.last_followed||'';
 }
 const threadByDeal=new Map(threads.map(t=>[t.deal_id,t.thread_id]));
 const contacts=new Map();
 for(const {deal_id,customer_id,role} of links){
   if(!contacts.has(deal_id))contacts.set(deal_id,[]);
   contacts.get(deal_id).push({customer_id,role});
 }
 const today=stamp().slice(0,10);
 for(const d of deals){
   if(locked.has(d.id))d.has_quotes=true;
   const age=(Date.parse(today)-Date.parse(d.stage_since))/86400000;
   const target=days[d.stage];
   d.aging=!target?'closed':age>=Math.ceil(target*1.5)?'overdue':age>=target?'warning':'ok';
   d.specs=JSON.parse(d.specs);
   const people=contacts.get(d.id)||[];
   const primary=people.find(c=>c.customer_id===d.customer_id)||{customer_id:d.customer_id,role:'other'};
   d.contacts=[primary,...people.filter(c=>c!==primary)];
   d.thread_id=threadByDeal.get(d.id)||'';
 }
 // Recycling a later revision must not reactivate an expired offer or its reminder.
 const latest=new Map();
 for(const q of [...quotes,...versions])latest.set(q.number,Math.max(latest.get(q.number)||0,q.revision));
 for(const q of quotes){
   q.items=JSON.parse(q.items);
   q.is_latest=latest.get(q.number)===q.revision;
   q.expired=expired(q,today);
 }
 return {customers,deals,logs,quotes,costs,trash,recordTrash,...withOrders&&{orders},suppliers:suppliers.map(asSupplier),revision:v.results[0].revision};
}

export async function commit(db,site,expected,changes){
 // A stale writer trips the CHECK before the first mutation. D1 rolls back the whole batch.
 const bump=db.prepare('UPDATE crm_versions SET revision=CASE WHEN revision=? THEN revision+1 ELSE -1 END WHERE site=?')
   .bind(expected,site);
 try{
   return await db.batch([bump,...changes]);
 }catch(err){
   if(/crm_revision_match/.test(err.message)||await crmRevision(db,site)!==expected)check(false,conflict,409);
   if(/crm_customers\.site, crm_customers\.email/.test(err.message))check(false,'此品牌内已有该邮箱的客户，请选择已有客户。若已删除，请先在 CRM 回收站恢复。');
   if(/crm_suppliers\.site, crm_suppliers\.name_key/.test(err.message))check(false,'此品牌内已有同名供应商，请检查已停用的名单。');
   if(/crm_deal_threads\.site, crm_deal_threads\.thread_id/.test(err.message))check(false,'此邮件会话已关联其他询盘，请先在原询盘解除关联。');
   throw err;
 }
}

// The selected message, participant and optional new customer must succeed as one operation.
export async function saveMailCRM(db,site,input,source,known,target){
 const {mode,revision}=input;
 const {email,mid}=source;
 const created=stamp(),changes=[];
 if(!known){
   const fields=customer({name:input.name,company:input.company,email,phone:input.phone,country:input.country});
   changes.push(db.prepare('INSERT INTO crm_customers(site,created,name,company,email,phone,country,grade,note) VALUES(?,?,?,?,?,?,?,?,?) RETURNING id')
     .bind(site,created,fields.name,fields.company,email,fields.phone,fields.country,'',''));
 }
 if(mode==='customer'){
   if(known)return {customer_id:known.id,existing:true};
   const result=await commit(db,site,revision,changes);
   return {customer_id:result[1].results[0].id};
 }
 const role=input.role||'other';
 check(roles.includes(role),'请选择有效的联系人职责。');
 if(mode==='new'){
   const d=deal(site,{title:input.title,stage:'new',source:'mail',next_step:input.next_step,due:input.due,note:input.note},created.slice(0,10));
   changes.push(db.prepare('INSERT INTO crm_deals(site,created,customer_id,title,stage,stage_since,source,next_step,due,note,specs) '+
     'VALUES(?,?,COALESCE(?,last_insert_rowid()),?,?,?,?,?,?,?,?) RETURNING id')
     .bind(site,created,known?.id??null,d.title,d.stage,d.stage_since,d.source,d.next_step,d.due,d.note,d.specs));
 }
 // Capture the chosen deal in the reference before any participant insert changes last_insert_rowid().
 const ref=changes.push(db.prepare('INSERT INTO crm_deal_mail_refs(site,deal_id,email,mid,order_ref) VALUES(?,COALESCE(?,last_insert_rowid()),?,?,?) RETURNING deal_id')
   .bind(site,target?.id??null,email,mid,''));
 if(!target||!target.member){
   changes.push(db.prepare('INSERT INTO crm_deal_contacts(site,deal_id,customer_id,role) '+
     'SELECT r.site,r.deal_id,c.id,? FROM crm_deal_mail_refs r JOIN crm_customers c ON c.site=r.site AND c.email=r.email COLLATE NOCASE '+
     'WHERE r.site=? AND r.email=? AND r.mid=?').bind(role,site,email,mid));
 }
 const result=await commit(db,site,revision,changes);
 return {customer_id:known?.id||result[1].results[0].id,deal_id:result[ref].results[0].deal_id};
}
async function saveFollowup(db,data,expected,created){
 const {site,id,target,action}=data;
 check(['customer','deal'].includes(target)&&['set','done','clear'].includes(action),'请核对提醒类型和操作。');
 const current=await find(db,site,target,id);
 const due=data.due===undefined||data.due===''?'':date(data.due);
 check(!due||due>=created.slice(0,10),'提醒日期不能早于北京时间今天。');
 check(action!=='set'||due,'请选择跟进日期。');
 check(action!=='clear'||!due,'取消提醒时无需设置新日期。');
 const note=text(data,'next_step','跟进事项',500);
 check(due||!note,'填写下次跟进事项时请选择日期。');
 const prior=target==='customer'?await db.prepare('SELECT due,next_step,last_followed FROM crm_customer_reminders WHERE site=? AND customer_id=?').bind(site,id).first():current;
 const next=due?(note||(action==='set'&&prior?.next_step)||(target==='customer'?'跟进客户':'跟进询盘')):'';
 if(target==='deal')check(days[current.stage],'此询盘已结束，不能设置跟进提醒。');
 check(action==='set'||prior?.due,'没有需要处理的提醒，请刷新。',409);
 const changes=[];
 if(target==='customer'){
   changes.push(db.prepare('INSERT INTO crm_customer_reminders(site,customer_id,due,next_step,last_followed) VALUES(?,?,?,?,?) '+
     'ON CONFLICT(site,customer_id) DO UPDATE SET due=excluded.due,next_step=excluded.next_step,last_followed=excluded.last_followed')
     .bind(site,id,due,next,action==='done'?created:prior?.last_followed||''));
 }else{
   changes.push(db.prepare('UPDATE crm_deals SET due=?,next_step=? WHERE site=? AND id=?').bind(due,next,site,id));
   if(action!=='set'){
     const event=(action==='done'?'已跟进':'已取消提醒')+' · '+current.due+' '+current.next_step;
     changes.push(db.prepare("INSERT INTO crm_logs(site,created,deal_id,text,channel,next_step,due) VALUES(?,?,?,?,'note',?,?)")
       .bind(site,created,id,event,next,due));
   }
 }
 await commit(db,site,expected,changes);
 return {id,revision:expected+1};
}
export async function recycleDeal(db,{site,id,action},expected,messages){
 brand(site);
 check(Number.isSafeInteger(id)&&id>0&&['trash','restore'].includes(action),'请核对询盘和操作。');
 const remove=action==='trash';
 const source=remove?'crm_active_deals WHERE site=? AND id=?':'crm_deal_trash WHERE site=? AND deal_id=?';
 check(await db.prepare('SELECT 1 FROM '+source).bind(site,id).first(),'该询盘不在当前列表，请刷新后核对。',409);
 const change=remove?db.prepare('INSERT INTO crm_deal_trash(site,deal_id,removed,messages) VALUES(?,?,?,?)').bind(site,id,stamp(),JSON.stringify(await messages(id))):
   db.prepare('DELETE FROM crm_deal_trash WHERE site=? AND deal_id=?').bind(site,id);
 await commit(db,site,expected,[change]);
 return {id,revision:expected+1,message:remove?'询盘已移入回收站。':'询盘已恢复。'};
}
export async function recycleRecord(db,{site,kind,id,action,deal_ids},expected,messages){
 brand(site);
 check(['customer','quote','log'].includes(kind)&&Number.isSafeInteger(id)&&id>0&&['trash','restore'].includes(action),'请核对记录和操作。');
 const remove=action==='trash',changes=[],removed=stamp();
 const selecting=remove&&kind==='customer';
 check(selecting?Array.isArray(deal_ids):deal_ids===undefined,'请逐单选择要移入回收站的询盘。');
 check(await crmRevision(db,site)===expected,conflict,409);
 if(remove){
   await find(db,site,kind,id);
   changes.push(db.prepare('INSERT INTO crm_record_trash(site,kind,record_id,removed) VALUES(?,?,?,?)').bind(site,kind,id,removed));
   if(selecting&&deal_ids.length){
     check(deal_ids.every(n=>Number.isSafeInteger(n)&&n>0)&&new Set(deal_ids).size===deal_ids.length,'询盘选择无效。');
     const match=await db.prepare('SELECT count(*) n FROM crm_active_deals d WHERE d.site=? AND d.id IN (SELECT value FROM json_each(?)) '+
       'AND (d.customer_id=? OR EXISTS(SELECT 1 FROM crm_deal_contacts p WHERE p.site=d.site AND p.deal_id=d.id AND p.customer_id=?))')
       .bind(site,JSON.stringify(deal_ids),id,id).first();
     check(match.n===deal_ids.length,'选中的询盘不属于该联系人或已发生变化，请刷新后核对。',409);
     const sources=await messages(deal_ids);
     const rows=deal_ids.map((n,i)=>[n,sources[i]]);
     changes.push(db.prepare("INSERT INTO crm_deal_trash(site,deal_id,removed,messages) SELECT ?,json_extract(value,'$[0]'),?,json_extract(value,'$[1]') FROM json_each(?)")
       .bind(site,removed,JSON.stringify(rows)));
   }
 }else{
   const parent=kind==='customer'?'':' AND record_id IN (SELECT a.id FROM '+tables[kind]+' a JOIN crm_active_deals d ON d.site=a.site AND d.id=a.deal_id WHERE a.site=crm_record_trash.site)';
   check(await db.prepare('SELECT 1 FROM crm_record_trash WHERE site=? AND kind=? AND record_id=?'+parent).bind(site,kind,id).first(),
     '记录已变化，或所属询盘尚未恢复。请刷新后核对。',409);
   changes.push(db.prepare('DELETE FROM crm_record_trash WHERE site=? AND kind=? AND record_id=?').bind(site,kind,id));
 }
 await commit(db,site,expected,changes);
 return {id,revision:expected+1,message:remove?'已移入回收站。':'记录已恢复。'};
}
export async function saveCRM(db,kind,data,expectedRevision){
 check(record(data)&&typeof kind==='string'&&(Object.hasOwn(tables,kind)||kind==='reminder'||kind==='followup'),'无效的记录类型或数据格式。');
 const {site,id}=data;
 check(await crmRevision(db,site)===expectedRevision,conflict,409);
 const created=stamp(),today=created.slice(0,10);
 if(kind==='followup')return saveFollowup(db,data,expectedRevision,created);
 if(kind==='cost'||kind==='reminder'){
   const q=await find(db,site,'quote',data.quote_id);
   if(kind==='cost'){
     await commit(db,site,expectedRevision,await costChanges(db,site,q.id,q.items,data.costs??[data],q.currency));
   }else{
     check(q.status==='sent'&&!await db.prepare('SELECT 1 FROM crm_quotes WHERE site=? AND number=? AND revision>? LIMIT 1').bind(site,q.number,q.revision).first(),'请选择当前已发出的报价。');
     const sent=date(data.sent_on),follow=data.follow_on?date(data.follow_on):'',reply=data.reply_on?date(data.reply_on):'';
     check((!q.issued_on||sent>=q.issued_on)&&sent<=today&&(!follow||follow>=sent)&&(!reply||reply>=sent&&reply<=today),'请核对发送、提醒和回复日期。');
     const command=db.prepare('UPDATE crm_quotes SET sent_on=?,follow_on=?,reply_on=? WHERE site=? AND id=?').bind(sent,follow,reply,site,q.id);
     await commit(db,site,expectedRevision,[command]);
   }
   return {id:q.id,revision:expectedRevision+1};
 }
 const previous=id==null?null:await find(db,site,kind,id);
 const changes=[];
 let fields,contacts;
 if(kind==='customer')fields=customer(data,previous);
 if(kind==='supplier')fields=supplierData(data,previous);
 if(kind==='deal'){
   const {customer_id,thread_id}=data;
   check(thread_id===undefined||thread_id===''||typeof thread_id==='string'&&/^[0-9a-f]{64}$/.test(thread_id),'请选择有效的邮件会话。');
   if(data.contacts===undefined){
     if(!previous||customer_id!==previous.customer_id)await find(db,site,'customer',customer_id);
   }else contacts=await dealContacts(db,site,customer_id,data.contacts,previous);
   if(previous&&customer_id!==previous.customer_id){
     const exists=await db.prepare('SELECT 1 FROM crm_quotes WHERE site=? AND deal_id=? LIMIT 1').bind(site,id).first();
     check(!exists,'此询盘已有报价，无法更换客户。其他客户请另建询盘。');
     if(!contacts){
       const linked=await db.prepare('SELECT 1 FROM crm_deal_contacts WHERE site=? AND deal_id=? LIMIT 1').bind(site,id).first();
       check(!linked,'此询盘已设置联系人，请在云端编辑主联系人。');
     }
   }
   fields={customer_id,...deal(site,data,today,previous)};
 }
 if(kind==='log'){
   check(!previous,'跟进记录只能追加。');
   const {deal_id,channel,expected_reminder:reminder}=data;
   check(['email','phone','whatsapp','note'].includes(channel),'请选择有效的跟进方式。');
   const parent=await find(db,site,'deal',deal_id);
   fields={deal_id,channel,text:text(data,'text','跟进内容',5000,true),...follow(data)};
   if(fields.due){
     check(days[parent.stage],'此询盘已结束。请清空下一步和跟进日期后仅保存记录，或先重新打开询盘。');
     check(reminder===undefined||reminder?.due===parent.due&&reminder.next_step===parent.next_step,'跟进提醒已被更新，请刷新后核对。',409);
     changes.push(db.prepare('UPDATE crm_deals SET next_step=?,due=? WHERE site=? AND id=?').bind(fields.next_step,fields.due,site,deal_id));
   }
 }
 if(kind==='quote')fields=await quote(db,data,today,previous);
 // Only keys from the fixed field builders above enter the SQL.
 const names=Object.keys(fields);
 const stmt=previous?
   db.prepare('UPDATE '+tables[kind]+' SET '+names.map(n=>n+'=?').join(',')+' WHERE site=? AND id=? RETURNING id').bind(...Object.values(fields),site,id):
   db.prepare('INSERT INTO '+tables[kind]+' (site,created,'+names.join(',')+') VALUES(?,?,'+names.map(()=>'?').join(',')+') RETURNING id').bind(site,created,...Object.values(fields));
 const statements=[...changes,stmt];
 if(kind==='quote'&&!previous&&data.costs!==undefined)
   statements.push(...await costChanges(db,site,null,fields.items,data.costs,fields.currency));
 if(contacts){
   if(previous)statements.push(db.prepare('DELETE FROM crm_deal_contacts WHERE site=? AND deal_id=?').bind(site,id));
   // Capture the new deal ID once before any link insert can change last_insert_rowid().
   statements.push(db.prepare("WITH target AS MATERIALIZED (SELECT coalesce(?,last_insert_rowid()) AS id) "+
     "INSERT INTO crm_deal_contacts(site,deal_id,customer_id,role) "+
     "SELECT ?,t.id,json_extract(j.value,'$.customer_id'),json_extract(j.value,'$.role') FROM target t CROSS JOIN json_each(?) j")
     .bind(id??null,site,contacts));
 }
 if(kind==='deal'&&data.thread_id){
   // New deal is the highest ID for this site inside this batch, even after inserting contacts.
   statements.push(db.prepare('INSERT INTO crm_deal_threads(site,deal_id,thread_id) VALUES(?,coalesce(?,(SELECT MAX(id) FROM crm_deals WHERE site=?)),?) '+
     'ON CONFLICT(site,deal_id) DO UPDATE SET thread_id=excluded.thread_id').bind(site,id??null,site,data.thread_id));
 }else if(kind==='deal'&&previous&&data.thread_id===''){
   statements.push(db.prepare('DELETE FROM crm_deal_threads WHERE site=? AND deal_id=?').bind(site,id));
 }
 const result=await commit(db,site,expectedRevision,statements);
 const saved={id:result[changes.length+1].results[0].id,revision:expectedRevision+1};
 if(kind==='log')saved.log={id:saved.id,site,created,...fields};
 if(kind==='supplier')saved.supplier=asSupplier({id:saved.id,site,...fields});
 return saved;
}

// Group validated records into JSON parameters so one CSV remains one transaction,
// without issuing two D1 queries for every spreadsheet row.
function insertGroups(db,site,created,kind,rows){
 if(!rows.length)return [];
 const columns=Object.keys(rows[0]).filter(k=>kind!=='deal'||k!=='email');
 const values=columns.map(k=>"json_extract(j.value,'$."+k+"')");
 const args=[site,created];
 if(kind==='deal'){
   columns.push('customer_id');
   // Include the partial index predicate to avoid a customer scan for every row.
   values.push("(SELECT id FROM crm_customers WHERE site=? AND email<>'' AND email=json_extract(j.value,'$.email'))");
   args.push(site);
 }
 const sql='INSERT INTO '+tables[kind]+'(site,created,'+columns.join(',')+') SELECT ?,?,'+values.join(',')+' FROM json_each(?) AS j';
 const commands=[];
 let chunk='',size=0;
 for(const row of rows){
   const value=JSON.stringify(row);
   if(size+value.length>400000){
     commands.push(db.prepare(sql).bind(...args,'['+chunk+']'));
     chunk='';size=0;
   }
   chunk+=(size?',':'')+value;
   size+=value.length;
 }
 commands.push(db.prepare(sql).bind(...args,'['+chunk+']'));
 return commands;
}

export async function importCRM(db,site,rows,expectedRevision){
 brand(site);
 check(Array.isArray(rows)&&rows.length>0&&rows.length<=1000,'每批请导入 1 至 1000 行客户记录。');
 const [v,people,projects]=await db.batch([
   db.prepare(version).bind(site),
   db.prepare("SELECT c.email,r.removed FROM crm_customers c LEFT JOIN crm_record_trash r ON r.site=c.site AND r.kind='customer' AND r.record_id=c.id WHERE c.site=? AND c.email<>''").bind(site),
   db.prepare('SELECT c.email,d.title FROM crm_deals d JOIN crm_customers c ON c.id=d.customer_id AND c.site=d.site WHERE d.site=? '+
     'UNION ALL SELECT c.email,d.title FROM crm_deal_contacts p JOIN crm_deals d ON d.id=p.deal_id AND d.site=p.site '+
     'JOIN crm_customers c ON c.id=p.customer_id AND c.site=p.site WHERE p.site=? AND c.id<>d.customer_id').bind(site,site)
 ]);
 check(v.results[0].revision===expectedRevision,conflict,409);
 const identity=(email,title)=>email+'\0'+title.toLowerCase();
 const known=new Set(projects.results.map(r=>identity(r.email,r.title)));
 const emails=new Set(people.results.map(c=>c.email));
 const archived=new Set(people.results.filter(c=>c.removed).map(c=>c.email.toLowerCase()));
 const created=stamp(),customers=[],deals=[];
 let skipped=0;
 for(const [i,row] of rows.entries()){
   try{
     check(record(row?.customer)&&(row.deal===null||record(row.deal)),'请检查客户和询盘格式。');
     const c=customer(row.customer);
     check(c.email,'导入时须填写联系人邮箱。');
     if(archived.has(c.email)){skipped++;continue;}
     const exists=emails.has(c.email);
     if(!exists){
       customers.push(c);
       emails.add(c.email);
     }
     if(!row.deal){
       if(exists)skipped++;
       continue;
     }
     const key=identity(c.email,text(row.deal,'title','询盘标题',255,true));
     if(known.has(key)){skipped++;continue;}
     deals.push({email:c.email,...deal(site,row.deal,created.slice(0,10))});
     known.add(key);
   }catch(err){
     if(err.publicStatus)err.message='第 '+(i+1)+' 条记录，'+err.message+'整批未导入。';
     throw err;
   }
 }
 const changes=[...insertGroups(db,site,created,'customer',customers),...insertGroups(db,site,created,'deal',deals)];
 if(changes.length)await commit(db,site,expectedRevision,changes);
 return {customers:customers.length,deals:deals.length,skipped,revision:expectedRevision+Number(!!changes.length)};
}
