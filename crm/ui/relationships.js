const companyProjects=new Map(),companyPeople=new Map();
const companyName=value=>String(value||'').normalize('NFKC').trim().replace(/\s+/g,' ');
const companyId=value=>companyName(value).toLowerCase();
// An unnamed team is only a visual group, never a confirmed company.
function pendingTeam(c){
  if(!c||companyName(c.company))return;
  const projects=customerDeals.get(c.id);
  if(projects?.length!==1)return;
  const project=projects[0],owner=customers.get(project.customer_id);
  const domain=(c.email||'').toLowerCase().split('@')[1];
  if(!domain||/^(?:gmail|googlemail|icloud|hotmail|outlook|live|msn|yahoo|aol|protonmail|proton|qq|163|126|foxmail|sina|yeah|gmx|mail|me|mac|yandex)\./.test(domain))return;
  if(!owner||companyName(owner.company)||customerDeals.get(owner.id)?.length!==1||
    !owner.email?.toLowerCase().endsWith('@'+domain))return;
  return {key:-project.id,title:domain+' · 同单待补公司'};
}
const customerKey=c=>companyId(c.company)||pendingTeam(c)?.key||c.id;
function companyGroups(list,contact){
  const groups=new Map();
  for(const row of list)addRelated(groups,customerKey(contact(row)),row);
  return groups;
}
function firmCounts(list,company){
  const names=new Set();
  let missing=0;
  for(const row of list){
    const id=companyId(company(row));
    if(id)names.add(id);else missing++;
  }
  return {named:names.size,missing};
}
function contactCount(rows,company=r=>r.company){
  const {named,missing}=firmCounts(rows,company);
  return named+' 家公司 · '+rows.length+' 位联系人'+(missing?' · '+missing+' 位待补公司':'');
}
function projectCount(rows,won=false){
  const {named,missing}=firmCounts(rows,d=>customers.get(d.customer_id).company);
  return named+' 家 · '+rows.length+(won?' 单':' 条询盘')+(missing?' · '+missing+' 条待补公司':'');
}
function contactSwitcher(panel,c){
  const members=companyPeople.get(customerKey(c));
  if(!members||members.length<2)return;
  const group=el('div',null,'company-switch');
  const named=!!companyName(c.company),title=named?'同公司联系人':'同单联系人';
  group.setAttribute('role','group');group.setAttribute('aria-label',title);
  group.append(el('small',title));
  for(const person of members){
    const same=members.some(other=>other.id!==person.id&&other.name===person.name);
    const name=(same&&person.email?person.email:person.name||person.email)||'联系人 #'+person.id;
    const button=btn(name,()=>switchTo('customers',person.id),'','link');
    button.setAttribute('aria-pressed',String(person.id===c.id));
    button.title=person.email||name;group.append(button);
  }
  panel.append(group);
  const projects=companyProjects.get(customerKey(c))||[];
  if(!projects.length)return;
  const box=el('details',null,'company-projects');
  const won=projects.filter(d=>d.stage==='won').length;
  box.append(el('summary',(named?'公司询盘 ':'关联询盘 ')+projects.length+' 条 · 成交 '+won+' 单'));
  for(const d of projects){
    const link=btn('',()=>switchTo('deals',d.id),'','link');
    link.append(el('strong',d.title),el('small',stage[d.stage]+' · '+customers.get(d.customer_id).name));
    box.append(link);
  }
  panel.append(box);
}
// Only confirmed participants belong here. Similar company names are not a link.
function customerHistory(panel,customer){
  const local=row=>!row.site||row.site===site;
  const projects=[...new Set(customerDeals.get(customer.id)||[])].filter(local);
  if(!projects.length){panel.append(el('h4','关联询盘'),el('small','暂无询盘'));return;}
  const events=[],today=dateAfter();
  let open=0,late=0;
  for(const d of projects){
    const role=dealParticipants(d).find(p=>p.customer_id===customer.id).role;
    const next=dealNextStep(d,today);
    if(!closed(d.stage))open++;
    if(next?.late)late++;
    events.push({type:'deals',at:d.created,deal:d,title:d.title,kind:'询盘 · '+stage[d.stage],
      text:participantLabel(role)+(customer.id===d.customer_id?'（主）':'')+(next?' · '+next.text:''),late:next?.late});
    for(const q of dealQuotes.get(d.id)||[])if(local(q)){
      events.push({type:'quotes',at:q.created,deal:d,quote:q,title:quotation(q)+' · '+q.currency+' '+q.total,
        kind:'报价 · '+statusText[q.status]+(!q.is_latest?' · 历史版本':q.expired?' · 已过期':''),text:d.title});
    }
    for(const log of dealLogs.get(d.id)||[])if(local(log)){
      events.push({type:'logs',at:log.created,deal:d,title:d.title,kind:channels[log.channel]+'跟进',text:log.text,log});
    }
    const thread=threadFor(d);
    if(thread&&local(thread)&&(!thread.deal_id||thread.deal_id===d.id)){
      events.push({type:'mail',at:thread.last,deal:d,title:thread.title||d.title,kind:'邮件需求 · '+thread.count+' 封',
        text:d.title,thread:true});
    }
    for(const m of dealEmails.get(d.id)||[])if(local(m)){
      events.push({type:'mail',at:m.date,deal:d,mail:m,title:m.subject||'（无主题）',
        kind:'旧索引 · '+(m.folder==='sent'?'发件':'收件'),text:d.title+' · '+m.peer});
    }
  }
  events.sort((a,b)=>(b.at||'').localeCompare(a.at||''));
  const timeline=el('ol',null,'activity'),filters=el('div',null,'profile-filters');
  timeline.id='customerTimeline';
  filters.setAttribute('role','group');filters.setAttribute('aria-label','客户时间线筛选');
  const links={all:'全部',deals:'询盘',quotes:'当前报价',logs:'跟进',mail:'邮件'};
  const matches=(event,key)=>key==='all'||event.type===key&&(!event.quote||event.quote.is_latest);
  function show(key){
    for(const b of filters.children)b.setAttribute('aria-pressed',String(b.dataset.kind===key));
    timeline.replaceChildren();
    const rows=events.filter(e=>matches(e,key));
    if(key==='deals')rows.sort((a,b)=>closed(a.deal.stage)-closed(b.deal.stage)||
      (a.deal.due||'9999').localeCompare(b.deal.due||'9999'));
    for(const item of rows){
      const li=el('li');
      const target=item.mail?el('a',item.title,'link'):btn(item.title,()=>{
        if(item.quote)switchTo('quotes',item.quote.id);
        else switchTo('deals',item.deal.id);
        const where=item.thread?'threadHistory':item.log?'profileLog-'+item.log.id:'summary';
        ($(where)||panel).scrollIntoView({block:'start'});
      },'','link');
      if(item.mail)target.href=emailUrl(item.mail.id);
      li.append(el('time',item.at||'时间未知'),el('b',item.kind));
      if(item.log)li.append(deleteLogButton(item.log));
      li.append(target);
      if(item.text)li.append(el('p',item.text,item.late?'warn':''));
      timeline.append(li);
    }
  }
  for(const [key,name] of Object.entries(links)){
    const count=events.filter(e=>matches(e,key)).length;
    if(!count)continue;
    const b=btn(name+(key==='all'||key==='mail'?'':' '+count),()=>show(key),'','link');
    b.dataset.kind=key;
    filters.append(b);
  }
  const scope=companyPeople.get(customerKey(customer))?.length>1?'此联系人时间线':'客户时间线';
  panel.append(el('h4',scope+' · '+open+' 项进行中'+(late?' · '+late+' 项逾期':'')),filters,timeline);
  show('all');
}
function companyKey(d){
  return customerKey(customers.get(d.customer_id));
}
function indexParticipants(){
  companyProjects.clear();
  companyPeople.clear();
  for(const d of deals.values()){
    for(const p of dealParticipants(d))addRelated(customerDeals,p.customer_id,d);
  }
  for(const c of state.customers)addRelated(companyPeople,customerKey(c),c);
  for(const d of deals.values())addRelated(companyProjects,companyKey(d),d);
}
function contactLine(deal) {
  const count=dealParticipants(deal).length;
  return label(customers.get(deal.customer_id))+(count>1?' · 共 '+count+' 位联系人':'');
}
function contactMatch(deal,email){
  return !!email&&dealParticipants(deal).some(({customer_id})=>
    customers.get(customer_id)?.email?.toLowerCase()===email.toLowerCase());
}
function contactTerms(deal){
  const terms=dealParticipants(deal).map(({customer_id,role})=>{
    const c=customers.get(customer_id);
    return c?[c.name,c.company,c.phone,c.email,c.country,participantLabel(role)].join(' '):'';
  });
  const t=threadFor(deal);
  if(t)terms.push(t.product,t.title,...t.people.filter(p=>p.kind!=='review').map(p=>p.email));
  return terms;
}
function threadFor(d){
  const thread=mailThreads.get(d.thread_id);
  if(thread?.customer_id&&hasParticipant(d,thread.customer_id))return thread;
}
function threadEditor(deal,thread){
  if(!deal?.thread_id&&!thread)return null;
  const note=el('label',null,'full thread-editor');
  const detach=el('input');detach.type='checkbox';
  note.append(detach,document.createTextNode('解除邮件需求关联 · '+(thread?.title||threadFor(deal)?.title||'原需求')));
  $('fields').append(note);
  return detach;
}
function threadDetails(panel,d){
  const t=threadFor(d);
  if(t){
    const history=el('section');history.id='threadHistory';
    history.append(el('h4','本单邮件需求 · '+t.count+' 封'),el('strong',t.title));
    for(const p of t.people){
      const known=contactMatch(d,p.email);
      const caption=known?'已关联':p.kind==='contact'?'往来':p.kind==='cc'?'同域抄送':'待核对，未关联';
      const item=el('p',caption+'　'+p.email,p.kind==='review'&&!known?'warn':'');
      if(!known){
        const saved=cardCustomer(p.email);
        if(saved?.archived)item.append(btn('已删除 · 查看 CRM 回收站',()=>recycle(),'','link'));
        else if(saved)item.append(btn('选择职责并关联',()=>linkContact(saved,null,d),'','link'));
        else item.append(btn('核对并建档',()=>{
          customerForm();
          const f=$('form').elements;
          f.namedItem('email').value=p.email;
          if(p.kind!=='review')f.namedItem('company').value=t.company||'';
          $('formHint').textContent='请核对邮箱、姓名和公司。保存客户后可从客户详情点「关联已有询盘」，选择本单和职责。';
        },'','link'));
      }
      history.append(item);
    }
    for(const e of t.events){
      const row=el('div',null,'event');
      row.append(el('small',e.date?.slice(0,10)+' · '+(e.folder==='sent'?'发给 ':'收到 ')+e.email),el('p',e.summary||e.subject));
      history.append(row);
    }
    panel.append(history);
  }else if(d.thread_id)panel.append(el('p','原邮件需求暂不可用，请刷新登记表并核对客户。','muted'));
  const peers=companyProjects.get(companyKey(d)).filter(r=>r.id!==d.id);
  if(peers.length){
    const block=el('section');block.id='companyDeals';
    block.append(el('h4','同一客户的其他询盘 · '+peers.length));
    for(const r of peers)block.append(btn(r.title+' · '+stage[r.stage],()=>switchTo('deals',r.id),'','link'));
    panel.append(block);
  }
}
function linkContact(contact,thread,target){
  if(!contact||contact.archived||contact.site!==site||customers.get(contact.id)!==contact)return;
  const choices=state.deals.filter(d=>d.site===site&&(thread?!d.thread_id:!hasParticipant(d,contact.id)));
  if(!choices.length){
    notice(thread?'没有尚未关联邮件需求的询盘，可为此需求新建询盘。':state.deals.length?'此联系人已在当前品牌的全部询盘中。':'当前品牌尚无询盘，请先创建第一张询盘。');
    return;
  }
  const revision=state.revision;
  const dialog=el('dialog');
  dialog.id='joinDeal';dialog.setAttribute('aria-labelledby','joinTitle');
  const title=el('h2','关联已有询盘 · '+brand);title.id='joinTitle';
  const form=el('form'),body=el('div',null,'join-body');
  body.append(title,el('p',label(contact)+(contact.email?' · '+contact.email:'')));
  const search=field('filter','搜索询盘','','search',false,body);
  search.placeholder='编号、订单号、标题、公司或联系人';
  const project=el('fieldset');
  project.id='joinChoice';
  body.append(project);
  const role=field('role','这位联系人在本单的职责','',{},true,body);
  role.id='joinRole';
  role.append(new Option('请选择职责',''));
  options(role,participantRoles);
  const hint=el('p','','muted'),error=el('p','','error');
  error.id='joinError';
  error.setAttribute('role','alert');
  const buttons=el('div',null,'tools');
  const cancel=btn('取消',()=>dialog.close(),'joinCancel');
  const confirm=el('button','确认关联','btn primary');confirm.id='joinConfirm';confirm.type='submit';
  buttons.append(cancel,confirm);
  function selectedDeal(){
    const id=Number(project.querySelector('input:checked')?.value);
    return choices.find(d=>d.id===id);
  }
  function update(){
    const d=selectedDeal();
    error.textContent='';
    role.parentElement.hidden=!d||hasParticipant(d,contact.id);
    role.required=!role.parentElement.hidden;
    confirm.disabled=!d||role.required&&!role.value;
    hint.textContent=d?'主联系人仍为 '+label(customers.get(d.customer_id))+'。仅增加本单的联系人，不改报价和跟进记录。':'核对订单后再关联。每张询盘可有不同的联系分工。';
    if(thread)hint.textContent='关联邮件需求「'+thread.title+'」。请核对公司、产品和编号。不会改动报价和跟进。';
  }
  search.oninput=()=>{
    const key=search.value.trim().toLowerCase();
    const matches=choices.filter(d=>'#'+d.id===key||String(d.id)===key||
      [d.title,orderPanel.number(d.id),...contactTerms(d)].join(' ').toLowerCase().includes(key));
    project.replaceChildren(el('legend','选择询盘 · '+matches.length));
    if(!matches.length)project.append(el('p','未找到匹配的询盘','muted'));
    for(const d of matches){
      const row=el('label'),radio=el('input'),details=el('span');
      radio.type='radio';radio.name='project';radio.value=d.id;
      details.append(el('strong',['#'+d.id,orderPanel.number(d.id),stage[d.stage]].filter(Boolean).join(' · ')),
        el('span',d.title),el('small',label(customers.get(d.customer_id))));
      row.append(radio,details);project.append(row);
    }
    project.scrollTop=0;
    update();
  };
  project.onchange=role.onchange=update;
  search.oninput();
  if(target){
    const radio=project.querySelector('input[value="'+target.id+'"]');
    if(radio)radio.checked=true;
    update();
  }
  body.append(hint,error);
  form.append(body,buttons);
  dialog.append(form);document.body.append(dialog);
  dialog.onclose=()=>dialog.remove();
  dialog.oncancel=e=>{if(cancel.disabled)e.preventDefault();};
  form.onsubmit=async e=>{
    e.preventDefault();
    const d=selectedDeal();
    if(!d||confirm.disabled)return;
    if(state.revision!==revision){error.textContent='资料已变更，请刷新后重新选择。';return;}
    const {id,customer_id,title,stage,source,next_step,due,note,specs}=d;
    const contacts=[...dealParticipants(d)];
    if(!hasParticipant(d,contact.id))contacts.push({customer_id:contact.id,role:role.value});
    confirm.disabled=cancel.disabled=search.disabled=project.disabled=role.disabled=true;
    try{
      await api('crm/deal',{id,customer_id,title,stage,source,next_step,due,note,specs,contacts,thread_id:thread?.id});
      dialog.close();
      await load();switchTo('deals',id);notice('已将 '+contact.name+' 关联到「'+title+'」。');
    }catch(err){
      if(dialog.open)report('joinError',err);
      else notice('关联已保存，请刷新查看询盘。',true);
    }finally{
      cancel.disabled=false;
      if(dialog.open)cancel.textContent='关闭';
    }
  };
  dialog.showModal();search.focus();
  project.querySelector(':checked')?.scrollIntoView({block:'nearest'});
}
