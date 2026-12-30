import brands from '../core/brands.json' with {type:'json'};
import {readCRM} from '../crm/model.mjs';
import {convertedCost} from '../crm/exchange.mjs';
import {readBusiness} from '../business/route.mjs';
import {figures,amount} from '../operations/math.mjs';

const stages={new:'新询盘',waiting:'待补资料',review:'评审中',quoted:'已报价',sample:'打样中',won:'已成交',lost:'已关闭'};
const day=86400000;
const clean=s=>String(s||'').normalize('NFKC').toLowerCase().trim();
const label=c=>c?.company||c?.name||c?.email||'未命名客户';
const justDate=stamp=>new Date(stamp+28800000).toISOString().slice(0,10);
function queryMonth(q,now){
  const exact=q.match(/(?:^|[^a-z0-9_/-])(20\d{2})[/-](0?[1-9]|1[012])(?![a-z0-9_/-])/);
  if(exact)return exact[1]+'-'+exact[2].padStart(2,'0');
  const n=q.match(/(?:(20\d{2})[年/-])?(\d{1,2})月/);
  if(n&&+n[2]>=1&&+n[2]<=12)return (n[1]||justDate(now).slice(0,4))+'-'+n[2].padStart(2,'0');
  if(/上(?:个)?月|last month/.test(q))return new Date(Date.parse(justDate(now).slice(0,7)+'-01')-day).toISOString().slice(0,7);
  if(/本月|这个月|当月|this month/.test(q))return justDate(now).slice(0,7);
  return '';
}
function matches(q,fields){
  const names=fields.filter(Boolean).map(clean);
  if(names.some(s=>s.length>=2&&q.includes(s)))return true;
  const term=q.replace(/orbit|meadow|(?:20\d{2}[年/-])?\d{1,2}月|\b20\d\d[-/]\d{1,2}\b|本月|这个月|当月|上个?月|this month|last month/gi,'')
    .replace(/帮我|请|列出|分析|查一下|查一查|查询|查找|看看|查看|显示|整理|客户|公司|这笔|这家|所有|全部|历史|记录|询盘|订单|跟进|详情|已?成交|单号|净利|毛利|利润|回款|已收款?|收款|应收|成本|报价|试算|售价|率|赚了?|多少钱|多少|哪些|一共|总共|的|有|和|是多少|what|show|find|customer|all|orders?|history|profits?|margin|quotes?|deals?|[，。？！：、\s?!:]/gi,'').trim();
  return term===''||names.some(s=>s.includes(term));
}

function threshold(q){
  const match=q.match(/(\d{1,5}|[一二两三四五六七八九十]+)\s*(?:天|日|days?)/);
  if(!match)return 7;
  const n=match[1].replace('两','二'),digit=s=>'〇一二三四五六七八九'.indexOf(s);
  if(/^\d+$/.test(n))return Number(n);
  const [a,b]=n.split('十');
  return n.includes('十')?(a?digit(a):1)*10+(b?digit(b):0):digit(n);
}
async function unanswered(env,site,q,now){
  const days=threshold(q);
  if(days<1||days>3650)return {title:'请指定 1 到 3650 天。'};
  const [{accounts,threads},{results:contacts}]=await Promise.all([
    readBusiness(env,site,true),
    env.CRM.prepare("SELECT email,name,company FROM crm_active_customers WHERE site=? AND email<>''").bind(site).all()
  ]);
  const known=new Map(contacts.map(c=>[clean(c.email),c]));
  const outside=/未建档|未登记|未录入|unregistered/.test(q);
  const rows=new Map(),boxes=accounts.filter(a=>a.purpose==='customer'),latest=new Map();
  for(const t of threads){
    if(t.purpose!=='customer'||!t.peer||t.closed||t.ambiguous)continue;
    const sent=t.messages.find(m=>!m.bot&&!m.bounce);
    if(!sent||sent.nonLead)continue;
    const c=known.get(clean(t.peer));
    if(outside===!!c)continue;
    // A newer, separate inquiry must not clear another project's reminder.
    // For unknown recipients retain the conservative last-contact check.
    if(!c){
      if(latest.get(t.peer)>=sent.date)continue;
      latest.set(t.peer,sent.date);rows.delete(t.peer);
    }
    if(sent.folder!=='sent'||!['due','waiting'].includes(t.status))continue;
    const age=(now-Date.parse(sent.date.replace(' ','T')+'+08:00'))/day;
    if(!(age>days))continue;
    if(!rows.has(t.peer))rows.set(t.peer,[]);
    rows.get(t.peer).push(sent);
  }
  const result=Array.from(rows,([peer,messages])=>{
    messages.sort((a,b)=>a.date.localeCompare(b.date));
    const first=messages[0];
    return {date:first.date,title:peer,meta:(outside?'未建档':label(known.get(clean(peer))))+' · '+messages.length+' 条待跟进',
      body:messages.map(m=>m.date.slice(0,16)+' · '+(m.subject||'无主题')+' · '+m.account).join('\n'),
      href:'/mail?site='+site+'&id='+encodeURIComponent(first.id),link:messages.length>1?'查看最早一封':'查看邮件'};
  }).sort((a,b)=>a.date.localeCompare(b.date));
  const warning=boxes.some(a=>a.error||a.more)?'有邮箱未同步完成，结果可能不完整。':'';
  return {title:'超过 '+days+' 天未回复的'+(outside?'未建档联系人':'已登记客户')+' · '+result.length+' 位',
    answer:warning+(outside?'按邮箱最近一次往来判断。':'每条往来分别计算等待时间，按联系人邮箱汇总。')+'排除已关闭、已处理、暂停联系及需要核对的往来。'+
      (outside?'未建档收件人不一定是客户，请先核实身份。':'如需单独核查其他往来，可输入「超过 '+days+' 天未回复的未建档联系人」。'),
    rows:result,source:'/followups?site='+site+'&purpose=customer',link:'查看跟进提醒'};
}

// Match CRM's six-decimal fixed point costs, including explicit zero and per-row extra fees.
const scaled=value=>{
  const [a,b='']=String(value).split('.');
  return BigInt(a+b.padEnd(6,'0'));
};
function money(cents){
  const n=cents<0n?-cents:cents;
  return (cents<0n?'−':'')+n/100n+'.'+String(n%100n).padStart(2,'0');
}
function quoteLine(q,costs,profit){
  const state={draft:'草稿',sent:'已发送',accepted:'客户已接受',declined:'已拒绝'}[q.status];
  const head=q.number+' · V'+q.revision+' · '+state+' · 未税 '+q.currency+' '+q.net;
  if(!profit||q.status==='declined')return head;
  const names=q.items.map(i=>clean(i.name).replace(/\s+/g,' '));
  if(new Set(names).size!==names.length)return head+'。含同名数量档，请逐档核算。';
  let cost=0n,missing=0;
  for(const [i,item] of q.items.entries()){
    const c=costs.get(q.id+':'+i);
    if(!c||!c.unit_cost){missing++;continue;}
    const rate=c.cost_currency&&c.cost_currency!==q.currency?c.fx_rate:'1';
    const converted=convertedCost(scaled(item.qty),scaled(c.unit_cost),scaled(c.extra_cost),rate);
    if(converted===null)return head+'。汇率未核实，暂不能计算毛利。';
    cost+=converted;
  }
  if(missing)return head+'。还有 '+missing+' 项待填成本，暂不能计算毛利。';
  const net=scaled(q.net)*1000000n,delta=net-cost,abs=delta<0n?-delta:delta;
  const cents=n=>(n+5000000000n)/10000000000n;
  const rate=net?(delta<0n?'−':'')+money((abs*10000n+net/2n)/net)+'%':'不适用';
  return head+'\n成本 '+q.currency+' '+money(cents(cost))+' · 毛利 '+q.currency+' '+money(cents(abs)*(delta<0n?-1n:1n))+' · 毛利率 '+rate;
}
async function verified(env,site){
  const [links,{results}]=await Promise.all([
    env.CRM.prepare('SELECT deal_id,mid,lower(email) AS email FROM crm_deal_mail_refs WHERE site=?').bind(site).all(),
    env.MAIL_DB.prepare("SELECT h.mid,lower(json_extract(f.facts,'$.email')) email,json_extract(o.result,'$.verifiedPrices') prices "+
      "FROM mail_ocr o JOIN mail_headers h USING(box,folder,uid) JOIN mail_facts f USING(site,box,folder,uid) JOIN mail_accounts a ON a.id=o.box AND a.site=o.site "+
      "WHERE o.site=? AND a.purpose='customer' AND json_type(o.result,'$.verifiedPrices')='object' "+
      "AND NOT EXISTS(SELECT 1 FROM mail_trash t WHERE t.box=o.box AND t.folder=o.folder AND t.uid=o.uid)").bind(site).all()
  ]);
  const checked=new Map();
  const proof=new Set(links.results.map(l=>JSON.stringify([l.deal_id,l.mid,l.email])));
  for(const r of results){
    const p=JSON.parse(r.prices);
    if(p.site!==site||!proof.has(JSON.stringify([p.deal_id,r.mid,r.email])))continue;
    if(!checked.has(p.deal_id))checked.set(p.deal_id,new Set());
    const value=p.tiers?p.items.map(i=>i.qty+' × '+p.currency+' '+i.unit_price).join(' / '):
      p.currency+' '+money(p.items.reduce((a,i)=>a+(scaled(i.qty)*scaled(i.unit_price)+5000000000n)/10000000000n,0n));
    checked.get(p.deal_id).add('邮件已核价 · '+p.label+' · '+value);
  }
  return checked;
}

function orderSummary(order){
  const f=figures({order,entries:order.entries});
  const local=n=>'¥'+amount(n);
  const received=order.entries.some(e=>e.kind==='receipt')?order.currency+' '+amount(f.paid):'未登记';
  const cost=order.entries.some(e=>e.kind!=='receipt')?local(f.cost):'未登记';
  const margin=f.sales&&f.profit!==null?(Number(f.profit)/Number(f.sales)*100).toFixed(1)+'%':'—';
  return '订单 '+(order.number||'未填单号')+' · '+order.date+' 成交\n未税 '+order.currency+' '+order.amount+' · 已收 '+received+' · 应收 '+order.currency+' '+amount(f.due)+
    '\n已录成本 '+cost+(f.profit===null?' · 成本待核齐，暂不计算毛利':' · 毛利 '+local(f.profit)+' · 毛利率 '+margin);
}

export async function records(env,site,input,now=Date.now()){
  const q=clean(input);
  const crm='/crm?site='+site;
  if(!q)return {title:'请输入客户名称、单号或查询问题。'};
  if(Object.entries(brands).some(([k,b])=>k!==site&&[k,b.host,b.name].some(n=>q.toLowerCase().includes(n.toLowerCase()))))
    return {title:'请先切换到对应品牌，再单独查询。'};
  if(/未(?:回|复)|没(?:有)?(?:回|复)|无回|不回|unanswered|no repl/i.test(q))return unanswered(env,site,q,now);
  const conversion=/转化|成交率|conversion/.test(q),period=queryMonth(q,now),month=period||(conversion?justDate(now).slice(0,7):'');
  if(/上周|本周|季度|今年|去年|近\s*\d+|last year|[\d]月.{0,8}[\d]月/.test(q)||(!period&&/20\d\d年|\d+月/.test(q)))
    return {title:'请按单月查询，例如「上月询盘转化率」。'};
  if(conversion){
    const {results:pool}=await env.CRM.prepare("SELECT d.id,d.title,d.stage,c.name,c.company,c.email "+
      "FROM crm_active_deals d JOIN crm_customers c ON c.site=d.site AND c.id=d.customer_id "+
      "WHERE d.site=? AND d.created LIKE ? ORDER BY d.id DESC").bind(site,month+'-%').all();
    const wins=pool.filter(d=>d.stage==='won').length;
    return {title:month+' 询盘转化率 · '+(pool.length?(100*wins/pool.length).toFixed(2)+'%':'暂无数据'),
      answer:'当月登记 '+pool.length+' 条询盘，其中 '+wins+' 条目前已成交。按北京时间的 CRM 登记月份计算，含补录记录。每条询盘只计一次。',
      rows:pool.map(d=>({title:d.title,meta:label(d)+' · '+stages[d.stage],href:crm+'&deal='+d.id,link:'打开询盘'})),
      source:crm+'&view=kanban',link:'查看商机看板'};
  }
  const {deals,customers,quotes,logs,costs,recordTrash,orders:book}=await readCRM(env.CRM,site,true);
  const clients=new Map([...customers,...recordTrash.customer].map(c=>[c.id,c]));
  const confirmed=new Map(book.map(o=>[o.deal_id,o]));
  const numbers=new Set(q.match(/[a-z0-9_/-]+/g)||[]);
  const exact=new Set(book.filter(o=>o.number&&numbers.has(clean(o.number))).map(o=>o.deal_id));
  const profit=/成本|利润|毛利|赚|profit|margin/.test(q);
  const quoteRequest=/报价|quotes?/.test(q);
  const orders=!quoteRequest&&(exact.size>0||/订单|已成交|回款|应收|收款|已收|orders?/.test(q));
  const byId=q.match(/#(\d+)\b/);
  const pricesByDeal=new Map(),recent=new Map();
  for(const t of quotes)if(t.is_latest){
    if(!pricesByDeal.has(t.deal_id))pricesByDeal.set(t.deal_id,[]);
    pricesByDeal.get(t.deal_id).push(t);
  }
  for(const l of logs)if(!recent.has(l.deal_id))recent.set(l.deal_id,l);
  let hints;
  const costIndex=new Map(costs.map(c=>[c.quote_id+':'+c.line_index,c]));
  const rows=[];
  for(const d of deals){
    const order=confirmed.get(d.id);
    if(orders&&d.stage!=='won'||byId&&d.id!==+byId[1]||exact.size&&!exact.has(d.id))continue;
    const when=orders?(order?.date||d.stage_since):d.created;
    if(month&&when.slice(0,7)!==month)continue;
    const people=d.contacts.map(p=>clients.get(p.customer_id)).filter(Boolean);
    const prices=pricesByDeal.get(d.id)||[];
    if(quoteRequest&&profit&&!prices.length)continue;
    if(!byId&&!exact.size&&!matches(q,[...people.flatMap(c=>[c.email,c.name,c.company]),d.title,order?.number,...prices.map(p=>p.number)]))continue;
    const body=[];
    if(orders)body.push(order?orderSummary(order):'已成交，订单待补录。');
    if(!profit&&d.note)body.push(d.note.slice(0,500));
    if(orders&&order){
      rows.push({title:d.title,meta:label(people[0])+' · 订单收支',body:body.join('\n'),
        href:'/operations?site='+site+'&view=orders&deal='+d.id,link:'查看订单'});
      continue;
    }else if(prices.length)body.push(...prices.map(t=>quoteLine(t,costIndex,profit&&!orders)));
    else{
      hints??=await verified(env,site);
      if(hints.has(d.id))body.push(...hints.get(d.id));
      if(profit)body.push(orders?'还没有正式报价，请先核实实际成交额与费用。':'还没有正式报价。请打开询盘，在「成本与利润」核对售价并补填成本。');
    }
    if(!profit){
      if(d.next_step)body.push('下一步 · '+d.next_step+(d.due?'（'+d.due+'）':''));
      const latest=recent.get(d.id);
      if(latest&&latest.text!==d.note)body.push('最近跟进 · '+latest.created.slice(0,10)+' '+latest.text.slice(0,220));
    }
    rows.push({title:d.title,meta:label(people[0])+' · '+stages[d.stage]+' · '+d.created.slice(0,10)+' 登记',
      body:body.join('\n'),href:crm+'&deal='+d.id,link:orders?'查看已成交询盘':profit?'查看成本与利润':'查看完整记录'});
  }
  const title=orders?(profit?'订单成本与毛利':'历史订单'):profit?'报价毛利试算':'客户与询盘';
  return {title:(month?month+' · ':'')+title+' · '+rows.length+' 条',
    answer:!rows.length?'当前品牌没有匹配记录。可输入公司名、联系人、邮箱或完整单号。':
      orders?'按成交日期查找已登记订单，未补录的询盘按转为成交的日期列出。仅核齐费用后显示订单毛利。':
      profit?'根据各报价最新版本的折后未税收入、行成本和额外费用试算。各报价和币种分别列示，未确认最终收款或实际净利润。':'按 CRM 登记的独立需求展示。打开记录可查看所有跟进和历史报价。',
    rows,source:orders?'/operations?site='+site+'&view=orders':crm+'&view='+(profit?'quotes':'deals'),link:orders?'查看订单管理':profit?'查看报价':'查看询盘'};
}
