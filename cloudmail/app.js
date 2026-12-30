'use strict';
const $=id=>document.getElementById(id);
const params=new URLSearchParams(location.search);
const brands={orbit:window.tdBrands?.orbit?.name||'Orbit',meadow:window.tdBrands?.meadow?.name||'Meadow'};
const roles={mixed:'混合用途',customer:'询盘 · 客户',editor:'外链 · 编辑',prospect:'客户开发'};
const providers={
  tencent:['腾讯企业邮','登录企业邮箱网页版，在设置中找到「邮箱绑定」或「客户端专用密码」。','确认允许 IMAP 和第三方客户端登录，按提示生成客户端专用密码。','https://exmail.qq.com/','打开腾讯企业邮'],
  aliyun:['阿里企业邮','登录网页版，打开「设置 → 账户与安全 → 账户安全」。','找到「三方客户端安全密码」，确认已开启 IMAP，按提示生成密码。','https://qiye.aliyun.com/','打开阿里企业邮'],
  gmail:['Gmail','在 Google 账号中开启两步验证。','打开「应用专用密码」并为工作台创建密码。如组织限制此功能，请联系管理员。','https://myaccount.google.com/apppasswords','打开应用专用密码']
};
const fixed={'gmail.com':'gmail','googlemail.com':'gmail'};
const site=params.get('site')??'orbit';
const setup=()=>location.pathname==='/mail-setup';
const url=(path,id='',mode='')=>{
  const q=new URLSearchParams({site});
  if(id)q.set('id',id);
  if(mode)q.set('mode',mode);
  return path+'?'+q;
};
const dateFormat=new Intl.DateTimeFormat('zh-CN',{month:'2-digit',day:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit',hour12:false});
const dateText=value=>{
  const d=new Date(value);
  return !value||isNaN(d)?'':dateFormat.format(d);
};
function node(tag,text){
  const e=document.createElement(tag);
  if(text)e.textContent=text;
  return e;
}
function notice(text='',error=false){
  $('notice').hidden=!text;
  $('notice').classList.toggle('error',error);
  $('status').textContent=text;
  $('retry').hidden=!error;
}
function formError(text=''){
  $('error').hidden=!text;
  $('error').textContent=text;
}
let accounts=[],box=null,folder='inbox',messages=[],total=0,offset=0,busy=false,replacing=false;
let pollTimer,pollVersion=0,searchTimer,searchRequest,retryRead;
function stopPoll(){
  clearTimeout(pollTimer);
  pollVersion++;
}
function pollSync(delay=3000){
  stopPoll();
  if(busy||document.hidden||$('reader').hidden||!box?.enabled||!box.syncing||setup())return;
  const version=pollVersion,id=box.id;
  pollTimer=setTimeout(async()=>{
    try{
      const reading=()=>$('letters').querySelector('details[open]')||document.querySelector('dialog[open]')||
        searchRequest||$('search')===document.activeElement;
      if(reading())return pollSync();
      const data=await api({site});
      if(version!==pollVersion)return;
      const current=data.accounts?.find(a=>a.site===site&&a.id===id);
      if((current?.syncing&&current.enabled)||reading())return pollSync();
      return run(()=>reader(id));
    }catch(error){
      if(version===pollVersion)notice(error.message,true);
    }
  },delay);
}
document.addEventListener('visibilitychange',()=>pollSync(0));
async function api(query,body,signal){
  let response;
  try{
    response=await fetch('/api/cloud-mail'+(query?'?'+new URLSearchParams(query):''),{
      cache:'no-store',redirect:'manual',credentials:'same-origin',signal,
      ...(body?.op==='sync'&&AbortSignal.timeout?{signal:AbortSignal.timeout(20000)}:{}),
      ...(body?{method:'POST',headers:{'Content-Type':'application/json','X-ExportCRM':'1'},body:JSON.stringify(body)}:{})
    });
  }catch{
    throw Error('网络中断，请刷新核对云端状态后再操作。');
  }
  if(response.type==='opaqueredirect'||[401,403].includes(response.status))
    throw Error('登录已过期或无权使用。请重新登录私有工作台。');
  const result=await response.json().catch(()=>null);
  if(!result||!response.ok)throw Object.assign(Error(result?.error||'暂时无法核对云端状态，请重新加载。'),{status:response.status});
  return result;
}
async function run(task){
  if(busy)return;
  clearTimeout(searchTimer);
  searchRequest?.abort();searchRequest=null;
  $('more').disabled=false;
  stopPoll();
  busy=true;
  $('site').disabled=$('fields').disabled=$('add').disabled=$('replace').disabled=true;
  $('reader').inert=true;
  $('retry').disabled=true;
  try{await task();}
  catch(error){
    if(setup()&&!$('setup').hidden){
      formError(error.message);
      if(error.message.includes('请重新登录'))notice(error.message,true);
    }
    else notice(error.message,true);
  }finally{
    busy=false;
    $('site').disabled=$('fields').disabled=$('add').disabled=$('replace').disabled=false;
    $('reader').inert=false;
    $('retry').disabled=false;
    pollSync();
  }
}
async function list(id='',start=0,view=folder,signal,anchor=''){
  const data=await api(setup()?{site}:{site,...(id?{id}:{}),folder:view,offset:start,q:$('search').value.trim(),...(anchor?{open:anchor}:{})},null,signal);
  if(anchor&&(data.open!==anchor||data.messages?.length!==1||data.messages[0].uid!==Number(anchor.split('.')[0])))
    throw Error('无法定位原邮件，请刷新关联记录。');
  if(!Array.isArray(data.accounts)||data.accounts.some(a=>a.site!==site)||
     (!setup()&&(id||data.accounts.length)&&(!data.accounts.some(a=>a.id===data.selected)||
      (id&&data.selected!==id)||!Array.isArray(data.messages))))
    throw Error('邮箱列表已变化，请重新加载后核对所属品牌。');
  return data;
}
function fields(){
  const email=$('address').value.trim().toLowerCase(),domain=email.split('@')[1]||'';
  const owner=Object.entries(window.tdBrands||{}).find(([,b])=>[b.host,...b.emailDomains].some(d=>domain===d||domain.endsWith('.'+d)))?.[0];
  if(replacing){
    const selected=accounts.find(a=>a.id===$('existing').value);
    if(selected){$('provider').value=selected.provider;$('purpose').value=selected.purpose;}
  }
  const provider=$('provider').value;
  const [name,first,second,href,action]=providers[provider];
  $('providerTitle').textContent=name+' · 获取授权码';
  $('step1').textContent=first;$('step2').textContent=second;
  $('providerLink').href=href;$('providerLink').textContent=action+' ↗';
  const mismatch=owner&&owner!==site;
  const restricted=window.tdBrands?.[owner]?.provider;
  const error=replacing?'':owner==='beacon'?'Beacon 暂未开通云端邮箱。':
    mismatch?'请先切换到与邮箱域名一致的品牌。':
    restricted&&restricted!==provider?'请核对本站的邮箱服务商配置。':
    Object.hasOwn(fixed,domain)&&fixed[domain]!==provider?'此地址应使用'+providers[fixed[domain]][0]+'。':
    accounts.some(a=>a.account.toLowerCase()===email)?'此邮箱已接入。请点「更换授权码」。':'';
  $('submit').disabled=!!error;
  $('address').setCustomValidity(error);
  formError(error);
}
function selectMode(change){
  $('secret').value=$('address').value='';
  replacing=change;
  $('add').setAttribute('aria-pressed',String(!change));
  $('replace').setAttribute('aria-pressed',String(change));
  $('existingLabel').hidden=$('existing').disabled=!change;
  $('emailLabel').hidden=$('address').disabled=change;
  $('purpose').disabled=$('provider').disabled=change;
  $('provider').value=window.tdBrands?.[site]?.provider||'tencent';
  $('purpose').value='mixed';
  $('noBox').hidden=!(change&&!accounts.length);
  $('form').hidden=!$('noBox').hidden;
  $('submit').textContent=change?'验证并更换云端授权码':'验证并接入云端';
  fields();
}
$('add').onclick=()=>selectMode(false);
$('replace').onclick=()=>selectMode(true);
$('address').oninput=()=>{
  $('secret').value='';
  const domain=$('address').value.trim().toLowerCase().split('@')[1];
  if(Object.hasOwn(fixed,domain))$('provider').value=fixed[domain];
  fields();
};
$('provider').onchange=$('existing').onchange=()=>{$('secret').value='';fields();};
$('form').onsubmit=e=>{
  e.preventDefault();
  if(busy||!setup()||$('form').hidden)return;
  if(!$('secret').value.trim())return formError('请填写新生成的授权码。');
  const data=replacing?{op:'replace',site,id:$('existing').value}:
    {op:'add',site,account:$('address').value.trim().toLowerCase(),provider:$('provider').value,purpose:$('purpose').value};
  run(async()=>{
    formError();
    const label=$('submit').textContent;
    $('submit').textContent='正在验证云端连接…';
    const request=api(null,{...data,secret:$('secret').value.trim()});
    $('secret').value='';
    let result;
    try{result=await request;}finally{$('submit').textContent=label;}
    $('setup').hidden=true;
    $('existing').replaceChildren();
    $('address').value='';
    history.replaceState(null,'',url('/cloud-mail',result.id));
    title();
    window.scrollTo(0,0);
    await reader(result.id,result.message);
  });
};
function assistPanel(host,{message,editor,insert}){
  const pane=node('section'),toggle=node('button',editor?'AI 写作':'AI 助手');
  toggle.type='button';toggle.className='mc-quiet mailAIButton';
  pane.hidden=true;pane.className='mailAI';
  pane.oninput=e=>e.stopPropagation();
  pane.setAttribute('aria-label','邮件助手');
  toggle.setAttribute('aria-expanded','false');
  const source=node('textarea'),guide=node('input'),output=node('textarea'),status=node('small');
  const controls=node('div'),actions=node('div'),bottom=node('div'),language=node('select'),part=node('select');
  for(const line of [controls,actions,bottom])line.className='mailAIRow';
  language.setAttribute('aria-label','输出语言');part.setAttribute('aria-label','处理片段');
  for(const [k,v] of Object.entries({zh:'中文',en:'英语',auto:'原文语言',es:'西班牙语',de:'德语',fr:'法语',it:'意大利语',pt:'葡萄牙语',ru:'俄语',ja:'日语'}))
    language.add(new Option(v,k));
  language.value=editor?'en':'zh';
  status.setAttribute('role','status');
  source.rows=4;source.maxLength=4600;
  source.setAttribute('aria-label',editor?'要点或草稿':'待处理片段');
  source.placeholder=editor?'输入写作要点，或编辑带入的草稿…':'输入或选择需要处理的邮件片段…';
  guide.maxLength=350;guide.placeholder='补充要求（可选），例如先确认图纸和数量';
  guide.setAttribute('aria-label','补充要求');
  output.rows=6;output.setAttribute('aria-label','助手结果，可编辑');
  output.hidden=bottom.hidden=true;
  const button=(label,fn)=>{
    const b=node('button',label);b.type='button';b.onclick=fn;return b;
  };
  const hint=node('small','可选中原文后打开助手，或按段处理。每次仅提交下方片段及要求，请先移除敏感资料。结果需核对，不会自动保存或发送。');
  let chunks=[],request,selection='',snapshot,begin,end;
  const copy=button('复制结果',async()=>{
    try{await navigator.clipboard.writeText(output.value);status.textContent='已复制。';}
    catch{output.select();status.textContent='已选中结果，请手动复制。';}
  });
  const apply=button(editor?'带入正文':'带入回复',()=>{
    if(!output.value.trim()||!pane.isConnected||message.box!==box?.id)return;
    if(editor){
      if(snapshot!==editor.value){status.textContent='正文已变化，请复制结果后手动粘贴。';return;}
      if(editor.value.length-(end-begin)+output.value.length>editor.maxLength){status.textContent='正文过长，请先精简。';return;}
      if(end>begin&&!confirm('确认使用已编辑的结果替换选中片段？'))return;
      editor.setRangeText(output.value,begin,end,'end');insert();editor.focus();hide();
    }else window.tdComposer.open('reply',message,output.value);
  });
  bottom.append(copy,apply);
  function hide(){
    request?.abort();pane.hidden=true;toggle.setAttribute('aria-expanded','false');
  }
  function choose(){
    const current=chunks[part.selectedIndex];
    source.value=current.text;
    begin=current.start;end=begin+current.text.length;
    status.textContent='';output.hidden=bottom.hidden=true;
  }
  part.onchange=choose;
  toggle.onpointerdown=()=>{
    if(editor)return;
    const selected=window.getSelection();
    selection=selected?.rangeCount&&host.parentElement?.querySelector('.mailText')?.contains(selected.getRangeAt(0).commonAncestorContainer)?selected.toString():'';
  };
  toggle.onclick=()=>{
    if(!pane.hidden)return hide();
    snapshot=editor?editor.value:message.text;
    const selected=editor?snapshot.slice(editor.selectionStart,editor.selectionEnd):selection;
    const split=snapshot.search(/^(?:>|-{2,}\s*(?:original message|forwarded message|原始邮件|原邮件|转发邮件)|_{5,}|(?:from|发件人)\s*[:：]|on .{1,240}wrote:)/im);
    const current=split>=0?snapshot.slice(0,split):snapshot;
    const base=selected&&editor?editor.selectionStart:0;
    const text=selected||current.trimEnd()||(!editor?snapshot:'');
    chunks=[];part.replaceChildren();
    function chunk(text,start,label){
      let at=0,n=1;
      const limit=/[\u3040-\u9fff\uac00-\ud7af]/.test(text)?900:2800;
      do{
        let stop=Math.min(text.length,at+limit);
        if(stop<text.length){
          const newline=text.lastIndexOf('\n',stop-1);
          if(newline>at+limit/2)stop=newline+1;
          else if(/[\ud800-\udbff]/.test(text[stop-1]))stop--;
        }
        chunks.push({text:text.slice(at,stop),start:start+at});
        part.add(new Option(label+(text.length>limit?' · 第 '+n+' 段':''),String(chunks.length-1)));
        n++;
        at=stop;
      }while(at<text.length);
    }
    chunk(text,base,selected?'选中内容':editor?'写作要点':'本次正文');
    if(!editor&&!selected&&split>0&&current.trim())chunk(snapshot.slice(split),split,'历史引用');
    part.selectedIndex=0;choose();
    pane.hidden=false;toggle.setAttribute('aria-expanded','true');
    if(editor&&!source.value)source.focus();
    pane.scrollIntoView({block:'nearest'});
  };
  async function generate(action){
    const sign=action==='signature';
    const text=source.value;
    if(sign&&part.selectedOptions[0]?.text.startsWith('历史引用')){
      status.textContent='请切换到本次正文，避免把历史引用中的签名当作本次发件人。';return;
    }
    if(!text.trim()){status.textContent='请先输入需要处理的文本。';return;}
    if(!pane.isConnected||message.box!==box?.id||!box.enabled)return;
    const controller=request=new AbortController();
    part.disabled=language.disabled=guide.disabled=source.disabled=true;
    actions.inert=bottom.inert=true;
    status.textContent=sign?'正在核对签名…':'正在生成，请稍候…';
    try{
      const payload={site,box:message.box,action,text,language:language.value,instruction:sign?'':guide.value};
      if(!editor)Object.assign(payload,{folder:message.folder,uid:message.uid,mid:message.mid});
      const res=await fetch('/api/mail-assistant',{method:'POST',cache:'no-store',credentials:'same-origin',redirect:'manual',
        signal:controller.signal,headers:{'Content-Type':'application/json','X-ExportCRM':'1'},body:JSON.stringify(payload)});
      if(res.type==='opaqueredirect'||[401,403].includes(res.status))throw Error('请重新登录工作台。');
      const data=await res.json().catch(()=>null);
      if(!res.ok||!data?.text)throw Error(data?.error||'助手未返回结果，请稍后重试。');
      if(!pane.isConnected||pane.hidden||request!==controller||message.box!==box?.id)return;
      output.value=data.text;output.hidden=bottom.hidden=false;
      apply.hidden=!editor&&action!=='reply';
      status.textContent=sign?'已按当前片段核对签名，不调用模型。请确认邮箱归属。':'生成结果仅供核对，请检查型号、数字和承诺。';
      output.scrollIntoView({block:'nearest'});
    }catch(e){
      if(request===controller&&!controller.signal.aborted)status.textContent=e instanceof TypeError?'网络中断，请重试。':e.message;
    }finally{
      if(request===controller){
        part.disabled=language.disabled=guide.disabled=source.disabled=false;
        actions.inert=bottom.inert=false;request=null;
      }
    }
  }
  controls.append(part,language,button('收起',hide));
  if(editor)actions.append(button('起草 / 润色',()=>generate('compose')));
  else{
    actions.append(button('总结',()=>generate('summary')));
    if(message.folder==='inbox'){
      actions.append(button('起草回复',()=>generate('reply')),button('核对签名',()=>generate('signature')));
    }
  }
  actions.append(button('翻译',()=>generate(editor?'translateDraft':'translate')));
  pane.append(controls,hint,source,guide,actions,status,output,bottom);
  host.append(pane);
  return toggle;
}
window.tdMailAssist=assistPanel;
function messagePanel(row,id,view,m){
  const panel=node('div'),open=node('button','重新读取'),list=node('div'),status=node('small');
  const crm=node('div');
  crm.className='mailCRMBar';
  if(m.deal_id){
    const link=node('a','已关联询盘 #'+m.deal_id+' ↗');
    link.href='/crm?site='+site+'&view=deals&deal='+m.deal_id;
    link.target='_blank';link.rel='noopener';
    crm.append(link);
  }
  for(const [mode,label] of [['customer','登记客户'],['new','新建询盘'],['attach','关联已有询盘']]){
    const action=node('button',label);
    action.type='button';action.dataset.mailCrm=mode;action.disabled=!box.enabled;
    action.onclick=async()=>{
      const current=()=>row.isConnected&&row.open&&box?.id===id&&folder===view;
      if(!current())return;
      action.disabled=true;action.textContent='打开中…';
      try{
        const {openMailCRM}=await import('/cloud-mail-assets/mail-crm.js');
        if(current())openMailCRM({site,box:id,folder:view,uid:m.uid,date:m.date,mid:m.mid,mode},brands[site],m.subject,current);
      }catch{notice('无法打开客户工具，请刷新后重试。',true);}
      finally{action.textContent=label;action.disabled=false;}
    };
    crm.append(action);
  }
  let reading;
  panel.className='attachments';
  status.setAttribute('role','status');
  open.hidden=true;
  panel.append(crm,status,open,list);
  if(box.purpose==='customer'&&!m.deal_id)crm.append(node('small','明确的回复、订单号或报价号会自动关联。新需求或多单不明确时，请手动选择。'));
  open.disabled=!box.enabled;
  if(!box.enabled)status.textContent='此邮箱已暂停。';
  row.ontoggle=()=>{
    if(!row.open)reading?.abort();
    if(row.open&&!open.disabled&&!list.childElementCount)return open.onclick();
    if(!row.open&&list.childElementCount){
      list.replaceChildren();status.textContent='';open.hidden=true;
    }
  };
  open.onclick=async()=>{
    reading=new AbortController();
    open.disabled=true;open.hidden=true;
    status.textContent='正在读取正文与附件…';
    try{
      const {readMessage}=await import('/cloud-mail-assets/read.js');
      const {files,warning,detail}=await readMessage({site,box:id,folder:view,uid:m.uid,mid:m.mid},reading.signal);
      if(!row.isConnected||!row.open){status.textContent='';return;}
      status.textContent=warning;
      if(!detail){open.hidden=false;return;}
      const message={...m,...detail,files,box:id,folder:view};
      if(detail.cc.length)list.append(node('small','抄送　'+detail.cc.join(', ')));
      if(detail.replyTo.length&&view==='inbox')list.append(node('small','回复地址　'+detail.replyTo.join(', ')));
      const body=node('div',detail.text||'此邮件没有可显示的纯文本。');
      body.className='mailText';
      const actions=node('div');
      actions.className='mailActions';
      for(const [mode,label] of [['reply','回复'],['all','回复全部'],['forward','转发']]){
        const action=node('button',label);
        if(mode==='reply')action.className='primary';
        action.onclick=()=>window.tdComposer.open(mode,message);
        actions.append(action);
      }
      list.append(actions);
      if(detail.text)actions.append(assistPanel(list,{message}));
      if(files.length)list.append(node('small','附件 · '+files.length+'　仅手动保存后计入附件存储'));
      for(const file of files){
        const item=node('div'),download=node('button','下载'),keep=node('button','长期保存'),temp=node('button','暂存 7 天'),state=node('small');
        item.className='file-item';
        download.onclick=()=>{
          const a=node('a');
          a.href=URL.createObjectURL(file);a.download=file.name;
          a.click();setTimeout(()=>URL.revokeObjectURL(a.href),30000);
        };
        async function save(retention){
          keep.disabled=temp.disabled=true;
          state.textContent='正在保存…';
          try{
            const form=new FormData();
            form.set('site',site);form.set('box',id);form.set('file',file);form.set('retention',retention);
            const r=await fetch('/api/storage/upload',{method:'POST',redirect:'manual',headers:{'X-ExportCRM':'1'},body:form});
            const data=await r.json();
            state.textContent=r.ok?data.message:data.error;
          }catch{state.textContent='未能确认保存结果，请在存储管理中核对。';}
          finally{keep.disabled=temp.disabled=false;}
        }
        keep.onclick=()=>save('keep');temp.onclick=()=>save('temp');
        state.setAttribute('role','status');
        item.append(node('strong',file.name+' · '+Math.ceil(file.size/1024)+' KB'));
        if(/\.pdf$/i.test(file.name)){
          const preview=node('button','阅读 PDF');
          preview.className='primary';
          preview.setAttribute('aria-label','阅读 PDF · '+file.name);
          preview.onclick=async()=>{
            preview.disabled=true;
            try{
              const {openPDF}=await import('/cloud-mail-assets/pdf-view.js');
              if(row.isConnected&&row.open)openPDF(file);
            }catch{state.textContent='预览组件暂时无法读取，请刷新或下载原件。';}
            finally{preview.disabled=false;}
          };
          item.append(preview);
        }
        item.append(download,keep,temp,state);
        list.append(item);
      }
      list.append(body);
    }catch(e){
      if(e.name==='AbortError'&&!row.open){status.textContent='';return;}
      open.hidden=false;status.textContent='未能读取正文与附件，请刷新后重试或在原邮箱查看。';
    }
    finally{open.disabled=false;}
  };
  if(!open.disabled)open.onclick();
  return panel;
}
function drawMessages(start=0){
  const term=$('search').value.trim();
  const batch=document.createDocumentFragment(),id=box.id,view=folder;
  for(const m of messages.slice(start)){
    const row=node('details'),head=node('summary'),subject=m.subject||'（无主题）';
    const dot=node('i');
    if(m.unread){head.className='unread';dot.setAttribute('aria-label','未读');}
    head.append(dot);
    head.append(node('span',(folder==='sent'?m.to:m.from)||'—'),node('span',subject),node('time',dateText(m.date)));
    row.append(head);
    row.ontoggle=()=>{
      if(!row.open||!row.isConnected)return;
      row.append(node('p','发件人　'+(m.from||'—')),node('p','收件人　'+(m.to||'—')),messagePanel(row,id,view,m));
    };
    batch.append(row);
  }
  if(start)$('letters').append(batch);
  else $('letters').replaceChildren(batch);
  $('count').textContent=total?(term?'搜索结果　·　':'')+'已加载 '+messages.length+' / '+total+' 封'+
    (messages.length?'　·　展开阅读正文、回复或转发':''):term?'当前文件夹没有匹配的邮件。':box.syncing?'正在读取邮件头，完成后会自动更新。':
    box.interrupted||box.issue?'同步未完成，暂时无法显示更多邮件。':
    box.more?'本文件夹尚无索引，可继续同步或等待后台更新。':
    !box.started?'还没有索引，请先启用并点击「首次同步」。':'此文件夹暂无已同步邮件。';
  $('more').hidden=offset>=total;
}
async function reader(id='',message='',append=false,view=folder,anchor=''){
  const sameBox=box&&box.id===id;
  if(!append&&!sameBox){
    $('reader').hidden=$('empty').hidden=true;
    $('search').value='';
  }
  if(folder!==view)$('search').value='';
  // A failed switch must retry the requested mailbox, not the last successful one.
  retryRead=null;
  let data;
  try{data=await list(id,append?offset:0,view,undefined,anchor);}
  catch(error){
    retryRead=error.status===404?()=>reader('','目标邮箱已不存在，已重新加载邮箱列表。请核对发件邮箱。',false,'inbox'):
      ()=>reader(id,'',append,view,anchor);
    throw error;
  }
  accounts=data.accounts;
  folder=view;
  if(!append){messages=[];offset=0;}
  if(!accounts.length){
    box=null;
    window.tdComposer.mount($('composeBar'),null);
    $('box').replaceChildren();
    $('letters').replaceChildren();
    $('syncState').textContent=$('issue').textContent=$('removeAccount').textContent='';
    history.replaceState(null,'',url('/cloud-mail'));
    $('empty').hidden=false;
    notice(message);
    return;
  }
  if(!id)id=data.selected;
  box=accounts.find(a=>a.id===id);
  window.tdComposer.mount($('composeBar'),{site,box:id,account:box.account,enabled:box.enabled});
  history.replaceState(null,'',url('/cloud-mail',id)+(anchor?'&folder='+view+'&open='+anchor:''));
  $('box').replaceChildren(...accounts.map(a=>new Option(a.account,a.id)));
  $('box').value=id;
  $('rotate').href=url('/mail-setup',id,'replace');
  $('toggle').textContent=box.enabled?'暂停同步':'恢复同步';
  $('sync').disabled=!box.enabled||!!box.syncing;
  $('sync').textContent=box.syncing?'同步中…':box.interrupted?'重试同步':
    !box.started?(box.last_sync?'重新同步':'首次同步'):box.more?'继续同步':'立即同步';
  const state=!box.enabled?'已暂停':box.syncing?'正在同步':box.interrupted?'上次同步中断':
    !box.started?(box.issue?'需核对授权':'未开始同步'):box.issue?'同步未完成':
    box.more?'分批同步中，可继续同步或等待后台更新':'自动同步已开启';
  $('syncState').textContent=[providers[box.provider][0],roles[box.purpose],state,
    box.last_sync?'上次同步 '+dateText(box.last_sync):''].filter(Boolean).join(' · ');
  $('issue').hidden=!!box.syncing||!box.issue;
  $('issue').textContent=box.syncing?'':box.issue;
  for(const key of ['inbox','sent']){
    $(key).setAttribute('aria-pressed',String(folder===key));
    $(key).textContent=(key==='inbox'?'收件箱':'已发送')+' '+box[key];
  }
  const start=messages.length,seen=new Set(messages.map(m=>m.uid));
  messages.push(...data.messages.filter(m=>!seen.has(m.uid)));
  offset+=data.messages.length;
  total=data.total;
  drawMessages(start);
  $('reader').hidden=false;
  if(anchor){
    const row=$('letters').querySelector('details');
    $('count').textContent='正在查看关联原邮件 · 点击文件夹返回完整列表';
    row.open=true;
    row.scrollIntoView({block:'center'});
  }
  if(box.enabled&&box.syncing)notice('云端正在读取本批邮件头，完成后列表会自动更新。无需重复点击。');
  else if(box.enabled&&box.interrupted)notice('上次同步未完成，已保留原有记录。可点击「重试同步」。',true);
  else notice(message||(!box.started&&box.enabled&&!box.issue?'点击「首次同步」后，云端将分批读取近 365 天的邮件头。':''));
}
$('box').onchange=()=>run(()=>reader($('box').value,'',false,'inbox'));
$('search').oninput=()=>{
  clearTimeout(searchTimer);
  searchRequest?.abort();
  const request=searchRequest=new AbortController(),id=box.id,view=folder;
  $('more').disabled=true;
  $('count').textContent='正在搜索…';
  searchTimer=setTimeout(async()=>{
    try{
      const data=await list(id,0,view,request.signal);
      if(request.signal.aborted)return;
      messages=data.messages;offset=messages.length;total=data.total;
      drawMessages();
      $('more').disabled=false;
    }catch(e){
      if(request.signal.aborted)return;
      $('count').textContent=e.message;
      $('letters').replaceChildren();
    }finally{if(searchRequest===request)searchRequest=null;}
  },320);
};
for(const key of ['inbox','sent'])$(key).onclick=()=>run(()=>reader(box.id,'',false,key));
$('refresh').onclick=()=>run(()=>reader(box.id));
$('more').onclick=()=>run(()=>reader(box.id,'',true));
function change(op){
  if(op==='sync'&&(!box.enabled||box.syncing))return;
  run(async()=>{
    notice(op==='sync'?'正在提交本批邮件头同步请求…':'正在更新云端连接…');
    let result;
    try{result=await api(null,{op,site,id:box.id});}
    catch(error){
      if(op!=='sync')throw error;
      await reader(box.id);
      if(!box.syncing&&!box.interrupted&&!box.issue)throw error;
      return;
    }
    if(op==='remove')folder='inbox';
    await reader(op==='remove'?'':box.id,result.pending?'':result.message);
  });
}
$('sync').onclick=()=>change('sync');
$('toggle').onclick=()=>change(box.enabled?'pause':'resume');
$('remove').onclick=()=>{
  $('removeAccount').textContent=brands[site]+' · '+box.account;
  $('confirm').showModal();
};
$('cancel').onclick=()=>$('confirm').close();
$('confirmRemove').onclick=()=>{$('confirm').close();change('remove');};
function title(){
  $('title').textContent=setup()?'接入云端邮箱':'云端邮箱';
  document.title=$('title').textContent+' · Export CRM';
}
$('retry').onclick=()=>{
  if(setup()||(!box&&!retryRead))return location.replace(url(location.pathname));
  run(retryRead||(()=>reader(box.id)));
};
$('site').onchange=()=>{
  $('secret').value='';
  const q=new URLSearchParams({site:$('site').value});
  if(setup()&&replacing)q.set('mode','replace');
  location.replace(location.pathname+'?'+q);
};
window.addEventListener('pagehide',()=>{stopPoll();$('secret').value='';});
window.addEventListener('pageshow',e=>{if(e.persisted)location.reload();});
async function start(){
  if(!Object.hasOwn(brands,site)||params.getAll('site').length>1)throw Error('品牌不明确，请从工作台重新进入。');
  if(!window.isSecureContext||location.protocol!=='https:')throw Error('请从工作台正式 HTTPS 地址打开云端邮箱。');
  $('site').value=site;
  $('storageLink').href=url('/storage');
  $('emptyAdd').href=$('another').href=url('/mail-setup');
  title();
  const id=params.get('id');
  if(!setup()&&(params.has('open')||params.has('record'))){
    const view=params.get('folder'),record=params.get('record');
    if(!params.has('site')||!id||params.getAll('id').length!==1||params.getAll('folder').length!==1||
      !['sent','inbox'].includes(view)||params.getAll('open').length+params.getAll('record').length!==1||
      (record!==null?view!=='sent'||!record:!params.get('open')))throw Error('邮件链接不完整，请从关联记录重新进入。');
    if(!record)return reader(id,'',false,view,params.get('open'));
    await reader(id,'',false,view);
    return window.tdComposer.open('record',{box:id,id:record});
  }
  if(!setup())return reader(id);
  accounts=(await list()).accounts;
  $('existing').replaceChildren(...accounts.map(a=>new Option(a.account+(a.enabled?'':' · 已暂停'),a.id)));
  if(id){
    if(!accounts.some(a=>a.id===id))throw Error('找不到对应的云端邮箱，请重新加载。');
    $('existing').value=id;
  }
  selectMode(params.get('mode')==='replace');
  $('setup').hidden=false;
  notice('云端独立连接，无需原电脑在线。请在本人可信设备上使用新生成的客户端授权码。');
}
run(start);
