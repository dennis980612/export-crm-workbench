'use strict';
(()=>{
  if(!['/cloud-mail','/mail-setup','/crm'].includes(location.pathname))return;
  const make=(tag,text='',cls='')=>{
    const el=document.createElement(tag);
    el.textContent=text;
    if(cls)el.className=cls;
    return el;
  };
  function button(text,act,cls=''){
    const el=make('button',text,cls);
    el.type='button';el.onclick=act;
    return el;
  }
  const brands={orbit:window.tdBrands?.orbit?.name||'Orbit',meadow:window.tdBrands?.meadow?.name||'Meadow'};
  const states={scheduled:'待发送',sending:'提交中',accepted:'服务器已接受',failed:'未发送',unknown:'需核对',cancelled:'已取消'};
  const stamp=ms=>new Date(ms+28800000).toISOString().slice(0,16);
  const time=iso=>iso?stamp(Date.parse(iso)).replace('T',' ')+' 北京时间':'立即发送';
  const size=n=>n<1024?n+' B':n<1048576?Math.ceil(n/1024)+' KB':(n/1048576).toFixed(2)+' MiB';
  const modal=make('dialog'),head=make('div','','mc-head'),title=make('h2'),sender=make('div','','mc-sender');
  const content=make('div','','mc-content'),foot=make('div','','mc-foot'),status=make('div','','mc-notice');
  modal.id='tdCompose';title.id='mcTitle';modal.setAttribute('aria-labelledby',title.id);
  status.setAttribute('role','status');status.hidden=true;
  let current,active,busy=false,dirty=false,back;
  function close(){
    if(busy)return;
    if(dirty&&!confirm('尚有未保存的内容，确认放弃本次编辑？'))return;
    dirty=false;back=null;active=null;
    modal.close();content.replaceChildren();foot.replaceChildren();
  }
  const closeButton=button('关闭',close,'mc-quiet');
  head.append(title,closeButton);
  modal.append(head,sender,content,status,foot);
  document.body.append(modal);
  modal.oncancel=e=>{e.preventDefault();if(!busy)(back||close)();};
  modal.onkeydown=e=>{
    if(!(e.ctrlKey||e.metaKey)||e.shiftKey||e.altKey||e.isComposing||e.key.toLowerCase()!=='s')return;
    const save=foot.querySelector('#mc-save');
    if(!save)return;
    e.preventDefault();
    if(!busy&&!e.repeat)save.click();
  };
  window.addEventListener('beforeunload',e=>{
    if(dirty){e.preventDefault();e.returnValue=true;}
  });
  function note(text='',error=false){
    status.hidden=!text;status.textContent=text;
    status.classList.toggle('mc-bad',error);
  }
  function view(label,node,buttons=[],previous=null){
    title.textContent=label;
    sender.textContent='发件人　'+brands[active.site]+'  ·  '+active.account;
    content.replaceChildren(node);foot.replaceChildren(...buttons);
    foot.hidden=!buttons.length;
    content.scrollTop=0;back=previous;note();
    if(!modal.open)modal.showModal();
  }
  function same(a,b){
    return a&&b&&a.site===b.site&&a.box===b.box&&a.account===b.account;
  }
  async function run(work,loading=''){
    if(busy||!same(active,current))return;
    busy=closeButton.disabled=content.inert=foot.inert=true;
    modal.setAttribute('aria-busy','true');note(loading);
    try{await work();}
    catch(e){note(e.message||'请求未完成，请刷新后核对。',true);}
    finally{
      busy=closeButton.disabled=content.inert=foot.inert=false;
      modal.removeAttribute('aria-busy');
    }
  }
  async function api(op,values={},files=[]){
    if(!same(current,active))throw Error('当前邮箱已变化，请重新进入。');
    const {site,box}=active,options={cache:'no-store',redirect:'manual'};
    let path='/api/correspondence';
    if(!op)path+='?'+new URLSearchParams({site,box,...values});
    else{
      const text=JSON.stringify({site,box,op,...values});
      options.method='POST';options.headers={'X-ExportCRM':'1'};
      if(op==='preview'||op==='draft'&&files.length){
        const form=new FormData();form.set('data',text);
        for(const f of files)form.append('file',f);
        options.body=form;
      }else{
        options.headers['Content-Type']='application/json';options.body=text;
      }
    }
    let response;
    try{response=await fetch(path,options);}
    catch{throw Error('连接中断，请刷新核对。');}
    if(response.type==='opaqueredirect'||[401,403].includes(response.status))throw Error('请重新登录工作台。');
    if(op==='draft-files'&&response.ok){
      const bytes=await response.arrayBuffer();
      if(!same(current,active))throw Error('当前邮箱已变化，请重新进入。');
      if(response.headers.get('content-type')!=='application/octet-stream')throw Error('附件读取失败，请刷新后再试。');
      return bytes;
    }
    const result=await response.json().catch(()=>null);
    if(!same(current,active))throw Error('当前邮箱已变化，请重新进入。');
    if(!response.ok||!result)throw Error(result?.error||'未能确认操作结果。');
    return result;
  }
  function field(label,control){
    const line=make('label','','mc-field');
    line.append(make('span',label),control);return line;
  }
  function addresses(text){
    return text.split(/[;,，；\s]+/).filter(Boolean).map(s=>s.toLowerCase());
  }
  function response(mode,m){
    const forward=mode==='forward',sent=m.folder==='sent';
    const seen=new Set([active.account.toLowerCase()]);
    const others=items=>items.map(s=>s.toLowerCase()).filter(s=>s&&!seen.has(s)&&seen.add(s));
    const recipients=m.toList||[];
    const to=forward?[]:others(sent?recipients:m.replyTo||[]);
    const cc=mode==='all'&&to.length?others([...recipients,...(m.cc||[])]):[];
    const prefix=forward?'Fwd: ':'Re: ';
    const subject=(forward?/^(?:fwd?|转发)\s*[:：]/i:/^(?:re|回复)\s*[:：]/i).test(m.subject)?m.subject:prefix+(m.subject||'');
    const quote=['---------- '+(forward?'转发邮件':'原邮件')+' ----------','发件人　'+m.from,'日期　'+m.date,
      '收件人　'+m.to,'主题　'+m.subject,'',m.text||''].join('\n');
    const parent=!forward&&/^<[^\s<>@]+@[^\s<>@]+>$/.test(m.mid)&&/^[!-~]{5,500}$/.test(m.mid)?m.mid:'';
    return {to,cc,subject,body:'\n\n'+quote,parent};
  }
  function edit(mode,m,data,suggestion){
    const draft=mode==='draft',quote=mode==='quote',forward=mode==='forward',reply=mode==='reply'||mode==='all';
    const mail=draft?m:quote?{to:m.to,subject:m.subject,body:m.body}:forward||reply?response(mode,m):{};
    const pane=make('div','','mc-editor'),inputs={};
    const files=forward||quote||draft?[...(m.files||[])]:[];
    const extra=make('div');
    for(const [name,label] of [['to','收件人'],['cc','抄送'],['bcc','密送'],['subject','主题']]){
      const input=inputs[name]=make('input');
      input.id='mc-'+name;input.autocomplete='off';
      if(name==='subject'){
        input.value=mail.subject||'';input.maxLength=200;input.placeholder='邮件主题';
      }else{
        input.placeholder=name==='to'?'多个邮箱用逗号隔开':'输入邮箱地址';
        input.value=(mail[name]||[]).join(', ');
        input.inputMode='email';input.autocapitalize='off';input.spellcheck=false;
      }
      const line=field(label,input);
      if(name==='to'){
        const expand=button('抄送 / 密送',()=>{
          extra.hidden=false;expand.hidden=true;inputs.cc.focus();
        },'mc-quiet');
        expand.hidden=!!(mail.cc?.length||mail.bcc?.length);
        extra.hidden=!expand.hidden;
        line.append(expand);pane.append(line,extra);
      }else if(name==='subject')pane.append(line);
      else extra.append(line);
    }
    const body=make('textarea');
    body.id='mc-body';body.setAttribute('aria-label','正文');body.maxLength=30000;
    body.onfocus=()=>{
      const area=content.getBoundingClientRect(),field=body.getBoundingClientRect();
      if(field.top<area.top||field.bottom>area.bottom)content.scrollTop+=field.top-area.top;
    };
    body.placeholder='在这里撰写正文…';body.value=mail.body||'';
    let quoteOmitted=false;
    if(suggestion&&mode==='reply'){
      quoteOmitted=suggestion.length+body.value.length>body.maxLength;
      body.value=suggestion+(quoteOmitted?'':body.value);dirty=true;
    }
    pane.append(body);
    const tools=make('div','','mc-tools'),fileInput=make('input'),list=make('div','','mc-files');
    fileInput.type='file';fileInput.multiple=true;fileInput.hidden=true;
    const attach=button('添加附件',()=>fileInput.click(),'mc-quiet');
    const signature=button('插入签名',()=>{
      const start=body.selectionEnd;
      body.setRangeText((start?'\n\n':'')+data.signature+'\n',start,start,'end');
      dirty=true;body.focus();
    },'mc-quiet');
    signature.hidden=!data.signature;
    const usage=make('small');
    tools.append(fileInput,attach,signature,usage);
    pane.append(tools,list);
    if(current.enabled&&window.tdMailAssist){
      tools.insertBefore(window.tdMailAssist(pane,{message:{box:active.box},editor:body,insert:()=>{dirty=true;note('已带入正文，未保存。请核对后再预览。');}}),usage);
    }
    if(forward)pane.append(make('small','仅带入已读取的附件，缺失文件请手动添加。'));
    function drawFiles(){
      list.replaceChildren();
      const total=files.reduce((n,f)=>n+f.size,0);
      usage.textContent=files.length+' / 10 个 · '+size(total)+' / 8 MiB';
      usage.classList.toggle('mc-bad',files.length>10||total>8388608);
      files.forEach((f,i)=>{
        const row=make('div');
        const remove=button('移除',()=>{files.splice(i,1);dirty=true;drawFiles();note();},'mc-quiet');
        remove.setAttribute('aria-label','移除 '+f.name);
        row.append(make('span',f.name),make('small',size(f.size)),remove);list.append(row);
      });
    }
    fileInput.onchange=()=>{
      const add=Array.from(fileInput.files);fileInput.value='';
      if(add.some(f=>!f.size))return note('不能添加空文件。',true);
      if(add.length+files.length>10||[...add,...files].reduce((n,f)=>n+f.size,0)>8388608)
        return note('所选文件尚未添加。最多 10 个附件，总大小不超过 8 MiB。',true);
      files.push(...add);dirty=true;drawFiles();note();
    };
    drawFiles();
    const schedule=make('div','','mc-timing'),check=make('input'),when=make('input'),timeLabel=make('label');
    check.type='checkbox';when.type='datetime-local';when.setAttribute('aria-label','定时发送时间（北京时间）');
    when.hidden=true;timeLabel.append(check,'定时发送');
    const zone=make('small','北京时间 · 未来 1 分钟至 30 天');zone.hidden=true;
    check.onchange=()=>{
      when.hidden=zone.hidden=!check.checked;
      if(check.checked){
        when.min=stamp(Date.now()+120000);when.max=stamp(Date.now()+30*86400000);
        if(!when.value)when.value=stamp(Date.now()+3600000);
      }
    };
    schedule.append(timeLabel,when,zone);pane.append(schedule);
    if(draft&&mail.due){
      check.checked=true;when.value=stamp(Date.parse(mail.due));check.onchange();
    }
    pane.oninput=()=>{dirty=true;note();};
    const save=button('存草稿',()=>run(async()=>{
      const snapshot=values();
      const result=await api('draft',{mail:snapshot},files);
      mail.id=result.id;mail.changed=result.changed;dirty=false;
      note('已保存文字草稿'+(files.length?'及 '+files.length+' 个附件':'')+'。'+
        (check.checked?'已保留定时时间，尚未启用发送。':''));
    },'正在保存草稿…'));
    save.id='mc-save';save.title='保存草稿、附件和定时时间（Ctrl / ⌘ + S）';
    save.setAttribute('aria-keyshortcuts','Control+s Meta+s');
    const preview=button('预览邮件',()=>run(async()=>{
      if(!current.enabled)throw Error('请先恢复邮箱连接。');
      const snapshot=values();
      if(!snapshot.to.length)throw Error('请填写收件人。');
      const all=[...snapshot.to,...snapshot.cc,...snapshot.bcc];
      if(all.length>20||new Set(all).size!==all.length)throw Error('收件、抄送与密送地址请勿重复，合计最多 20 个。');
      if(!snapshot.subject||snapshot.subject.length>200)throw Error('请填写主题，最多 200 字。');
      if(!body.value.trim()||body.value.length>30000)throw Error('请填写正文，最多 30,000 字。');
      if(files.length>10||files.reduce((n,f)=>n+f.size,0)>8388608)throw Error('请移除超出限制的附件。');
      const due=Date.parse(snapshot.due);
      if(check.checked&&!(due-Date.now()>=60000&&due-Date.now()<=30*86400000))
        throw Error('请选择北京时间 1 分钟后、30 天内的时间。');
      const sentFiles=files.slice(),at=Date.now();
      const {id}=await api('preview',{mail:snapshot},sentFiles);
      if(!id)throw Error('未生成预览，请重试。');
      review(snapshot,sentFiles,id,at,show);
    },'正在准备预览，尚未发送…'),'primary');
    function values(){
      const at=check.checked?Date.parse(when.value+':00+08:00'):0;
      if(check.checked&&!Number.isFinite(at))throw Error('请填写定时时间或取消勾选。');
      return {id:mail.id,changed:mail.changed,fullDraft:true,due:check.checked?new Date(at).toISOString():'',
        to:addresses(inputs.to.value),cc:addresses(inputs.cc.value),bcc:addresses(inputs.bcc.value),
        subject:inputs.subject.value.trim(),body:body.value,parent:mail.parent||''};
    }
    const show=()=>view(({draft:'编辑草稿',forward:'转发',reply:'回复',all:'回复全部'})[mode]||'写邮件',pane,
      [make('small','保存草稿含附件和时间，确认后才会发信'),save,preview]);
    show();
    if(draft&&mail.due){
      const expired=Date.parse(mail.due)<Date.now()+60000;
      note(expired?'原定时时间已过或临近，请重新选择时间后再预览。':'已恢复定时时间，尚未启用发送。请核对后再预览。',expired);
    }
    if(forward||reply){
      body.setSelectionRange(0,0);
      note(forward?'转发前请核对原文和附件。':mail.to.length?'请核对实际回复地址和抄送名单。':'未识别到可用的回复地址，请手动填写。');
    }
    if(suggestion)note('AI 回复尚未保存或发送，请核对正文与收件人。'+(quoteOmitted?'原邮件过长，未附引用。':''));
    if(quote){dirty=true;note('已带入报价 PDF，尚未保存或发送。请核对发件邮箱、客户地址、金额及版本。');}
    if(!current.enabled)preview.disabled=true;
  }

  function summary(mail,files){
    const panel=make('div','','mc-summary');
    for(const [label,items] of [['收件人',mail.to],['抄送',mail.cc],['密送',mail.bcc]]){
      if(!items?.length)continue;
      const line=make('div');line.append(make('small',label),make('span',items.join(', ')));panel.append(line);
    }
    const row=make('div');
    row.append(make('small','附件'),make('span',files?.map(f=>f.name+' ('+size(f.size)+')').join('、')||'无'));
    panel.append(row,make('h3',mail.subject),make('p',mail.body));return panel;
  }
  function review(mail,files,id,at,editAgain){
    const pane=make('div'),label=make('label','','mc-check'),check=make('input');
    const scheduled=!!mail.due;
    check.type='checkbox';
    label.append(check,'我已核对发件邮箱、全部收件人、内容与发送时间');
    pane.append(make('div',time(mail.due)+'　·　预览 10 分钟内有效','mc-when'),summary(mail,files),label);
    const send=button(scheduled?'确认定时发送':'确认发送',()=>run(async()=>{
      if(!check.checked||send.disabled)return;
      if(!current.enabled||Date.now()-at>600000||scheduled&&Date.parse(mail.due)<=Date.now()){
        send.disabled=check.disabled=true;
        throw Error('预览已失效或邮箱已暂停，请返回编辑后重新预览。');
      }
      send.disabled=check.disabled=true;
      let result;
      try{result=await api('confirm',{id});}
      catch{result={status:'unknown',message:'无法确认本次操作结果。请核对发件记录和原邮箱，切勿直接重发。'};}
      dirty=false;
      const info=make('div');
      info.append(make('h3',mail.subject),make('p',result.message||'请核对发件记录。'));
      if(result.status==='accepted')info.append(make('small','服务器接受不代表对方已收到。请留意退信。'));
      if(result.status==='sending')info.append(make('small','提交结果请看发件记录，请勿重复发送。'));
      view(states[result.status]||'请核对发件记录',info,[button('查看发件记录',()=>open('history'),'primary')]);
    },'正在提交，请勿关闭窗口或重复发送。'),'primary');
    send.disabled=true;
    check.onchange=()=>{send.disabled=!check.checked;};
    view('核对邮件',pane,[button('返回编辑',editAgain),send],editAgain);
  }
  function list(kind,data){
    const draft=kind==='drafts',rows=draft?data.drafts:data.outbox;
    const panel=make('div','','mc-list');
    if(!rows.length)panel.append(make('p',draft?'当前邮箱还没有草稿。':'当前邮箱还没有工作台发件记录。'));
    else panel.append(make('small',draft?'最近 50 份草稿。保存定时时间不会启用发送。':'最多显示 100 条，待发送优先。原邮箱的已发送文件夹可能不同步此记录。'));
    for(const row of rows){
      const item=make('div'),info=make('div'),actions=make('div','','mc-actions');
      const recipient=row.to?.join(', ')||'未填写收件人';
      const date=draft?'更新于 '+time(new Date(row.changed).toISOString()):time(row.due||row.created);
      info.append(make('b',row.subject||'无主题'),make('span',recipient),make('small',date));
      if(!draft){
        let more;
        const expand=button('详情',()=>run(async()=>{
          if(!more){
            note('正在读取详情…');
            const {item:detail}=await api(null,{view:'detail',id:row.id});
            more=make('div');more.hidden=true;
            more.append(summary(detail,detail.files),make('small',detail.note));
            item.append(more);note();
          }
          more.hidden=!more.hidden;expand.textContent=more.hidden?'详情':'收起';
          expand.setAttribute('aria-expanded',String(!more.hidden));
        }),'mc-quiet');
        expand.setAttribute('aria-expanded','false');
        actions.append(make('b',states[row.status]||'需核对','mc-state '+row.status),expand);
        item.append(info,actions);
      }else{
        actions.append(button('编辑',()=>run(async()=>{
          const result=await api(null,{view:'draft',id:row.id});
          const mail=result.item;
          if(mail.files?.length){
            note('正在恢复草稿附件…');
            const bytes=await api('draft-files',{id:row.id,changed:mail.changed});
            if(mail.files.reduce((n,f)=>n+f.size,0)!==bytes.byteLength)throw Error('草稿附件不完整，请刷新后再试。');
            let offset=0;
            mail.files=mail.files.map(f=>{
              const data=new Uint8Array(bytes,offset,f.size);offset+=f.size;
              return new File([data],f.name);
            });
          }
          edit('draft',result.item,result);
        },'正在读取草稿…')));
        item.append(info,actions);
      }
      if(draft||row.status==='scheduled'){
        const name=draft?'删除草稿':'取消定时';
        actions.append(button(name,()=>{
          if(!confirm(name+'？\n'+active.account+'\n'+(row.subject||'无主题')+'\n'+recipient))return;
          run(async()=>{
            await api(draft?'discard':'cancel',{id:row.id,changed:row.changed});
            list(kind,await api(null,{view:kind}));note(draft?'草稿已删除。':'已取消定时发送。');
          },'正在更新…');
        },'mc-quiet mc-danger'));
      }
      panel.append(item);
    }
    view(draft?'草稿箱':'发件记录',panel,[button('刷新',()=>open(kind))]);
  }
  function signature(data){
    const pane=make('div'),input=make('textarea');
    input.value=data.signature||'';input.maxLength=2000;
    input.setAttribute('aria-label','邮箱签名');
    input.placeholder='姓名、职位、公司和联系方式';
    input.oninput=()=>{dirty=true;};
    pane.append(input,make('small','仅用于当前邮箱。写信时点「插入签名」放在光标位置，留空保存可清除。'));
    view('邮箱签名',pane,[button('保存签名',()=>run(async()=>{
      await api('signature',{signature:input.value});dirty=false;note('已保存当前邮箱签名。');
    },'正在保存…'),'primary')]);
  }
  function open(mode,m,suggestion){
    if(busy||!current||!current.box||m&&m.box!==current.box)return false;
    if(mode==='quote'&&(modal.open||!current.enabled||m?.site!==current.site||m.box!==current.box||
      m.files?.length!==1||!(m.files[0] instanceof File)||!m.files[0].size||m.files[0].size>8388608))return false;
    active={...current};dirty=false;
    view('云端邮箱',make('p','正在读取当前邮箱设置…'));
    run(async()=>{
      if(mode==='record'){
        const {item}=await api(null,{view:'accepted',id:m.id});
        const panel=summary(item,item.files);
        panel.append(make('small',item.note));
        return view('发件记录',panel,[button('全部发件记录',()=>open('history'))]);
      }
      const listing=mode==='drafts'||mode==='history';
      const data=await api(null,{view:listing?mode:'signature'}).catch(e=>{
        if(mode==='quote')throw Error(e.message+' 请关闭写信窗口，重新核对邮箱后再带入。');
        throw e;
      });
      if(listing)list(mode,data);
      else if(mode==='signature')signature(data);
      else edit(mode,m,data,suggestion);
    });
    return true;
  }
  function mount(bar,ctx){
    if(location.pathname==='/crm'&&(busy||modal.open))return false;
    current=ctx&&{...ctx};
    if(modal.open&&!same(current,active)){
      active=null;dirty=false;back=null;modal.close();content.replaceChildren();foot.replaceChildren();
    }
    bar.replaceChildren();
    if(!current||!brands[current.site])return;
    const write=button('写邮件',()=>open('new'),'primary');
    write.id='mcWrite';write.disabled=!ctx.enabled;
    bar.append(write,button('草稿箱',()=>open('drafts')),button('发件记录',()=>open('history')),button('邮箱签名',()=>open('signature')));
    return true;
  }
  window.tdComposer={mount,open};
})();
