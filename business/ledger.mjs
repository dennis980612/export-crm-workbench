export const stages={
  editor:{unanswered:'已投稿未回复',writing:'写稿中',pending:'待审批',passed:'审批通过',revise:'需修订',rejected:'未通过',scheduled:'待上线',live:'已上线',cancelled:'已取消'},
  prospect:{contact:'待联系',unanswered:'已开发未回复',interested:'有意向',converted:'转询盘',uninterested:'无意向',later:'后续联系',cancelled:'已取消'},
  customer:{inquiry:'新询盘',pending_quote:'待报价',quoted:'已报价',pending_sample:'待寄样',sampled:'已寄样',negotiating:'谈判中',order:'订单确认',won:'已成交',lost:'已流失',review:'待复核',other:'其他',excluded:'非客户'}
};
for(const k of ['editor','prospect'])Object.assign(stages[k],{inbound:'待回复对方',replied:'已回复',followed:'已跟进待回复',paused:'已暂停',blocked:'异常或系统邮件',review:'待复核'});
const norm=s=>String(s||'').trim().toLowerCase();
const subject=s=>norm(s).replace(/^(?:(?:re|fw|fwd|aw|sv|答复|回复|转发|回覆)(?:\[\d+\])?\s*[:：]\s*)+/,'').trim().replace(/\s+/g,' ');
const addresses=s=>[...new Set(norm(s).match(/[a-z0-9.!#$%&'*+/=?^_~-]+@[a-z0-9.-]+\.[a-z]{2,}/g)||[])];
export const local=stamp=>new Date(stamp+28800000).toISOString().slice(0,19).replace('T',' ');
const date=s=>s?.includes('T')&&Number.isFinite(Date.parse(s))?local(Date.parse(s)):s||'';
const bounce=/mailer.?daemon|postmaster@|undeliver|mail delivery (?:fail|system)|delivery (?:fail|status notification|delay)|returned mail|退信|退回|投递失败|无法送达/i;
const auto=/out of office|automatic (?:reply|response)|auto.?reply|vacation reply|自动回复|自动回覆|(?:no[._-]?reply|donotreply|do-not-reply)@/i;
const optout=/\bunsubscribe\b|\bopt[- ]?out\b|remove me|stop (?:contacting|emailing)|do not (?:contact|email)|退订|取消订阅|请勿联系|不再联系/i;
const key=(account,thread)=>norm(account)+'\n'+thread;
const turn=(account,peer)=>key(account,norm(peer));

// Local message IDs and thread keys remain stable when a cloud mailbox backfills the same messages.
function combine(legacy,cloud,muted,archived){
  const mids=new Map(),uids=new Map(),topics=new Map(),messages=[];
  const byMid=m=>key(m.account,m.folder+' '+norm(m.mid));
  const byUid=m=>key(m.account,m.folder+' '+m.epoch+' '+m.uid);
  const topic=(m,title)=>turn(m.account,m.peer)+'\n'+title;
  function add(m){
    m.account=norm(m.account);m.peer=norm(m.peer);m.date=date(m.date);
    messages.push(m);
    if(m.mid)mids.set(byMid(m),m);
    if(m.epoch)uids.set(byUid(m),m);
  }
  for(const m of legacy){
    add(m);
    const k=topic(m,subject(m.subject));
    topics.set(k,topics.has(k)&&topics.get(k)!==m.thread?null:m.thread);
  }
  for(const m of cloud){
    const old=(m.mid&&mids.get(byMid(m)))||(m.epoch&&uids.get(byUid(m)));
    if(archived?.has(norm(m.contact))||muted?.size&&muted.has(m.mid||JSON.stringify([m.box,m.folder,m.uid,m.date])))(old||m).recycled=true;
    if(old){
      old.unread=m.unread;
      if(m.nonLead)old.nonLead=true;
      if(m.hold)old.hold=true;
      if(m.awaitingReview)old.awaitingReview=true;
      if(m.parent)old.parent=m.parent;
      if(m.refs&&!old.refs)old.refs=m.refs;
      if(m.orderConflict||m.orderRef)Object.assign(old,{orderConflict:m.orderConflict,orderRef:m.orderRef});
      if(m.stage&&!old.stage)Object.assign(old,{stage:m.stage,snippet:m.snippet,reason:m.reason});
      continue;
    }
    const incoming=m.folder==='inbox',peers=addresses(incoming?m.from_addr:m.to_addr).filter(a=>a!==norm(m.account));
    m.peer=m.contact||peers[0]||'';
    m.name='';m.id='cloud:'+m.box+':'+m.folder+':'+(m.epoch||'')+':'+m.uid;
    const title=subject(m.subject),k=topic(m,title);
    m.ambiguous=peers.length>1||topics.get(k)===null;
    // For headers without References, never join merely by domain or sender.
    m.thread=m.separate?m.id:topics.get(k)||(!m.peer||!title?m.id:'cloud:'+norm(m.peer)+'\n'+title);
    add(m);
  }
  return messages.sort((a,b)=>a.date===b.date?Number(b.uid)-Number(a.uid):a.date<b.date?1:-1);
}
function closedOrder(m,links){
  if(!links)return;
  if(m.deal_id)return links.closed.has(m.deal_id)?links.deal(m.deal_id):null;
  // Only the current message may close the reminder. A later independent inquiry
  // can reuse the same generic subject, so never inherit a previous deal by title.
  const peer=m.folder==='sent'?m.to_addr:m.from_addr;
  const recipients=addresses(String(peer||'').replace(/"(?:\\.|[^"\\])*"/g,'')).filter(email=>email!==m.account);
  if(!recipients.length||!recipients.includes(m.peer))return;
  const refs=m.refs?JSON.parse(m.refs):[];
  const match=email=>m.separate||m.orderConflict?links.match(email,'',m.mid):
    links.match(email,m.orderRef?'PO '+m.orderRef:m.subject,m.mid,Array.isArray(refs)?refs:[]);
  const deal=match(m.peer);
  if(deal&&links.closed.has(deal.id)&&recipients.every(email=>email===m.peer||match(email)?.id===deal.id))return deal;
}
function follow(row,turns,events,blocked,latest,today){
  const last=turns[0],manual=events.find(e=>['schedule','followed','replied','reopen'].includes(e.action)&&String(e.anchor)===String(row.anchor));
  const paused=events.find(e=>e.action==='close'||e.action==='reopen')?.action==='close';
  function status(code,label,due=''){return {status:code,label,due};}
  function remind(due){
    return status(due<=today?'due':'waiting',row.purpose==='editor'?'二次跟进编辑':'二次跟进客户',due);
  }
  if(blocked)return status('blocked',blocked);
  if(!last)return status('blocked','自动邮件');
  if(row.closed)return status('closed',row.stage==='won'?'关联询盘已成交':'关联询盘已关闭');
  if(paused||row.purpose==='ignore')return status('closed',paused?'已暂停':'已忽略');
  if(manual?.action==='replied')return status('replied','已确认回复');
  if(manual?.action==='followed'&&!manual.next_date)return status('followed','已跟进');
  if(row.purpose==='review')return status('review','请核对用途');
  if(manual?.next_date)return remind(manual.next_date);
  if(last.folder==='inbox')return row.sent?status('replied','已回复'):status('inbound','待回复来信');
  if(/^(?:season['’]s greetings(?: and happy new year)?|happy new year|merry christmas|新年快乐|节日问候)[!！.。 ]*$/i.test(subject(last.subject)))
    return status('review','节日问候，不自动催办');
  const stamp=Date.parse(last.date.slice(0,10));
  if(!last.peer||!Number.isFinite(stamp)||last.date.slice(0,10)>today||row.ambiguous||
    !addresses(last.from_addr).includes(row.account))return status('review','请核对收件人或日期');
  if(latest>last.date)return row.purpose==='customer'?status('replied','本单已有回复'):status('review','同一联系人另有新来信，请核对');
  if(row.second)return row.second.state==='unknown'?status('review','第二封发送结果待核对'):
    status('scheduled',row.second.state==='sending'?'第二封发送中':'第二封已排程');
  const delay=row.purpose==='editor'?5:2;
  return remind(new Date(stamp+delay*86400000).toISOString().slice(0,10));
}

export function ledger(site,source,now=Date.now()){
  const today=local(now).slice(0,10),accounts=new Map(),groups=new Map(),latest=new Map(),blocks=new Map();
  const stops=new Set(source.stops.map(r=>norm(r.email)));
  for(const box of [...source.legacyBoxes,...source.boxes]){
    box.account=norm(box.account);box.last_success=date(box.last_success);box.error=!!box.error;
    accounts.set(box.account,box);
  }
  const labels=structuredClone(stages);
  for(const s of source.stages)if(['editor','prospect'].includes(s.kind))labels[s.kind][s.code]=s.label;
  const scheduled=new Map((source.scheduled||[]).map(d=>[key(d.account,norm(d.parent_mid)),d]));
  const overrides=new Map(source.sales.map(r=>[JSON.stringify([norm(r.account),norm(r.contact),r.project,r.candidate]),r]));
  const archived=source.links?.archivedEmails;
  // A buyer can have several live inquiries at once. Only a direct reply or
  // a verified CRM link can connect separate subjects for reminder purposes.
  const responseKey=(person,m)=>{
    const deal=m.deal_id||source.links?.match(m.peer,'',m.mid)?.id;
    return deal?person+'\ndeal:'+deal:'';
  };
  const messages=combine(source.legacy,source.cloud,source.links?.muted,archived);
  // Keep the original key for the earliest project, or the one with a saved action.
  // Only a verified link or a direct reply can split a repeated subject by project.
  const projects=new Map(),anchors=new Map();
  for(const e of source.changes)if(!anchors.has(key(e.account,e.thread)))anchors.set(key(e.account,e.thread),String(e.anchor));
  for(let i=messages.length-1;i>=0;i--){
    const m=messages[i];
    if(m.nonLead||accounts.get(m.account)?.purpose!=='customer')continue;
    const deal=m.deal_id||source.links?.match(m.peer,'',m.mid)?.id||(!m.separate&&m.parent&&source.links?.match(m.peer,'',m.parent)?.id);
    if(!deal)continue;
    const k=key(m.account,m.thread);
    if(!projects.has(k))projects.set(k,{first:deal,letters:[]});
    const project=projects.get(k);
    if(anchors.get(k)===String(m.id))project.first=deal;
    project.letters.push([m,deal]);
  }
  for(const {first,letters} of projects.values())for(const [m,deal] of letters){
    if(deal!==first)m.thread+='\ndeal:'+deal;
  }
  let reviewMail=0;
  for(const m of messages){
    if(!accounts.has(m.account))accounts.set(m.account,{account:m.account,purpose:'mixed',last_success:'',error:true});
    const k=key(m.account,m.thread),person=turn(m.account,m.peer),line=m.from_addr+' '+m.subject;
    if(!groups.has(k))groups.set(k,{account:m.account,thread:m.thread,messages:[],history:[]});
    const group=groups.get(k);
    m.bounce=m.category==='bounce'||bounce.test(line);
    m.bot=m.category==='auto'||auto.test(line);
    if(m.bounce)group.blocked='疑似退信';
    if(stops.has(m.peer))blocks.set(person,'不再联系');
    const incoming=m.folder==='inbox'&&!m.bot&&!m.bounce&&m.peer;
    if(incoming&&optout.test(m.subject))blocks.set(person,'疑似退订');
    // Apply safety blocks above even when the message itself is not a lead.
    if(m.nonLead||m.recycled||archived?.has(m.peer)||source.links?.muted?.has(m.mid)||m.deal_id&&source.links?.deal(m.deal_id)?.removed)continue;
    if(m.awaitingReview)reviewMail++;
    if(incoming&&!m.hold){
      const project=responseKey(person,m);
      for(const id of [person,project||m.parent&&person+'\nmid:'+m.parent]){
        if(id&&!latest.has(id))latest.set(id,m.date);
      }
    }
    delete m.parent;
    group.messages.push(m);
  }
  for(const e of source.changes){
    const row=groups.get(key(e.account,e.thread));
    if(!row)continue;
    row.version??=e.id;
    row.history.push({at:e.at,anchor:e.anchor,action:e.action,...JSON.parse(e.fields)});
  }
  for(const e of source.events)groups.get(key(e.account,e.thread))?.history.push(e);
  for(const e of source.records)groups.get(key(e.account,e.thread))?.history.push({...e,action:'outreach',at:e.changed});
  const threads=[];
  for(const row of groups.values()){
    if(!row.messages.length)continue;
    const {messages,history,account,thread}=row,turns=messages.filter(m=>!m.bot&&!m.bounce);
    const last=turns[0]||messages[0],peer=last.peer;
    row.anchor=last.id;row.version??=0;row.peer=peer;row.date=last.date;
    row.subject=last.subject;row.name=last.name;row.sent=turns.find(m=>m.folder==='sent')?.date||'';
    row.ambiguous=turns.some(m=>m.ambiguous||m.peer!==peer||(m.folder==='sent'&&addresses(m.to_addr).length>1));
    row.override=history.find(e=>e.action==='purpose')?.purpose||'auto';
    const defaultPurpose=accounts.get(account).purpose;
    const deal=turns.find(m=>m.deal_id)?.deal_id||0;
    const linked=closedOrder(last,source.links);
    if(linked?.removed)continue;
    if(last.hold&&!linked&&!last.stage&&!turns.some(m=>m.folder==='sent'))continue;
    if(!source.overview)for(const m of messages)delete m.refs;
    if(linked){row.closed=true;row.stage=linked.stage;row.deal_id=linked.id;}
    row.purpose=linked?'customer':row.override!=='auto'?row.override:deal?'customer':
      Object.hasOwn(stages,defaultPurpose)?defaultPurpose:'review';
    if(last.folder==='sent'&&last.mid)row.second=scheduled.get(key(account,norm(last.mid)));
    const blocked=row.blocked||turns.map(m=>blocks.get(turn(account,m.peer))).find(Boolean);
    const person=turn(account,peer);
    const latestReply=row.purpose==='customer'?
      [latest.get(responseKey(person,last)),latest.get(person+'\nmid:'+last.mid)].find(d=>d>last.date):latest.get(person);
    Object.assign(row,follow(row,turns,history,blocked,latestReply,today));
    if(last.hold&&!linked&&row.status!=='blocked'){
      row.status=row.stage='review';row.due='';row.label='待核对来信，不自动提醒';
    }
    const manualStage=history.find(e=>e.action==='stage');
    if(!linked&&row.purpose==='customer'&&manualStage?.stage==='excluded'&&row.status!=='blocked'){
      row.status='closed';row.due='';row.label='已标为非客户';
    }
    // A removal applies only to the latest real message at that time. A new reply
    // must surface, without reviving reminders on a verified closed CRM order.
    const change=history.find(e=>e.action==='trash'||e.action==='restore');
    if(!linked&&!row.second&&row.purpose==='customer'&&change?.action==='trash'&&String(change.anchor)===String(row.anchor)){
      row.trashed=true;
      row.status='trashed';row.label='已移入业务进展回收站';row.due='';
    }
    if(source.overview||linked||last.hold){threads.push(row);continue;}
    const kind=row.purpose;
    if(kind==='editor'||kind==='prospect'){
      row.record=history.find(e=>e.action==='outreach'&&e.kind===kind)||{};
      const stage=row.record.stage;
      row.stage=row.status==='blocked'?'blocked':row.status==='closed'?'paused':
        row.status==='replied'&&['unanswered','followed'].includes(stage)?'replied':
        stage||(['waiting','due','scheduled'].includes(row.status)?'unanswered':row.status);
    }else if(kind==='customer'){
      const old=overrides.get(JSON.stringify([account,peer,deal,0]));
      row.manual=manualStage?manualStage.stage:old?.latest===last.id?old.stage:'';
      const signal=turns.find(m=>Object.hasOwn(stages.customer,m.stage)&&m.stage!=='review');
      row.stage=row.manual||signal?.stage||'review';
    }
    threads.push(row);
  }
  return {site,today,accounts:[...accounts.values()],stages:labels,threads,reviewMail};
}
