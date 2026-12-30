function reminderDate(due,today=dateAfter()){
  if(!due)return '设置提醒';
  if(due<today)return '逾期 · '+due;
  if(due===today)return '今天到期';
  if(due===dateAfter(1))return '明天';
  return due;
}
function reminderShortcut(target,row,today=dateAfter()){
  const labelText=reminderDate(row.due,today);
  const b=btn(labelText,e=>{
    e.stopPropagation();
    openFollow(target,row);
  },'','remind-shortcut');
  b.title=[row.next_step,row.due,'点击设置跟进提醒'].filter(Boolean).join(' · ');
  b.setAttribute('aria-label',(target==='customer'?label(row):row.title)+' · '+labelText);
  b.setAttribute('aria-haspopup','dialog');
  if(row.due&&row.due<=today)b.classList.add('remind-due');
  return b;
}
function reminderCell(tr,row){
  if(view==='quotes')return;
  const contact=view==='customers'?row:row.contactReminder;
  if(!contact&&closed(row.stage))return;
  const cell=tr.lastElementChild;
  if(view!=='customers')cell.replaceChildren();
  cell.append(reminderShortcut(contact?'customer':'deal',contact||row));
}
function reminderPanel(target,row){
  const panel=el('section',null,'follow-panel');
  const text=el('div'),actions=el('div');
  const due=row.due;
  if(due){
    text.append(el('strong','下次跟进 · '+reminderDate(due),due<=dateAfter()?'warn':''),
      el('span',row.next_step));
  }else text.append(el('strong',target==='customer'?'客户跟进':'询盘跟进'));
  if(row.last_followed)text.append(el('small','上次跟进 '+row.last_followed));
  actions.append(btn(due?'改期':'设置提醒',()=>openFollow(target,row),'crmRemind'));
  if(due)actions.append(btn('已跟进',()=>openFollow(target,row,'done'),'crmDone'));
  panel.append(text,actions);
  return panel;
}
function openFollow(target,row,action='set'){
  if(target==='deal'&&closed(row.stage)){
    notice('已成交或关闭的询盘不能安排跟进，可在客户档案设置提醒。',true);
    return;
  }
  const dialog=$('followDialog'),form=$('followForm'),date=$('followDate'),note=$('followNote');
  const save=$('followSave'),days=$('followDays'),customer=target==='customer';
  const name=customer?label(row):row.title+' · '+contactLine(row);
  $('followWho').textContent=brand+' · '+(customer?'客户':'询盘')+' #'+row.id+' · '+name;
  $('followPrevious').textContent=row.due?'当前安排　'+row.due+' · '+row.next_step:'';
  date.min=dateAfter();
  const selectDate=()=>{
    for(const b of days.children)b.setAttribute('aria-pressed',date.value===dateAfter(+b.dataset.days));
  };
  days.replaceChildren();
  for(const n of [0,1,3,7,14]){
    const b=btn(n===0?'今天':n===1?'明天':n+' 天后',()=>{date.value=dateAfter(n);selectDate()});
    b.dataset.days=n;
    days.append(b);
  }
  date.oninput=selectDate;
  function mode(next){
    action=next;
    const set=action==='set',clear=action==='clear';
    $('followHeading').textContent=set?(row.due?'调整跟进提醒':'设置跟进提醒'):clear?'取消这条提醒？':'标记已跟进';
    $('followDateLabel').textContent=set?'提醒日期 · 北京时间':'下次提醒日期 · 北京时间（选填）';
    $('followInputs').hidden=$('followInputs').disabled=clear;
    date.required=set;
    date.value=set?(row.due?row.due<date.min?date.min:row.due:dateAfter(1)):'';
    note.value=set?row.next_step||'':'';
    selectDate();
    $('followHint').textContent=set?'到期当天在首页和「跟进提醒」中提示。仅提醒自己，不会给客户发信。':
      clear?'仅取消当前安排，不记为已跟进，也不会改动询盘阶段。':'留空日期将结束本次提醒。选新日期可同时约定下次跟进。';
    $('followError').textContent='';
    $('followDone').hidden=$('followClear').hidden=!set||!row.due;
    save.textContent=set?'保存提醒':clear?'确认取消提醒':'确认已跟进';
  }
  mode(action);
  let editing;
  function review(next){
    editing={date:date.value,note:note.value};
    mode(next);
    if(next==='clear')$('followCancel').focus();
    else date.focus();
  }
  function back(){
    if(!editing)return dialog.close();
    mode('set');
    date.value=editing.date;note.value=editing.note;editing=null;
    selectDate();date.focus();
  }
  $('followDone').onclick=()=>review('done');
  $('followClear').onclick=()=>review('clear');
  $('followCancel').onclick=back;
  dialog.oncancel=e=>{e.preventDefault();if(!form.inert)back()};
  form.onsubmit=async e=>{
    e.preventDefault();
    if(form.inert)return;
    if(!date.value&&note.value.trim()){
      $('followError').textContent='填写下一步后，请选择下次提醒日期。';date.focus();return;
    }
    form.inert=true;
    try{
      const due=date.value;
      await api('crm/followup',{target,id:row.id,action,due,next_step:due?note.value.trim():''});
      dialog.close();
      await load();
      render();
      notice(name+' · '+(action==='done'?'已跟进':'')+(due?(action==='done'?'，':'')+'下次提醒 '+due:action==='clear'?'已取消提醒。':'。'));
    }catch(err){
      if(dialog.open)report('followError',err);
      else notice('已提交，列表刷新失败，请重新核对。',true);
    }finally{form.inert=false;}
  };
  dialog.showModal();
}
