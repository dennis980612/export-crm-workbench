import {commit} from '../crm/model.mjs';
import {amount,units,sum,totals,yuan} from './math.mjs';

const now=()=>new Date(Date.now()+8*3600000).toISOString().slice(0,19).replace('T',' ');
function check(ok,message='请核对提交的记录。',status=400){
  if(!ok)throw Object.assign(Error(message),{publicStatus:status});
}
const validId=id=>Number.isSafeInteger(id)&&id>0;
const currencies=['CNY','USD','EUR'];
const channels=['web','mail','whatsapp','outbound','manual','other'];
const entryKinds=['receipt','purchase','freight','other'];
const orderFields='o.deal_id,o.date,o.amount,o.currency,o.rate,o.complete';
const join=" JOIN crm_active_deals d ON d.site=o.site AND d.id=o.deal_id WHERE o.site=? AND d.stage='won'";
const entryJoin=" JOIN crm_active_deals d ON d.site=e.site AND d.id=e.deal_id WHERE e.site=? AND d.stage='won'";

export async function readOperations(db,site,summary=false){
  const today=now().slice(0,10),month=today.slice(0,7);
  const queries=summary?[
    db.prepare("SELECT count(*) AS n FROM crm_active_deals d WHERE d.site=? AND d.stage='won' AND NOT EXISTS (SELECT 1 FROM crm_orders o WHERE o.site=d.site AND o.deal_id=d.id)").bind(site),
    db.prepare('SELECT '+orderFields+' FROM crm_orders o'+join+' AND o.date BETWEEN ? AND ?').bind(site,month+'-01',today),
    db.prepare("SELECT e.deal_id,e.kind,e.amount,e.rate FROM crm_entries e JOIN crm_orders o ON e.site=o.site AND e.deal_id=o.deal_id"+join+" AND e.removed='' AND o.date BETWEEN ? AND ?").bind(site,month+'-01',today)
  ]:[
    db.prepare('SELECT revision FROM crm_versions WHERE site=?').bind(site),
    db.prepare('SELECT o.* FROM crm_orders o'+join).bind(site),
    db.prepare("SELECT e.* FROM crm_entries e"+entryJoin+" ORDER BY e.date DESC,e.id DESC").bind(site),
    db.prepare("SELECT d.id,d.created,d.stage_since,d.title,d.stage,d.source,d.customer_id,c.company,c.name,c.country "+
      "FROM crm_active_deals d JOIN crm_customers c ON d.site=c.site AND d.customer_id=c.id WHERE d.site=? ORDER BY d.created DESC,d.id DESC").bind(site),
    db.prepare("SELECT q.id,q.deal_id,q.number,q.revision,q.currency,q.net,q.status,q.sent_on FROM crm_visible_quotes q "+
      "WHERE q.site=? AND q.status IN ('sent','accepted','declined') ORDER BY q.id DESC").bind(site)
  ];
  const [meta,orders,entries,deals,quotes]=(await db.batch(queries)).map(q=>q.results);
  const index=new Map(orders.map(o=>[o.deal_id,{order:{...o,complete:!!o.complete},entries:[]}]));
  for(const e of entries)index.get(e.deal_id)?.entries.push(e);
  if(summary){
    const t=totals([...index.values()]);
    return {site,month,orders:t.orders,pending:meta[0].n,sales:amount(t.sales),covered:t.covered,profit:t.profit===null?null:amount(t.profit)};
  }
  const projects=new Map();
  for(const d of deals){
    Object.assign(d,index.get(d.id)||{order:null,entries:[]},{quotes:[]});
    projects.set(d.id,d);
  }
  for(const q of quotes)projects.get(q.deal_id)?.quotes.push(q);
  return {site,today,revision:meta[0].revision,deals};
}

function text(s,max){
  check(typeof s==='string'&&s.length<=max&&!/[\0-\x08\x0b\x0c\x0e-\x1f]/.test(s),'文字过长或含无效字符。');
  return s.trim();
}
function fields(input,today){
  const {currency,date,amount:raw,rate}=input;
  check(typeof date==='string'&&/^\d{4}-\d{2}-\d{2}$/.test(date)&&date>='1900-01-01'&&date<=today&&
    Number.isFinite(Date.parse(date))&&new Date(date).toISOString().slice(0,10)===date,'请填写有效日期，不能晚于北京时间今天。');
  check(currencies.includes(currency),'请核对币种。');
  check(typeof raw==='string'&&/^\d{1,9}(?:\.\d{1,2})?$/.test(raw)&&units(raw)>0n,'金额必须大于零，最多保留两位小数。');
  check(typeof rate==='string'&&/^\d{1,5}(?:\.\d{1,6})?$/.test(rate)&&units(rate,6)>0n&&
    (currency!=='CNY'||units(rate,6)===1000000n),'请核对人民币汇率，最多六位小数。');
  check(yuan({amount:raw,rate})>0n,'折算后不足一分，请核对金额和汇率。');
  return {date,currency,amount:amount(units(raw)),rate,note:text(input.note??'',500)};
}
export async function saveOperations(db,site,body,revision){
  const {action,deal_id:id}=body;
  check(site===body.site&&validId(id)&&['order','entry','trash','restore'].includes(action));
  const [state,orders,items]=await db.batch([
    db.prepare("SELECT v.revision FROM crm_active_deals d JOIN crm_versions v ON v.site=d.site WHERE d.site=? AND d.id=? AND d.stage='won'").bind(site,id),
    db.prepare('SELECT * FROM crm_orders WHERE site=? AND deal_id=?').bind(site,id),
    db.prepare('SELECT * FROM crm_entries WHERE site=? AND deal_id=?').bind(site,id)
  ]);
  check(state.results.length,'仅能登记当前品牌已成交且未删除的询盘。',409);
  check(state.results[0].revision===revision,'记录已变化，请刷新后核对。',409);
  const existing=orders.results[0],rows=items.results,stamp=now(),today=stamp.slice(0,10);
  const receipts=rows.filter(e=>e.kind==='receipt');
  const changes=[];
  const totalPaid=except=>sum(receipts.filter(r=>!r.removed&&r.id!==except),r=>units(r.amount));
  const checkReceipt=r=>{
    check(r.currency===existing.currency&&units(r.rate,6)===units(existing.rate,6),'收款币种与汇率须和该订单一致。');
    check(r.date>=existing.date,'收款日期早于成交日，请核对。');
    check(totalPaid(body.id)+units(r.amount)<=units(existing.amount),'累计收款将超出成交金额，请核对。');
  };
  if(action==='order'){
    const v=fields(body,today),number=text(body.number??'',80);
    check(!/[\r\n]/.test(number)&&channels.includes(body.channel)&&typeof body.complete==='boolean');
    if(body.evidenceRevision!==undefined||body.receipt!=null){
      check(!existing&&body.evidenceRevision===revision&&!body.complete,'已有订单或识别结果已过期，请刷新核对。',409);
    }
    if(receipts.length){
      check(v.currency===existing.currency&&units(v.rate,6)===units(existing.rate,6),'已有收款记录，不能更改订单币种或汇率。');
      check(receipts.every(r=>r.removed||r.date>=v.date)&&totalPaid()<=units(v.amount),'成交日期或金额与已登记的收款冲突。');
    }
    changes.push(db.prepare('INSERT INTO crm_orders(site,deal_id,number,date,amount,currency,rate,channel,complete,note) VALUES(?,?,?,?,?,?,?,?,?,?) '+
      'ON CONFLICT(site,deal_id) DO UPDATE SET number=excluded.number,date=excluded.date,amount=excluded.amount,currency=excluded.currency,'+
      'rate=excluded.rate,channel=excluded.channel,complete=excluded.complete,note=excluded.note RETURNING deal_id AS id')
      .bind(site,id,number,v.date,v.amount,v.currency,v.rate,body.channel,+body.complete,v.note));
    if(body.receipt!=null){
      const receipt=body.receipt;
      check(receipt?.confirmed===true,'请核实实际到账后再登记收款。');
      const paid=fields({date:receipt.date,amount:receipt.amount,currency:v.currency,rate:v.rate},today);
      check(paid.date>=v.date&&units(paid.amount)<=units(v.amount),'请核对到账日期和实际到账金额。');
      changes.push(db.prepare("INSERT INTO crm_entries(site,deal_id,kind,date,amount,currency,rate,note) VALUES(?,?,'receipt',?,?,?,?,?)")
        .bind(site,id,paid.date,paid.amount,v.currency,v.rate,'补录订单时手动确认到账'));
    }
    changes.push(db.prepare('DELETE FROM crm_order_scans WHERE site=? AND deal_id=?').bind(site,id));
  }else{
    check(existing,'请先补录成交信息。',409);
    const row=rows.find(e=>e.id===body.id);
    const adding=action==='entry'&&body.id==null;
    if(!adding)check(row&&!!row.removed===(action==='restore'),'找不到这条流水或状态已变化。',409);
    const kind=adding?body.kind:row.kind;
    check(entryKinds.includes(kind));
    if(action==='entry'){
      check(body.kind===kind,'不能更改流水类别。');
      const v=fields(body,today);
      if(kind==='receipt')checkReceipt(v);
      changes.push(adding?
        db.prepare('INSERT INTO crm_entries(site,deal_id,kind,date,amount,currency,rate,note) VALUES(?,?,?,?,?,?,?,?) RETURNING id')
          .bind(site,id,kind,v.date,v.amount,v.currency,v.rate,v.note):
        db.prepare('UPDATE crm_entries SET date=?,amount=?,currency=?,rate=?,note=? WHERE site=? AND deal_id=? AND id=? RETURNING id')
          .bind(v.date,v.amount,v.currency,v.rate,v.note,site,id,row.id));
    }else{
      if(action==='restore'&&kind==='receipt')checkReceipt(row);
      changes.push(db.prepare('UPDATE crm_entries SET removed=? WHERE site=? AND deal_id=? AND id=? RETURNING id')
        .bind(action==='trash'?stamp:'',site,id,row.id));
    }
    if(kind!=='receipt'){
      check(body.complete===undefined||typeof body.complete==='boolean');
      changes.push(db.prepare('UPDATE crm_orders SET complete=? WHERE site=? AND deal_id=?')
        .bind(+(action==='entry'&&body.complete===true),site,id));
    }
  }
  try{
    const result=await commit(db,site,revision,changes);
    return {id:result[1].results[0].id,site,revision:revision+1};
  }catch(err){
    if(/crm_orders\.site, crm_orders\.number/.test(err.message))check(false,'当前品牌已有此订单号，请检查其他订单或回收站。',409);
    throw err;
  }
}
