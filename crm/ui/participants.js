const participantRoles={procurement:'采购',technical:'技术',finance:'财务',decision:'决策',logistics:'物流',other:'其他'};
function participantLabel(role){return participantRoles[role]||'其他'}
function dealParticipants(d){return d?.contacts?.length?d.contacts:d?[{customer_id:d.customer_id,role:'other'}]:[]}
function hasParticipant(d,id){return dealParticipants(d).some(p=>p.customer_id===id)}
function participantDetails(d){
  const box=el('section',null,'participant-panel'),head=el('div',null,'between'),list=el('div');
  list.id='participantList';
  const people=dealParticipants(d);
  head.append(el('strong','本单联系人 · '+people.length),btn('管理联系人',()=>dealForm(d),'manageParticipants','link'));
  for(const p of people){
    const c=customers.get(p.customer_id),row=el('div',null,'participant-item');
    const line=el('div',null,'between');
    line.append(c.archived?el('span',c.name+'（已删除）'):btn(c.name,()=>switchTo('customers',c.id),'','link'),el('small',participantLabel(p.role)+(c.id===d.customer_id?' · 主联系人':''),'participant-badge'));
    row.append(line);
    if(c.company)row.append(el('small',c.company));
    if(c.email||c.phone)row.append(el('small',[c.email,c.phone].filter(Boolean).join(' · ')));
    const history=!c.archived&&participantHistory(c);
    if(history)row.append(history);
    list.append(row);
  }
  box.append(head,list);
  return box;
}
function contactKey(text){
  return String(text||'').normalize('NFKD').replace(/\p{M}/gu,'').toLowerCase().trim();
}

// Search text is never a customer ID. Only an explicit choice changes the submitted value.
function contactPicker(field,id,index,inputs,locked,update){
  const caption=field.parentElement,root=el('div',null,'contact-picker'),control=el('div',null,'contact-control');
  const input=el('input'),detail=el('small'),popup=el('div',null,'contact-popup');
  const count=el('div',null,'contact-count'),list=el('div',null,'contact-list');
  const toggle=btn('',()=>{},null,'contact-toggle');
  input.id=id;input.type='text';input.autocomplete='off';input.spellcheck=false;
  input.placeholder='搜索姓名、公司、邮箱或电话';
  input.setAttribute('role','combobox');input.setAttribute('aria-autocomplete','list');
  input.setAttribute('aria-expanded','false');input.setAttribute('aria-controls',id+'List');
  input.setAttribute('aria-describedby',id+'Info');input.required=!locked;input.readOnly=!!locked;
  caption.htmlFor=id;detail.id=id+'Info';list.id=id+'List';list.setAttribute('role','listbox');
  list.setAttribute('aria-label','联系人搜索结果');count.setAttribute('role','status');
  caption.before(root);control.append(input,toggle,popup);popup.append(count,list);
  root.append(caption,control,detail,field);
  let editing=false,results=[],active=-1;
  function close(){
    popup.hidden=true;input.setAttribute('aria-expanded','false');input.removeAttribute('aria-activedescendant');
    results=[];list.replaceChildren();active=-1;
  }
  function restore(){
    close();editing=false;input.setCustomValidity('');
    const c=customers.get(Number(field.value));
    input.value=c?label(c):'';
    detail.textContent=[locked?'已锁定':'',c?.email,c?.phone].filter(Boolean).join(' · ');
    detail.hidden=!detail.textContent;detail.classList.remove('warn');
    toggle.textContent='⌄';toggle.hidden=!!locked;
    toggle.setAttribute('aria-label','展开联系人名单');toggle.removeAttribute('data-clear-contact');
  }
  function choose(c){
    if(locked||inputs().some(s=>s!==field&&s.value===String(c.id)))return;
    field.value=String(c.id);restore();update();input.focus();
  }
  function more(){
    const fragment=document.createDocumentFragment();
    const start=list.childElementCount,end=Math.min(start+30,results.length);
    for(let i=start;i<end;i++){
      const c=results[i].contact,row=el('div',null,'contact-option');
      row.id=id+'Choice'+i;row.setAttribute('role','option');
      row.setAttribute('aria-selected',String(field.value===String(c.id)));
      row.append(el('strong',label(c)),el('small',[c.email,c.phone,'#'+c.id].filter(Boolean).join(' · ')));
      row.onclick=()=>choose(c);fragment.append(row);
    }
    list.append(fragment);
  }
  function show(){
    if(locked)return;
    const q=editing?contactKey(input.value):'',terms=q.split(/\s+/).filter(Boolean);
    const excluded=new Set(inputs().filter(s=>s!==field).map(s=>s.value));
    const digits=/^[+\d().\s-]+$/.test(q)?q.replace(/\D/g,''):'';
    results=index.filter(c=>!excluded.has(String(c.contact.id))&&
      (terms.every(t=>c.key.includes(t))||digits&&c.phone.includes(digits)));
    count.textContent=results.length?'匹配 '+results.length+' 位联系人':'未找到匹配的联系人，换个关键词试试';
    active=-1;input.removeAttribute('aria-activedescendant');
    list.replaceChildren();more();list.scrollTop=0;
    popup.hidden=false;input.setAttribute('aria-expanded','true');
    const rect=control.getBoundingClientRect(),bounds=$('editor').getBoundingClientRect();
    const below=Math.min(bounds.bottom,window.visualViewport?.height||innerHeight)-rect.bottom-64;
    const above=rect.top-bounds.top;
    const up=below<190&&above>below;
    popup.classList.toggle('above',up);
    popup.style.width=Math.min(428,bounds.right-rect.left-18)+'px';
    list.style.maxHeight=Math.max(90,Math.min(278,(up?above:below)-44))+'px';
  }
  list.onscroll=()=>{if(list.scrollHeight-list.scrollTop-list.clientHeight<120)more();};
  popup.onpointerdown=toggle.onpointerdown=e=>e.preventDefault();
  input.onclick=()=>{if(popup.hidden)show();if(!editing)input.select();};
  input.onfocus=()=>{if(!editing)input.select();};
  input.onblur=()=>{if(editing&&!input.value.trim()){restore();update();}else close();};
  input.oninput=()=>{
    editing=true;
    toggle.textContent='×';toggle.dataset.clearContact='';toggle.setAttribute('aria-label','清空搜索');
    input.setCustomValidity('请从搜索结果中选择联系人。');
    detail.hidden=false;detail.classList.add('warn');
    detail.textContent=field.value?'尚未更换，按 Esc 恢复原选择':'请从结果中选择联系人';
    update();show();
  };
  toggle.onclick=()=>{
    const wasOpen=!popup.hidden;
    if(editing){input.value='';input.focus();show();return;}
    input.focus();input.select();if(wasOpen)close();else show();
  };
  input.onkeydown=e=>{
    if(locked||e.isComposing||e.keyCode===229)return;
    if(e.key==='Escape'&&(editing||!popup.hidden)){
      e.preventDefault();e.stopPropagation();restore();update();input.select();return;
    }
    if(e.key==='Enter'&&!popup.hidden){
      e.preventDefault();
      if(active!==-1)choose(results[active].contact);
      else if(editing&&input.value.trim()&&results.length===1)choose(results[0].contact);
      else if(results.length>1)count.textContent='有多个匹配，请点选或用方向键选择后按回车';
      return;
    }
    if(!['ArrowUp','ArrowDown'].includes(e.key))return;
    e.preventDefault();if(popup.hidden)show();
    if(!results.length)return;
    list.children[active]?.classList.remove('highlight');
    active=Math.max(0,Math.min(results.length-1,active+(e.key==='ArrowUp'?-1:1)));
    if(active>=list.childElementCount)more();
    const item=list.children[active];item.classList.add('highlight');
    input.setAttribute('aria-activedescendant',item.id);item.scrollIntoView({block:'nearest'});
  };
  restore();
  return {input,restore};
}
function participantEditor(d,customer){
  const members=dealParticipants(d);
  const primary=field('','主联系人职责',members[0]?.role||'other',participantRoles);
  primary.id='primaryRole';primary.removeAttribute('name');
  const box=el('section',null,'full participant-panel'),head=el('div',null,'between'),list=el('div');
  const add=btn('＋ 添加联系人',()=>append(),'addParticipant','link');
  head.append(el('strong','同一询盘的其他联系人'),add);
  list.id='participants';
  const hint=el('small');
  box.append(head,list,hint);
  $('fields').append(box);
  const selects=()=>[customer,...list.querySelectorAll('.participant-id')];
  const locked=d&&(d.has_quotes||dealQuotes.has(d.id)||customers.get(d.customer_id)?.archived);
  const index=state.customers.filter(c=>c.site===site).map(contact=>({
    contact,key:contactKey([contact.name,contact.company,contact.email,contact.phone,'#'+contact.id].join(' ')),
    phone:(contact.phone||'').replace(/\D/g,'')
  }));
  const main=contactPicker(customer,'primarySearch',index,selects,locked,sync);
  let sequence=0;
  function sync(){
    const inputs=selects(),used=new Set(inputs.map(s=>s.value).filter(Boolean));
    const pending=$('fields').querySelector('.contact-control input:invalid');
    add.disabled=!!pending||!index.some(item=>!used.has(String(item.contact.id)))||!customer.value||used.size!==inputs.length;
    hint.textContent=members.some(p=>customers.get(p.customer_id)?.archived)?'已删除的联系人保留原关联。如需调整，请先到 CRM 回收站恢复。':
      index.length===1?'本品牌目前只有一位联系人。可先保存询盘，再从「客户登记表」建档或点「新建客户」，然后关联到本单。':
      used.size!==inputs.length?'请先选好联系人，再添加下一位。':'这里只显示本品牌已建档的联系人。移除关联会保留个人档案。';
    for(const button of list.querySelectorAll('.participant-primary')){
      button.disabled=!!pending||!!locked||!button.closest('.participant-row').querySelector('.participant-id').value||!customer.value;
    }
  }
  function append(p){
    const row=el('div',null,'participant-row');
    const caption=el('label','联系人 *');
    const person=customer.cloneNode(true);
    person.removeAttribute('name');person.removeAttribute('title');person.className='participant-id';
    person.value=p?.customer_id||'';
    caption.append(person);row.append(caption);
    const role=field('','职责',p?.role||'other',participantRoles,true,row);
    role.className='participant-role';role.removeAttribute('name');
    const promote=btn('设为主联系人',()=>{
      const oldId=customer.value,oldRole=primary.value;
      customer.value=person.value;primary.value=role.value;
      person.value=oldId;role.value=oldRole;main.restore();picker.restore();sync();
    },'','link participant-primary');
    if(locked)promote.title='已有报价，不能更换主联系人';
    const remove=btn('移除',()=>{row.remove();sync()},'','link participant-remove');
    const buttons=el('div',null,'participant-actions');
    const archived=customers.get(p?.customer_id)?.archived;
    if(!archived)buttons.append(promote,remove);
    row.append(buttons);list.append(row);
    const picker=contactPicker(person,'extraSearch'+(++sequence),index,selects,archived,sync);
    if(!p){sync();picker.input.focus()}
  }
  for(const p of members.slice(1))append(p);
  sync();
  return ()=>selects().map((s,i)=>({customer_id:Number(s.value),role:i?s.closest('.participant-row').querySelector('.participant-role').value:primary.value}));
}
