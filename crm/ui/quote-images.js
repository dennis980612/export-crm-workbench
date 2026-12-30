// The picker never holds a customer, deal or quote selected from mutable UI state.
function imageButton(kind,record,label){
  return btn('原始报价图片',()=>{
    if(record.site===site)openQuoteImages(kind,record.id,label);
  },'openQuoteImages');
}

function quoteImageSize(n){
  return n>=1000000?(n/1000000).toFixed(2)+' MB':Math.ceil(n/1000)+' KB';
}

function inspectQuoteImage(file,src,download){
  const modal=el('dialog'),head=el('div',null,'qi-head'),paper=el('div',null,'qi-paper');
  modal.id='quoteImagePreview';
  modal.setAttribute('aria-label','查看报价图片');
  const image=el('img');
  image.alt=file.name;image.src=src;
  const zoom=btn('放大',()=>{
    const enlarged=paper.classList.toggle('qi-large');
    zoom.textContent=enlarged?'适应窗口':'放大';
  },'qiZoom');
  image.onclick=()=>zoom.click();
  image.onerror=()=>{paper.replaceChildren(el('p','图片加载失败，请刷新后重试。'));zoom.disabled=true;};
  head.append(el('strong',file.name),zoom);
  if(download)head.append(quoteImageDownload(file,download));
  head.append(btn('关闭',()=>modal.close(),'qiPreviewClose'));
  paper.append(image);modal.append(head,paper);document.body.append(modal);
  modal.onclose=()=>modal.remove();
  modal.showModal();
}
function quoteImageDownload(file,url){
  const a=el('a','下载图片','link qi-download');
  a.href=url;a.download=file.name;
  return a;
}
function pictureRow(file,src,download,remove){
  const line=el('div',null,'qi-file'),desc=el('div',null,'qi-meta'),actions=el('div',null,'qi-actions');
  const open=btn('',()=>inspectQuoteImage(file,src,download),null,'qi-open');
  open.setAttribute('aria-label','放大查看 '+file.name);
  const img=el('img');
  img.alt='';img.loading='lazy';img.src=src;img.decoding='async';
  img.onerror=()=>open.replaceChildren(el('small','查看'));
  open.append(img);
  desc.append(el('strong',file.name),el('small',quoteImageSize(file.size)));
  if(download)actions.append(quoteImageDownload(file,download));
  actions.append(btn(download?'解除关联':'移除',remove,null,download?'link qi-unlink':'link qi-remove'));
  line.append(open,desc,actions);
  return line;
}

function quoteImagePicker(dialog,draft,files,count,submit){
  const root=el('section',null,'full qi-box'),pick=el('input'),head=el('div',null,'qi-head');
  const zone=el('div',null,'qi-zone'),pending=el('div',null,'qi-pending'),msg=el('p',null,'qi-message');
  const urls=new Map(),queue={root,files,busy:false,refresh,notice:status,setBusy};
  const abort=new AbortController();
  pick.type='file';pick.hidden=true;pick.multiple=true;
  pick.id=draft?'quoteDraftFiles':'quoteImageFiles';
  pick.accept='image/png,image/jpeg,image/webp,.png,.jpg,.jpeg,.webp';
  const choose=btn('添加图片',()=>pick.click(),null,'btn qi-choose');
  const counter=el('small');
  head.append(el('strong',draft?'原始报价图片 · 选填':'添加图片'),counter);
  zone.append(choose,el('span','拖入图片或粘贴截图'),pick);
  msg.hidden=true;msg.setAttribute('role','status');
  root.append(head,zone,el('small','PNG、JPG 或静态 WebP · 每张可选 25 MiB，保存时最多 10 MiB。'),pending,msg);
  function setBusy(locked){
    queue.busy=locked;root.inert=locked;
    if(draft)$('save').disabled=locked;
    else{
      $('qiClose').disabled=locked;
      $('retryQuoteImages').hidden=locked||!files.length;
    }
  }
  function status(text,error=false){
    msg.textContent=text;msg.hidden=!text;msg.classList.toggle('error',error);
  }
  function refresh(){
    const total=count()+files.length;
    counter.textContent=total+' / 12 张';
    choose.disabled=total>=12;
    for(const [f,url] of urls)if(!files.includes(f)){
      URL.revokeObjectURL(url);urls.delete(f);
    }
    pending.replaceChildren();
    for(const file of files){
      if(!urls.has(file))urls.set(file,URL.createObjectURL(file));
      const row=pictureRow(file,urls.get(file),null,()=>{
        files.splice(files.indexOf(file),1);refresh();
        status(draft||!files.length?'':'仍有 '+files.length+' 张待上传。');
      });
      pending.append(row);
    }
    if(!draft)$('retryQuoteImages').hidden=queue.busy||!files.length;
  }
  async function add(input){
    if(!input.length||queue.busy||root.inert||!dialog.open||!root.isConnected)return;
    if(input.length+files.length+count()>12)return status('每份最多 12 张图片，请减少本次选择数量。',true);
    if(input.some(f=>!f.size||f.size>25*1048576||!/\.(?:jpe?g|png|webp)$/i.test(f.name)))
      return status('请选择 PNG、JPG 或静态 WebP，每张非空且不超过 25 MiB。',true);
    status('');setBusy(true);
    try{
      const result=await prepareQuoteImages(input);
      if(!dialog.open||!root.isConnected||!result.length)return;
      if(result.some(f=>!f.size||f.size>10*1048576))throw Error('处理后单张需在 10 MiB 以内，请降低图片大小后重试。');
      files.push(...result);refresh();
      if(draft)status('已暂存 '+files.length+' 张，确认保存报价后才上传。');
      else await submit();
    }catch(e){status(e.message||'图片处理失败，请重新选择。',true);}
    finally{setBusy(false);}
  }
  pick.onchange=()=>{const selected=Array.from(pick.files);pick.value='';add(selected);};
  root.ondragover=e=>{e.preventDefault();zone.classList.add('over');};
  root.ondragleave=()=>zone.classList.remove('over');
  root.ondrop=e=>{e.preventDefault();zone.classList.remove('over');add(Array.from(e.dataTransfer.files));};
  dialog.addEventListener('paste',e=>{
    const images=Array.from(e.clipboardData?.files||[]).filter(f=>f.type.startsWith('image/'));
    if(!images.length||queue.busy||!root.isConnected)return;
    if(e.target.closest('input, textarea')&&e.clipboardData.getData('text/plain'))return;
    e.preventDefault();add(images);
  },{signal:abort.signal});
  dialog.addEventListener('close',()=>{
    abort.abort();
    for(const url of urls.values())URL.revokeObjectURL(url);
    urls.clear();files.length=0;pending.replaceChildren();
  },{once:true});
  refresh();
  return queue;
}

function quoteImageDraft(deal,revision){
  const picker=quoteImagePicker($('editor'),true,[],()=>0);
  picker.label='询盘 · '+deal.title;
  picker.root.insertBefore(el('p','仅内部留档，客户报价单不显示。'+(revision?'旧版图片保留在原报价。':'保存报价后上传至当前版本。')),picker.root.children[1]);
  return picker;
}

function openQuoteImages(kind,id,label,staged=[]){
  if(!Number.isSafeInteger(id)||id<=0||$('quoteImages'))return;
  const dialog=el('dialog'),head=el('div',null,'qi-head'),title=el('h2','原始报价图片');
  const info=el('small',null,'qi-info'),saved=el('div',null,'qi-saved'),footer=el('div',null,'qi-footer');
  const target={site,kind,id},path='storage/quote-images',query=path+'?'+new URLSearchParams(target);
  const linked=new Map(),justSaved=staged.length>0;
  dialog.id='quoteImages';title.id='qiTitle';dialog.setAttribute('aria-labelledby',title.id);
  const close=btn('关闭',()=>leave(),'qiClose');
  const retry=btn('重试未上传的图片',()=>run(upload),'retryQuoteImages','btn primary');
  const reload=btn('刷新列表',()=>run(loadImages),'qiRefresh','btn');
  const archive=el('a','存储管理 ↗','link');
  archive.href='/storage?site='+site;archive.target='_blank';archive.rel='noopener noreferrer';
  head.append(title,close);
  footer.append(archive,reload,retry);
  dialog.append(head,el('p',brand+' · '+(kind==='quote'?'报价版本':'询盘')+' #'+id+' · '+label,'qi-target'),
    el('small','仅内部留档，不随客户报价打印或导出。'+(kind==='deal'?'此处图片归属询盘，不绑定具体报价版本。':'图片仅关联此版本。')),info,saved,footer);
  document.body.append(dialog);
  const picker=quoteImagePicker(dialog,false,staged,()=>linked.size,upload);
  dialog.insertBefore(picker.root,saved);
  dialog.showModal();
  dialog.oncancel=e=>{e.preventDefault();leave();};
  const warn=e=>{if(staged.length||picker.busy){e.preventDefault();e.returnValue='';}};
  window.addEventListener('beforeunload',warn);
  dialog.onclose=()=>{window.removeEventListener('beforeunload',warn);dialog.remove();};
  function leave(){
    if(picker.busy||staged.length&&!confirm('关闭后将放弃未上传的图片，已经保存的记录会保留。'))return;
    dialog.close();
  }
  async function run(task){
    if(picker.busy)return;
    picker.setBusy(true);saved.inert=footer.inert=true;
    try{await task();}
    catch(e){picker.notice((justSaved?'报价已保存。':'')+(e.message||'操作未完成，请刷新列表。'),true);}
    finally{picker.setBusy(false);saved.inert=footer.inert=false;}
  }
  function paint(){
    saved.replaceChildren();
    for(const file of linked.values()){
      const url='/api/'+query+'&file='+encodeURIComponent(file.id);
      saved.append(pictureRow(file,url,url+'&download=1',()=>run(async()=>{
        if(!confirm('解除「'+file.name+'」与当前记录的关联？图片仍保留在存储管理中。'))return;
        const result=await api(path,{op:'unlink',kind,id,file:file.id});
        linked.delete(file.id);paint();picker.notice(result.message||'已解除关联。');
      })));
    }
    if(!linked.size)saved.append(el('p','此记录暂无已关联图片。','qi-empty'));
    picker.refresh();
  }
  async function loadImages(){
    const result=await api(query);
    if(result.site!==site||result.kind!==kind||Number(result.id)!==id||!Array.isArray(result.files))
      throw Error('记录与当前品牌不一致，请刷新后核对。');
    linked.clear();for(const file of result.files)linked.set(file.id,file);
    if(result.limit>0)info.textContent='工作台私有桶 · 已用 '+(result.bytes/1e9).toFixed(2)+' / '+(result.limit/1e9).toFixed(0)+' GB';
    paint();
  }
  async function upload(){
    saved.inert=footer.inert=true;
    try{
      const errors=[];
      for(const file of [...staged]){
        picker.notice('正在上传 · '+file.name);
        try{
          const data=new FormData();
          for(const [key,value] of Object.entries(target))data.append(key,value);
          data.append('file',file,file.name);
          const result=await api(path,data);
          if(!result.file?.id)throw Error('请先刷新列表核对上传结果。');
          linked.set(result.file.id,result.file);staged.splice(staged.indexOf(file),1);
          paint();
        }catch(e){errors.push(file.name+' · '+e.message);}
      }
      const prefix=justSaved?'报价已保存。':'';
      if(errors.length)picker.notice(prefix+errors.length+' 张未完成，可直接重试。'+errors[0],true);
      else{
        picker.notice(prefix+'图片已关联，重复内容仅保存一份。');
        await loadImages();
      }
    }finally{saved.inert=footer.inert=false;}
  }
  run(async()=>{
    picker.notice(justSaved?'报价已保存，正在核对图片…':'正在读取图片…');
    await loadImages();
    if(staged.length)await upload();else picker.notice('');
  });
}
