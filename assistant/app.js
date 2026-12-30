'use strict';
(()=>{
  const $=id=>document.getElementById(id);
  const copy=$('copy'),form=$('composer'),input=$('prompt'),run=$('run');
  const params=new URLSearchParams(location.search);
  const site=params.get('site')||'orbit';
  const names={orbit:window.tdBrands?.orbit?.name||'Orbit',meadow:window.tdBrands?.meadow?.name||'Meadow'};
  const modes={
    lookup:{action:'查询',label:'查询业务记录',prompt:'输入公司、联系人、邮箱或单号。例如「示例工业 订单利润」'},
    ask:{action:'提问',label:'你的问题',prompt:'例如，如何用英语说明样品费可在首单抵扣？',
      title:'回答',hint:'模型只读取你提交的文字。要查真实客户和订单，请切换到「业务查询」。'},
    summary:{action:'总结',label:'客户来信',prompt:'粘贴邮件正文，保留与询盘有关的上下文。',
      title:'邮件摘要',hint:'按客户需求、规格与数量、待确认事项和下一步整理。'},
    translate:{action:'翻译',label:'待翻译的原文',prompt:'粘贴邮件或产品说明，然后选择目标语言。',
      title:'译文',hint:'译文会保留原文分段。使用前请核对型号、数量、单位和币种。'},
    draft:{action:'起草回复',label:'来信与回复要点',prompt:'粘贴客户来信，补充已确认的规格、价格和交期。',
      title:'回复草稿',hint:'只生成草稿，不会发信。请核对条款并补全方括号中的内容。'}
  };
  const drafts=new Map();
  let mode='',busy=false,output='',result;
  function notice(s,error=false){
    $('notice').textContent=s;$('notice').hidden=!s;$('notice').className=error?'error':'';
  }
  if(!Object.hasOwn(names,site)||params.getAll('site').length>1||params.has('site')&&!params.get('site')){
    notice('品牌参数无效，请从侧栏选择 Orbit 或 Meadow。',true);
    for(const c of document.querySelectorAll('main button,main textarea,main select'))c.disabled=true;
    return;
  }
  $('site').value=site;
  $('models').href='/models?site='+site;
  $('site').onchange=()=>location.assign('/assistant?site='+$('site').value);
  const buttons=Array.from($('modes').children);
  const suggestions=Array.from($('suggestions').children);
  function reset(){
    result=null;output='';$('result').hidden=true;$('answer').textContent='';$('records').replaceChildren();
    $('examples').hidden=mode!=='lookup';$('placeholder').hidden=mode==='lookup';notice('');
  }
  function controls(){
    $('count').textContent=input.value.length+' / '+input.maxLength;
    run.disabled=busy||!input.value.trim()||input.value.length>input.maxLength;
    run.textContent=busy?'处理中…':modes[mode].action;
    input.readOnly=busy;
    form.setAttribute('aria-busy',String(busy));
    for(const b of [...buttons,...suggestions,$('site'),$('clear'),$('language')])b.disabled=busy;
  }
  function select(next){
    if(busy||mode===next)return;
    if(mode)drafts.set(mode,{text:input.value,language:$('language').value,result});
    mode=next;
    const lookup=mode==='lookup',task=modes[mode];
    form.parentElement.classList.toggle('lookup',lookup);
    const draft=drafts.get(mode);
    for(const b of buttons)b.setAttribute('aria-pressed',String(b.dataset.mode===mode));
    input.value=draft?.text||'';
    input.maxLength=lookup?180:5500;
    input.placeholder=task.prompt;
    input.rows=lookup?5:9;
    $('caption').textContent=task.label;
    $('scope').textContent=lookup?'不消耗 AI 额度':'使用 AI 额度';
    $('shortcut').textContent=lookup?'Enter':'Ctrl / ⌘ + Enter';
    $('outputLabel').textContent=task.title||'';
    $('outputHint').textContent=task.hint||'';
    $('language').value=draft?.language||(mode==='draft'?'英语':'中文');
    $('target').hidden=!['translate','draft'].includes(mode);
    $('guidance').textContent=lookup?'只读查询当前品牌的 CRM 和已同步邮件。':'本次输入会提交给 Cloudflare AI，请先移除密码、授权码和银行账号。';
    reset();
    if(draft?.result)render(draft.result,false);
    controls();
  }
  function node(tag,text,href){
    const n=document.createElement(tag);n.textContent=text;
    if(href){n.href=href;n.target='_blank';n.rel='noopener noreferrer';}
    return n;
  }
  function render(data,scroll=true){
    result=data;
    const rows=data.rows||[];
    $('placeholder').hidden=true;
    copy.textContent='复制结果';
    $('title').textContent=data.title;
    $('answer').textContent=data.answer||'';
    $('stamp').textContent=names[site]+' · '+(mode==='lookup'?'业务记录':'云端模型')+($('target').hidden?'':' · '+$('language').value)+' · '+data.time+' 北京时间';
    const list=document.createDocumentFragment();
    for(const item of rows){
      const card=document.createElement('article');
      card.append(node('h3',item.title),node('small',item.meta));
      if(item.body)card.append(node('p',item.body));
      card.append(node('a',item.link+' ↗',item.href));
      list.append(card);
    }
    $('records').replaceChildren(list);
    const source=$('source');
    source.hidden=!data.source;
    if(data.source){source.href=data.source;source.target='_blank';source.rel='noopener noreferrer';source.textContent=data.link+' ↗';}
    output=mode==='lookup'?[data.title,data.answer,...rows.map(r=>[r.title,r.meta,r.body].filter(Boolean).join('\n'))].join('\n\n'):data.answer;
    $('result').hidden=false;
    if(scroll&&$('title').getBoundingClientRect().top>innerHeight*.76)$('result').scrollIntoView({block:'start'});
  }
  form.onsubmit=async event=>{
    event.preventDefault();
    if(busy||run.disabled)return;
    if(matchMedia('(pointer:coarse)').matches)input.blur();
    busy=true;reset();controls();
    notice(mode==='lookup'?'正在读取业务记录…':'正在等待云端模型…');
    try{
      const r=await fetch('/api/assistant',{method:'POST',cache:'no-store',redirect:'manual',
        headers:{'Content-Type':'application/json','X-ExportCRM':'1'},
        body:JSON.stringify({site,mode,text:input.value.trim(),language:$('language').value})});
      if(r.type==='opaqueredirect'||r.status===401||r.status===403)throw Error('登录可能已过期，请刷新工作台。');
      const data=await r.json().catch(()=>null);
      if(!r.ok||!data||data.site!==site||data.mode!==mode)throw Error(data?.error||'没有取得当前品牌的结果，请重试。');
      data.time=new Date().toLocaleTimeString('zh-CN',{timeZone:'Asia/Shanghai',hour:'2-digit',minute:'2-digit',hour12:false});
      notice('');render(data);
    }catch(e){notice(e instanceof TypeError?'连接中断，请检查网络。':e.message,true);}
    finally{busy=false;controls();}
  };
  input.oninput=()=>{controls();if(!busy&&(!$('result').hidden||!$('notice').hidden))reset();};
  input.onkeydown=e=>{
    if(e.key==='Enter'&&!e.isComposing&&(mode==='lookup'||e.ctrlKey||e.metaKey)&&!e.shiftKey){
      e.preventDefault();form.requestSubmit();
    }
  };
  $('language').onchange=reset;
  for(const b of suggestions)b.onclick=()=>{input.value=b.dataset.query;controls();form.requestSubmit();};
  for(const b of buttons)b.onclick=()=>{
    select(b.dataset.mode);
    if(!matchMedia('(pointer:coarse)').matches)input.focus();
  };
  $('clear').onclick=()=>{drafts.delete(mode);input.value='';reset();controls();input.focus();};
  copy.onclick=async()=>{
    const current=result;
    try{
      await navigator.clipboard.writeText(output);
      if(result===current){copy.textContent='已复制';notice('');}
    }catch{
      if(result===current){
        notice('浏览器不允许复制，请选中文字后手动复制。',true);
        $('notice').scrollIntoView({block:'nearest'});
      }
    }
  };
  select('lookup');
})();
