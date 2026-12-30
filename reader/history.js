(()=>{
 const dialog=$('quoteHistory'),scope=$('historyScope'),account=$('historyAccount'),direction=$('historyFolder'),list=$('historyCandidates');
 let page=0,run=0;
 const reset=()=>{page=0;list.replaceChildren();$('historyPages').hidden=true;$('historyStatus').textContent='';};
 async function request(mode,params={}){
  const r=await fetch('/api/quote-read',{method:'POST',cache:'no-store',redirect:'error',
    headers:{'Content-Type':'application/json','X-ExportCRM':'1'},body:JSON.stringify({site,mode,...params})});
  const result=await r.json();
  if(!r.ok||result.error)throw Error(result.error||'读取失败，请重新登录或稍后重试。');
  if(result.site!==site)throw Error('品牌不一致，请重新打开。');
  return result;
 }
 async function review(row,parsed=null){
  const version=run;
  let reader;
  if(!parsed){
   try{reader=await quoteReader();}
   catch{if(dialog.open&&version===run)$('historyStatus').textContent='暂时无法加载报价工具，请刷新登录后重试。';return;}
  }
  if(!dialog.open||version!==run)return;
  if(quoteBusy||row.site!==site||row.folder!==direction.value||row.account!==account.value)return;
  if(quoteSource&&!confirm('替换上次暂存的识别结果？'))return;
  const source={site,cloud:true,name:row.folder==='sent'?'已发送 · 我方报价线索':'收到 · 客户参考价',
   folder:row.folder,date:row.date,peer:row.peer,fingerprint:row.fingerprint};
  const result=parsed||reader.parseQuote(row.evidence||'',source);
  if(parsed){
   result.source={...source,name:parsed.source.name,fingerprint:parsed.source.fingerprint};
   result.warnings.unshift('已从原附件重新读取。请核对收发方向、客户、数量和单价。');
   result.facts.unshift(row.subject);
  }else{
   result.warnings.unshift('仅核对云端已提取的原文片段。请按原邮件确认，不将分离的型号、数量和金额自动拼接。');
   result.facts.unshift(...[row.subject,row.summary,row.product,row.quantity,row.price,row.warning].filter(Boolean));
  }
  const matches=state.deals.filter(d=>d.site===site&&contactMatch(d,source.peer));
  dialog.close();clearSheet();quoteMessage=null;
  openReader(matches.length===1?matches[0]:null);
  quoteSource=result;$('readPrices').textContent='继续核对';renderSheet(result);
 }
 function attachmentPicker(card,row){
  const panel=el('div'),status=el('small'),files=el('div');
  status.setAttribute('role','status');
  const active=()=>dialog.open&&card.isConnected&&row.site===site&&account.value===row.account&&direction.value===row.folder;
  const say=text=>{if(active())status.textContent=text;};
  const read=btn('读取原件',async()=>{
   if(!active())return;
   read.disabled=true;files.replaceChildren();say('正在从原邮箱只读获取附件…');
   try{
    const {readMessage}=await import('/cloud-mail-assets/read.js');
    const result=await readMessage(row);
    if(!active())return;
    const available=result.files.filter(f=>/\.(pdf|xlsx?|csv)$/i.test(f.name));
    say(result.warning||(available.length?'选择一份附件重新核对':'本邮件未找到可读取的 PDF 或表格。'));
    for(const file of available)files.append(btn('核对 · '+file.name,async()=>{
     if(!active()||quoteBusy)return;
     const form=new FormData();form.set('file',file);
     panel.inert=true;say('正在解析原附件…');
     try{
      const {local}=await quoteReader();
      if(!active())return;
      const result=await local(site,form,say);
      if(active()){say('已读取原件。');review(row,result);}
     }catch(e){say(e.message||'请在原邮箱核对。');}
     finally{panel.inert=false;}
    }));
   }catch{say('原件暂时无法读取，请核对邮箱连接。');}
   finally{read.disabled=false;}
  });
  panel.append(read,status,files);card.append(panel);
 }
 async function load(boxes=false,next=0){
  const version=++run;
  reset();scope.disabled=true;$('historyStatus').textContent='正在读取云端线索…';
  try{
   if(boxes){
    const result=await request('history-boxes');
    if(version!==run)return;
    account.replaceChildren(new Option('请选择询盘邮箱',''));
    for(const box of result.accounts)account.add(new Option(box.account,box.account));
    if(result.accounts.length===1)account.selectedIndex=1;
    $('historyStatus').textContent=result.accounts.length?'选择方向与时间后，点「查看线索」。':'请先接入云端询盘邮箱并开启同步。';
    return;
   }
   if(!account.value)throw Error('请先选择询盘邮箱。');
   const result=await request('history-list',{account:account.value,folder:direction.value,
    days:Number($('historyDays').value),filter:$('historyFilter').value.trim(),page:next});
   if(version!==run)return;
   if(result.folder!==direction.value||result.account!==account.value||!result.rows.every(r=>r.site===site&&r.folder===direction.value&&r.account===account.value))
    throw Error('品牌、邮箱或收发方向不一致。');
   page=next;
   for(const row of result.rows){
    const card=el('article');
    card.append(el('strong',row.subject||'无主题'),el('small',[row.date?.slice(0,10),row.folder==='sent'?'我方发出':'客户来信',row.peer].filter(Boolean).join(' · ')),
     el('p',[row.product,row.quantity,row.price].filter(Boolean).join(' · ')||row.summary||'未提取明确价格'),
     el('small',row.evidence||row.reason||'请核对原件'),btn('核对线索',()=>review(row)));
    if(row.warning)card.append(el('small',row.warning));
    if(row.box&&row.mid)attachmentPicker(card,row);
    list.append(card);
   }
   $('historyStatus').textContent=result.rows.length?'本页 '+result.rows.length+' 封。仅显示线索，未写入报价。':'没有匹配的云端线索。请核对邮箱、方向、时间和客户登记表同步进度。';
   $('historyPages').hidden=!page&&!result.more;$('historyPage').textContent='第 '+(page+1)+' 页';
   $('prevHistory').disabled=!page;$('nextHistory').disabled=!result.more;
  }catch(e){if(version===run)$('historyStatus').textContent=e instanceof SyntaxError||e instanceof TypeError?'无法读取云端响应，请检查登录。':e.message;}
  finally{if(version===run)scope.disabled=false;}
 }
 function show(mail){
  if(quoteBusy)return;
  $('historyTitle').textContent=brand+' · 历史报价线索';
  direction.value=mail?.folder==='inbox'?'inbox':'sent';
  $('historyFilter').value=mail?.peer||'';
  account.replaceChildren();dialog.showModal();load(true);
 }
 $('pastQuotes').onclick=()=>show();
 $('listSheets').onclick=()=>{$('readSheet').close();show(state.emails.find(m=>m.id===quoteMessage));};
 scope.oninput=reset;$('showHistory').onclick=()=>load();
 $('prevHistory').onclick=()=>load(false,page-1);$('nextHistory').onclick=()=>load(false,page+1);
 $('closeHistory').onclick=()=>dialog.close();
 dialog.onclose=()=>{run++;scope.disabled=false;reset();};
})();
