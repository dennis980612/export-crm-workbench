// Local only. Decode one source at a time and never replace an image with a larger file.
const qpMiB=1024*1024;
function qpSize(n){
  return n>=1000000?(n/1000000).toFixed(2)+' MB':Math.max(1,Math.round(n/1000))+' KB';
}
async function prepareQuoteFile(file,mode){
  if(!file.size||file.size>25*qpMiB)throw Error('请选择非空、单张不超过 25 MiB 的图片。');
  const ext=file.name.trim().toLowerCase().match(/\.(png|jpe?g|webp)$/)?.[1].replace('jpeg','jpg');
  if(!ext)throw Error('仅支持 JPG、PNG 和静态 WebP。');
  const mime='image/'+(ext==='jpg'?'jpeg':ext);
  if(file.type&&file.type!==mime&&file.type!=='application/octet-stream')throw Error('图片类型与扩展名不符。');
  let size;
  try{size=dimensions(new Uint8Array(await file.arrayBuffer()),ext);}catch{}
  if(!size?.[0]||!size[1]||Math.max(...size)>16384||size[0]*size[1]>48000000)
    throw Error('无法读取图片或尺寸过大，请使用静态图片（最多 4800 万像素）。');
  const original=()=>({file,width:size[0],height:size[1],kept:true});
  if(mode==='original'){
    if(file.size>10*qpMiB)throw Error('原图超过 10 MiB，请切换到高清或省空间。');
    return original();
  }
  const edge=mode==='high'?3200:2200;
  if(file.size<=96*1024&&Math.max(...size)<=edge)return original();
  const url=URL.createObjectURL(file),img=new Image(),canvas=document.createElement('canvas');
  try{
    img.src=url;
    await img.decode();
    const scale=Math.min(1,edge/Math.max(img.naturalWidth,img.naturalHeight));
    const width=canvas.width=Math.max(1,Math.round(img.naturalWidth*scale));
    const height=canvas.height=Math.max(1,Math.round(img.naturalHeight*scale));
    const ctx=canvas.getContext('2d');
    ctx.imageSmoothingEnabled=true;ctx.imageSmoothingQuality='high';
    ctx.drawImage(img,0,0,width,height);
    const encode=(type,quality)=>new Promise(resolve=>canvas.toBlob(resolve,type,quality));
    let blob=await encode('image/webp',mode==='high' ? .94 : .86);
    if(!blob||blob.type!=='image/webp'){
      ctx.globalCompositeOperation='destination-over';ctx.fillStyle='#fff';ctx.fillRect(0,0,width,height);
      blob=await encode('image/jpeg',mode==='high' ? .95 : .89);
    }
    // Avoid shrinking fine print just to meet a byte target.
    if(mode==='standard'&&blob?.size>500000){
      const smaller=await encode(blob.type,blob.type==='image/webp' ? .78 : .82);
      if(smaller?.size&&smaller.type===blob.type&&smaller.size<blob.size)blob=smaller;
    }
    if(!blob?.size)throw Error('当前浏览器无法压缩此图片，请选择保留原图。');
    if(blob.size>=file.size&&file.size<=10*qpMiB)return original();
    if(blob.size>10*qpMiB)throw Error('处理后仍超过 10 MiB，请改用省空间模式或分张上传。');
    const name=file.name.replace(/\.[^.]+$/,'').slice(0,188)+(blob.type==='image/webp'?'.webp':'.jpg');
    return {file:new File([blob],name,{type:blob.type,lastModified:file.lastModified}),width,height,kept:false};
  }finally{
    canvas.width=canvas.height=0;
    img.removeAttribute('src');URL.revokeObjectURL(url);
  }
}

async function prepareQuoteImages(files){
  if(!files.length)return [];
  if($('quotePrepare'))throw Error('请先完成当前图片预览。');
  const dialog=el('dialog');dialog.id='quotePrepare';dialog.setAttribute('aria-labelledby','qpTitle');
  dialog.innerHTML='<div class="between qp-top"><h2 id="qpTitle">核对报价图片</h2><button type="button" id="qpCancel" class="btn">取消</button></div>'+
    '<div class="qp-controls"><label>保存方式<select id="qpMode"><option value="standard">省空间 · 长边 2200 像素</option><option value="high">高清 · 长边 3200 像素</option><option value="original">保留原图 · 不压缩</option></select></label>'+
    '<div id="qpTotal" role="status"></div></div>'+
    '<div class="qp-layout"><div id="qpRows" aria-label="待保存图片"></div><div class="qp-view"><div class="between"><strong id="qpFile"></strong><button id="qpZoom" type="button" class="link">原尺寸查看</button></div>'+
    '<div id="qpPaper"><img id="qpImg" alt="保存效果预览"></div></div></div>'+
    '<div class="qp-foot"><small id="qpTip"></small><button type="button" id="qpAccept" class="btn primary" disabled>使用图片</button></div>';
  document.body.append(dialog);
  const mode=$('qpMode'),total=$('qpTotal'),tip=$('qpTip'),list=$('qpRows'),paper=$('qpPaper'),image=$('qpImg'),zoom=$('qpZoom'),accept=$('qpAccept');
  const before=files.reduce((n,f)=>n+f.size,0);
  let ready=[],finished=false,showURL='';
  function revoke(){
    image.removeAttribute('src');
    if(showURL)URL.revokeObjectURL(showURL);
    showURL='';
  }
  function view(i){
    const row=ready[i];if(!row)return;
    revoke();
    for(const [j,b] of Array.from(list.children).entries())b.setAttribute('aria-pressed',String(j===i));
    $('qpFile').textContent=(i+1)+' / '+files.length+' · '+row.width+' × '+row.height+' · '+(row.kept?'原图':row.file.type==='image/webp'?'WebP':'JPG');
    showURL=URL.createObjectURL(row.file);image.src=showURL;
    paper.classList.remove('qp-zoom');zoom.textContent='原尺寸查看';zoom.disabled=false;
    paper.scrollTop=paper.scrollLeft=0;
  }
  zoom.onclick=image.onclick=()=>{
    zoom.textContent=paper.classList.toggle('qp-zoom')?'适应窗口':'原尺寸查看';
    paper.scrollTop=paper.scrollLeft=0;
  };
  async function process(){
    ready=[];list.replaceChildren();revoke();
    accept.disabled=mode.disabled=zoom.disabled=true;
    total.classList.remove('qp-error');$('qpFile').textContent='';
    tip.textContent=mode.value==='original'?'按原文件保存，可能包含拍摄位置等元数据。单张上限 10 MiB。':
      '只上传选定的版本。请放大核对小数点和型号，不清楚可改用高清。若原图更小则沿用原图。';
    let after=0;
    for(const [i,file] of files.entries()){
      total.textContent='本机处理中 · '+(i+1)+' / '+files.length;
      try{
        const item=await prepareQuoteFile(file,mode.value);
        if(finished)return;
        ready.push(item);after+=item.file.size;
        const b=btn('',()=>view(i),null,'qp-item');
        b.append(el('strong',file.name),el('small',qpSize(file.size)+' → '+qpSize(item.file.size)));
        list.append(b);b.setAttribute('aria-pressed','false');
        if(!i)view(0);
      }catch(e){
        if(finished)return;
        total.classList.add('qp-error');total.textContent='第 '+(i+1)+' 张 · '+(e.name==='Error'?e.message:'无法解码，请检查文件后重试。');
        mode.disabled=false;return;
      }
    }
    total.textContent=qpSize(before)+' → '+qpSize(after)+(before>after?' · 节省 '+Math.round(100*(1-after/before))+'%':' · 保留原图');
    mode.disabled=accept.disabled=false;
    accept.textContent=($('quoteImages')?.open?'上传 ':'使用 ')+files.length+' 张图片';
  }
  return new Promise(resolve=>{
    function finish(selected){
      finished=true;revoke();dialog.close();dialog.remove();resolve(selected);
    }
    mode.onchange=process;
    $('qpCancel').onclick=()=>finish([]);
    dialog.oncancel=e=>{e.preventDefault();finish([]);};
    accept.onclick=()=>{if(!accept.disabled)finish(ready.map(item=>item.file));};
    dialog.showModal();process();
  });
}
