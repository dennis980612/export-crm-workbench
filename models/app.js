'use strict';
(()=>{
const $=id=>document.getElementById(id);
const nf=new Intl.NumberFormat('en-US',{maximumFractionDigits:2});
const fmt=n=>n>0&&n<.01?'<0.01':nf.format(n);
const time=ms=>new Date(ms).toLocaleString('zh-CN',{timeZone:'Asia/Shanghai',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false});
const elem=(tag,value,cls)=>{
  const n=document.createElement(tag);
  if(value!=null)n.textContent=value;
  if(cls)n.className=cls;
  return n;
};
let data,period=7,selected=0,busy=false,resetTimer;
function message(s='',type=''){
  const n=$('notice');
  n.hidden=!s;n.className=type;n.textContent=s;
}
async function request(body){
  const r=await fetch('/api/models',{
    cache:'no-store',redirect:'manual',credentials:'same-origin',
    ...(body?{method:'POST',headers:{'Content-Type':'application/json','X-ExportCRM':'1'},body:JSON.stringify(body)}:{})
  });
  if(r.type==='opaqueredirect'||[401,403].includes(r.status))throw Error('登录已过期或无权操作，请重新登录。');
  const result=await r.json().catch(()=>null);
  if(!r.ok||!result?.history?.length||!result?.models?.length)
    throw Error(result?.error||'模型状态暂不可用，请刷新后再试。');
  return result;
}
async function load(payload,progress){
  if(busy)return;
  busy=true;
  $('refresh').disabled=true;
  $('content').setAttribute('aria-busy','true');
  for(const b of document.querySelectorAll('.engines button'))b.disabled=true;
  message(progress||'正在读取用量…');
  try{
    const result=await request(payload);
    data=result;
    message(data.message||'',payload?'ok':'');
  }catch(err){
    if(payload){
      try{data=await request();}catch{data=null;}
    }else data=null;
    message((err instanceof TypeError?'网络连接中断，请刷新核对。':err.message)+
      (payload&&!data?' 未能核实最新状态，请先刷新。':''),'error');
  }finally{
    busy=false;
    $('refresh').disabled=false;
    $('content').removeAttribute('aria-busy');
    $('content').hidden=!data;
    clearTimeout(resetTimer);
    if(data){
      render();
      if(data.resetAt>data.now)resetTimer=setTimeout(()=>{if(!document.hidden&&!$('confirm').open)load();},data.resetAt-data.now+2000);
    }
    if(payload&&$('notice').className==='error')$('notice').scrollIntoView({block:'nearest'});
  }
}
function renderQuota(){
  const {limit,cap}=data,d=data.history[0],account=Number.isFinite(d.accountUsed),used=account?d.accountUsed:d.used,held=account?0:d.held;
  const known=account||d.tracked;
  const headroom=Math.max(0,cap-Math.max(d.used-d.held,d.accountUsed||0)-d.held);
  const stop=data.hit||data.stale;
  $('safety').className=stop?'warn':'';
  $('safety').textContent=data.hit?'已达到 95% 保护线，工作台已停止新的云端 AI 调用和测试。北京时间 08:00 重置。':
    data.stale?'暂时无法核实 Cloudflare 账号用量，工作台已暂停所有新的云端 AI 调用和测试。稍后将自动复查。':
    '每日达到 95%（'+fmt(cap)+' Neurons）时停止全部新 AI 调用。剩余额度不足以预留时会提前拒绝本次请求。';
  const ratio=n=>Math.min(100,Math.max(0,100*n/limit));
  $('stamp').textContent='更新于 '+time(data.now);
  $('source').textContent=account?'Cloudflare 账号 · 可能延迟':'工作台估算';
  $('deskUsage').hidden=!account;
  $('deskUsed').textContent=d.tracked?fmt(d.used):'—';
  $('scope').textContent=account?
    (data.accountAt?'账号同步于 '+time(data.accountAt)+'。':'')+'账号总量已包含工作台用量，两者不相加。其他应用不受此保护线限制。':
    '当前仅显示工作台估算。账号内其他应用也会消耗免费额度，实际余额可能更低。';
  $('maximum').textContent='/ '+fmt(limit)+' Neurons';
  $('used').textContent=known?fmt(used):'—';
  $('percent').textContent=known?fmt(100*used/limit)+'%':'暂无记录';
  $('remaining').textContent=known?fmt(Math.max(0,limit-used)):'—';
  $('headroom').textContent=data.hit?'0':data.stale||!known?'—':fmt(headroom);
  $('reserved').textContent=d.tracked?fmt(d.held):'—';
  $('limitLabel').textContent=fmt(limit);
  $('capLabel').textContent='95% 保护线 '+fmt(cap);
  $('capMark').style.left=ratio(cap)+'%';
  $('consumed').style.width=known?ratio(used-held)+'%':'0';
  $('held').style.width=known?Math.max(0,ratio(used)-ratio(used-held))+'%':'0';
  $('meter').setAttribute('aria-label',account?'账号已用额度':'工作台预计已用额度');
  $('meter').setAttribute('aria-valuemax',String(limit));
  $('meter').setAttribute('aria-valuenow',String(known?Math.min(used,limit):0));
  $('meter').setAttribute('aria-valuetext',known?'已用 '+fmt(used)+' Neurons':'无记录');
}
function renderChart(){
  const source=$('chartScope');
  source.hidden=!data.history.some(d=>Number.isFinite(d.accountUsed));
  if(source.hidden)source.value='desk';
  const account=source.value==='account';
  $('unit').textContent=source.hidden?'工作台估算 · Neurons':'Neurons';
  const history=data.history.slice(0,period);
  selected=Math.min(selected,history.length-1);
  for(const b of document.querySelectorAll('[data-period]'))b.setAttribute('aria-pressed',String(Number(b.dataset.period)===period));
  const max=Math.max(0,...history.map(d=>account?d.accountUsed||0:d.tracked?d.used:0));
  const order=10**Math.floor(Math.log10(max||data.limit));
  const top=max?Math.ceil(max/order)*order:data.limit;
  $('axisTop').textContent=fmt(top);$('axisMid').textContent=fmt(top/2);
  const cols=$('columns');
  cols.dataset.mode=source.value;
  cols.replaceChildren();
  history.forEach((d,i)=>{
    const b=elem('button',null,period===30?'long-edge':'');
    b.dataset.index=i;
    const amount=account?d.accountUsed:d.tracked?d.used:null;
    const title=d.day+' · '+(Number.isFinite(amount)?fmt(amount)+' Neurons':'无记录');
    b.title=title;
    b.setAttribute('aria-label',title);
    if(Number.isFinite(amount)){
      const bars=account?[amount]:data.models.map(m=>d.items.find(x=>x.model===m.id)?.used||0);
      if(d.legacy&&!bars.some(Boolean))bars[0]=amount;
      bars.forEach((n,j)=>{
        if(!n)return;
        const mark=elem('i');mark.dataset.tone=j;
        mark.style.height=Math.min(100,n*100/top)+'%';
        b.append(mark);
      });
      if(!b.childElementCount)b.append(elem('i',null,'empty-mark'));
    }else b.append(elem('i',null,'gap-mark'));
    if(period===7||i===history.length-1||i%6===0)b.append(elem('small',i?d.day.slice(5).replace('-','/'):'今日'));
    b.onclick=()=>select(i);
    b.onkeydown=event=>{
      if(!['ArrowLeft','ArrowRight','Home','End'].includes(event.key))return;
      event.preventDefault();
      select(event.key==='Home'?history.length-1:event.key==='End'?0:i+(event.key==='ArrowLeft'?1:-1),true);
    };
    cols.prepend(b);
  });
  select(selected);
}
function select(i,focus=false){
  selected=Math.min(Math.min(period,data.history.length)-1,Math.max(0,i));
  const d=data.history[selected];
  for(const b of $('columns').children){
    const on=Number(b.dataset.index)===selected;
    b.setAttribute('aria-pressed',String(on));
    b.tabIndex=on?0:-1;
    if(on&&focus)b.focus();
  }
  $('prev').disabled=selected===Math.min(period,data.history.length)-1;
  $('next').disabled=!selected;
  $('selectedDate').textContent=d.day+' 08:00 起';
  const account=$('chartScope').value==='account';
  const total=account?d.accountUsed:d.tracked?d.used:null;
  $('daily').textContent=Number.isFinite(total)?fmt(total)+' Neurons':'无记录';
  const tips=[];
  if(account)tips.push('下方仅含工作台估算'+(d.tracked?' '+fmt(d.used)+' Neurons。':'。'));
  if(!d.tracked)tips.push('当天没有工作台计量记录。');
  else{
    if(d.legacy)tips.push('包含旧版估算用量，部分调用次数未记录。');
    if(d.held)tips.push('含预留 '+fmt(d.held)+' Neurons。');
  }
  $('dayNotice').hidden=!tips.length;
  $('dayNotice').textContent=tips.join(' ');
  $('breakdown').replaceChildren();
  if(!d.tracked)return;
  data.models.forEach((m,j)=>{
    const row=d.items.find(x=>x.model===m.id);
    const line=elem('div'),dot=elem('i'),label=elem('span',m.name);
    dot.dataset.tone=j;label.prepend(dot);
    const calls=d.legacy&&!row?.calls?'次数未记录':fmt(row?.calls||0)+' 次调用'+(row?.tests?' · 含测试 '+fmt(row.tests)+' 次':'');
    const amounts='输入 '+fmt(row?.tokens||0)+(m.outRate?' · 输出 '+fmt(row?.output||0):'')+' tokens';
    line.append(label,elem('small',calls+' · '+amounts),elem('b',fmt(row?.used||0)));
    $('breakdown').append(line);
  });
}
function confirmAction(op,m,chat){
  if(busy||!data)return;
  const current=data.models.find(x=>x.id===(chat?data.chat:data.active));
  const prompts=chat?{
    test:['测试 '+m.name+'？','使用内置示例进行一次翻译核对，消耗共享免费额度，不读取客户邮件。测试通过后仍需单独确认切换。','开始测试'],
    switch:['切换至 '+m.name+'？','所有品牌的 AI 助手和邮件文字处理将从 '+current.name+' 切换为 '+m.name+'。附件识别模型不变。'+(data.chatPaused?'切换后仍保持暂停。':''),'确认切换'],
    pause:['暂停文字调用？','暂停 AI 助手和邮件的新文字模型请求。业务查询和附件识别仍可使用。','确认暂停'],
    resume:['恢复文字调用？','在 AI 助手和邮件文字处理中继续使用 '+m.name+'。','确认恢复']
  }:{
    test:['测试 '+m.name+'？','使用内置模拟图片和扫描 PDF 核对型号、数量、单价，消耗账号共享免费额度，不读取客户邮件。测试通过后仍需单独确认切换。','开始测试'],
    switch:['切换至 '+m.name+'？','所有品牌后续的附件识别将从 '+current.name+' 切换为 '+m.name+'。已保存的识别结果保持不变。'+(data.paused?'切换后仍保持暂停。':''),'确认切换'],
    pause:['暂停附件识别？','所有品牌将暂停自动 OCR 和手动上传识别。已开始的任务仍可完成，现有识别结果和其他邮件同步不受影响。','确认暂停'],
    resume:['恢复附件识别？','所有品牌将使用 '+m.name+' 处理待识别附件。已识别的记录保持不变。','确认恢复']
  };
  const [title,detail,action]=prompts[op],dialog=$('confirm');
  $('question').textContent=title;
  $('effect').textContent=detail;
  $('accept').textContent=action;
  const body={op,revision:data.revision};
  if(chat)body.group='chat';
  if(['test','switch'].includes(op))body.model=m.id;
  dialog.returnValue='';
  dialog.onclose=()=>{
    if(dialog.returnValue==='ok')load(body,op==='test'?'正在测试 '+m.name+'，请稍候…':'正在保存设置…');
  };
  dialog.showModal();
}
function logo(j){
  const host=elem('span',null,'logo'),svg=document.createElementNS('http://www.w3.org/2000/svg','svg');
  const glyph=document.createElementNS(svg.namespaceURI,'path');
  host.dataset.tone=j;
  svg.setAttribute('viewBox','0 0 24 24');svg.setAttribute('aria-hidden','true');
  glyph.setAttribute('d',j?'M2.5 7 12 2l9.5 5L12 12Zm0 5L12 17l9.5-5m-19 5L12 22l9.5-5':'M13.8 2 4 14h6.5L10 22l10-12h-7Z');
  svg.append(glyph);host.append(svg);return host;
}
function renderModels(){
  $('rateDate').textContent=data.priceAt?'上次核对官方价格 '+time(data.priceAt)+'。':'';
  renderGroup(false);
  renderGroup(true);
}
function renderGroup(chat){
  const activeId=chat?data.chat:data.active;
  const active=data.models.find(m=>m.id===activeId);
  const halted=data.hit||data.stale;
  const valid=m=>!!(!halted&&m?.enabled&&!m.issue&&m.validUntil>data.now);
  const delayed=!chat&&data.resumeAt>data.now;
  const stopped=chat?data.chatPaused:data.paused;
  const blocked=chat?data.chatBlocked:data.blocked;
  const state=$(chat?'chatState':'state'),pause=$(chat?'chatPause':'pause');
  const description=$(chat?'chatExplanation':'explanation'),list=$(chat?'chatList':'list');
  state.textContent=stopped?'已暂停':halted?'额度保护中':blocked?'已停用':delayed?'等待额度恢复':chat?'可用':'自动运行中';
  state.className=stopped||halted||delayed||blocked?'warn':'';
  pause.textContent=(stopped?'恢复':'暂停')+(chat?'文字调用':'识别');
  pause.disabled=!active||stopped&&!valid(active);
  pause.onclick=()=>confirmAction(stopped?'resume':'pause',active,chat);
  const notes=[];
  if(!halted&&blocked)notes.push(blocked+' 请重新测试当前模型或切换至已验证的模型。');
  if(!halted&&delayed)notes.push('预计 '+time(data.resumeAt)+' 自动继续。');
  if(!halted&&stopped&&!valid(active))notes.push('请先测试当前模型，或切换至已通过测试的模型，再恢复。');
  description.className=notes.length?'warn':'';
  description.textContent=notes.join(' ')||(chat?'用于 AI 助手和邮件的总结、翻译与回复草稿。':'用于自动 OCR 和手动上传识别。')+'切换前请先测试，有效期 24 小时。';
  list.replaceChildren();
  data.models.forEach((m,j)=>{
    if(Boolean(m.outRate)!==chat)return;
    const row=elem('div',null,'engine'),name=elem('div',null,'modelName'),heading=elem('h3',m.name),caption=elem('div');
    if(m.id===activeId)heading.append(elem('span','当前','tag'));
    caption.append(heading,elem('small',m.lastUsed?'上次调用 '+time(m.lastUsed):'暂无调用记录'));
    name.append(logo(j),caption);
    const price=elem('div','输入 '+fmt(m.rate)+(chat?' · 输出 '+fmt(m.outRate):''));
    price.append(elem('small','Neurons / 百万 tokens'));
    const result=elem('div'),ok=valid(m);
    result.textContent=m.issue?'未通过':ok?'测试通过':!m.enabled?'暂不可用':m.testedAt?'测试已过期':'尚未测试';
    if(m.issue)result.append(elem('small',m.issue,'issue'));
    else if(ok)result.append(elem('small','有效至 '+time(m.validUntil)));
    else if(m.testedAt)result.append(elem('small','上次测试 '+time(m.testedAt)));
    const ops=elem('div',null,'ops');
    const test=elem('button',m.testedAt?'重新测试':'测试模型');
    test.disabled=!m.enabled||halted;
    test.onclick=()=>confirmAction('test',m,chat);
    ops.append(test);
    if(m.id!==activeId){
      const use=elem('button','切换模型','primary');
      use.disabled=!ok||!active;use.onclick=()=>confirmAction('switch',m,chat);
      ops.append(use);
    }
    row.append(name,price,result,ops);
    list.append(row);
  });
}
function render(){renderQuota();renderChart();renderModels();}
$('refresh').onclick=()=>load();
$('chartScope').onchange=renderChart;
$('prev').onclick=()=>select(selected+1);
$('next').onclick=()=>select(selected-1);
for(const b of document.querySelectorAll('[data-period]'))b.onclick=()=>{period=Number(b.dataset.period);renderChart();};
document.addEventListener('visibilitychange',()=>{
  if(!document.hidden&&!busy&&!$('confirm').open)load();
});
load();
})();
