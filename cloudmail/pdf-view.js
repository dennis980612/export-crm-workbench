import {asset,canvas,linesOf,ocr} from '../reader/pdf-tools.mjs';

function node(tag,text,id){
  const el=document.createElement(tag);
  if(text)el.textContent=text;
  if(id)el.id=id;
  return el;
}

export async function openPDF(file){
  if(document.getElementById('pdfViewer'))return;
  const dialog=node('dialog','','pdfViewer'),heading=node('div'),tools=node('div'),content=node('div','','pdfContent');
  const close=node('button','关闭','pdfClose'),prev=node('button','上一页','pdfPrev'),next=node('button','下一页','pdfNext');
  const meter=node('span','','pdfPage'),out=node('button','−'),zoom=node('button','100%'),plus=node('button','＋');
  const pageBox=node('div','','pdfPaper'),textBox=node('section'),transcript=node('pre','','pdfText');
  const scan=node('button','识别本页 OCR','pdfOCR'),copy=node('button','复制文字'),all=node('button','提取全文');
  const status=node('small','','pdfStatus'),label=node('strong','本页文字'),row=node('div');
  const stop=new AbortController(),recognized=new Map();
  let pdf,doc,task,rendering,image,current=1,scale=1,busy=true,showingAll=false;
  dialog.setAttribute('aria-labelledby','pdfName');dialog.setAttribute('aria-describedby','pdfStatus');
  status.setAttribute('role','status');transcript.tabIndex=0;pageBox.tabIndex=0;
  out.setAttribute('aria-label','缩小');plus.setAttribute('aria-label','放大');zoom.title='恢复原始比例';
  heading.append(node('h2',file.name,'pdfName'),close);
  tools.append(prev,meter,next,out,zoom,plus,scan);
  row.append(label,all,copy);
  textBox.append(row,transcript,node('small','识别内容仅供核对，型号、数量和金额以左侧或上方原页为准。'));
  content.append(pageBox,textBox);dialog.append(heading,tools,status,content);document.body.append(dialog);
  function notify(s){status.textContent=s;}
  function update(){
    prev.disabled=busy||current===1;next.disabled=busy||!doc||current===doc.numPages;
    meter.textContent=doc?current+' / '+doc.numPages:'…';
    scale=Math.min(3,Math.max(.5,scale));zoom.textContent=Math.round(scale*100)+'%';
    if(image)image.style.width=zoom.textContent;
    out.disabled=!image||scale<=.5;plus.disabled=!image||scale>=3;zoom.disabled=!image;
    copy.disabled=busy||!transcript.textContent;
    scan.disabled=busy||!image;all.disabled=busy||!doc;
    all.textContent=showingAll?'本页文字':'提取全文';
  }
  async function action(fn){
    busy=true;update();
    try{await fn();}
    catch(e){
      if(!dialog.open)return;
      notify(e.name==='PasswordException'?'这是加密 PDF，请下载并在受信任的阅读器中打开。':
        e.name==='InvalidPDFException'?'文件损坏或不是有效 PDF，请下载原件核对。':
        '未能完成读取。可尝试本页 OCR，或下载原件核对。');
    }finally{busy=false;update();}
  }
  function display(text,full=false){
    showingAll=full;
    label.textContent=full?'全文':recognized.has(current)?'本页 OCR':'本页文字';
    transcript.textContent=text;transcript.scrollTop=0;
  }
  async function recognize(){
    const text=(await ocr(image,notify,stop.signal)).trim();
    if(!text){notify('未识别到文字，请查看原页面。');return;}
    recognized.set(current,text);display(text);
    notify('已识别第 '+current+' 页，请对照原页核对数字和小数点。');
  }
  async function draw(n){
    current=n;image=null;pageBox.replaceChildren();display('');update();
    pageBox.scrollTop=pageBox.scrollLeft=content.scrollTop=0;
    notify('正在读取第 '+n+' 页…');
    const page=await doc.getPage(n);
    try{
      const text=recognized.get(n)||await page.getTextContent().then(c=>linesOf(c.items)).catch(()=>'');
      display(text);
      if(!dialog.open)return;
      const view=page.getViewport({scale:2.2});
      const paper=canvas(view.width,view.height);
      const viewport=page.getViewport({scale:2.2*paper.width/view.width});
      rendering=page.render({viewport,canvasContext:paper.getContext('2d'),annotationMode:pdf.AnnotationMode.DISABLE});
      await rendering.promise;
      if(!dialog.open)return;
      image=paper;image.id='pdfCanvas';pageBox.replaceChildren(image);update();
      if(!text)await recognize();
      else notify('第 '+n+' 页已打开。若文字缺行或乱码，可点「识别本页 OCR」。');
    }finally{rendering=null;page.cleanup();}
  }
  async function extract(){
    if(showingAll){await draw(current);return;}
    if(doc.numPages>100){notify('超过 100 页，请逐页阅读或下载原件。');return;}
    const pages=[];let length=0,missing=0;
    for(let i=1;i<=doc.numPages&&dialog.open;i++){
      notify('正在读取文字层 '+i+' / '+doc.numPages);
      let text=recognized.get(i);
      if(!text){
        const page=await doc.getPage(i);
        try{text=await page.getTextContent().then(c=>linesOf(c.items)).catch(()=>'');}
        finally{page.cleanup();}
      }
      if(!text)missing++;
      length+=text.length;
      if(length>1000000){notify('全文超过 100 万字符，请逐页读取。');return;}
      pages.push('第 '+i+' 页\n'+(text||'［本页无可用文字，请打开本页进行 OCR］'));
    }
    if(!dialog.open)return;
    display(pages.join('\n\n'),true);
    notify(missing?missing+' 页没有文字层，逐页打开后可自动识别，再提取全文。':'已提取全部 '+pages.length+' 页的文字。');
  }
  prev.onclick=()=>action(()=>draw(current-1));next.onclick=()=>action(()=>draw(current+1));
  out.onclick=()=>{scale-=.25;update();};plus.onclick=()=>{scale+=.25;update();};zoom.onclick=()=>{scale=1;update();};
  scan.onclick=()=>action(recognize);all.onclick=()=>action(extract);
  copy.onclick=async()=>{
    try{await navigator.clipboard.writeText(transcript.textContent);notify('已复制'+label.textContent+'。');}
    catch{notify('浏览器未允许复制，请选择文字后手动复制。');}
  };
  close.onclick=()=>dialog.close();
  dialog.onclose=()=>{
    stop.abort();rendering?.cancel();task?.destroy().catch(()=>{});
    recognized.clear();image=null;dialog.remove();
  };
  dialog.showModal();
  await action(async()=>{
    notify('正在加载私有 PDF 阅读器…');
    pdf=await import(asset('pdf.mjs'));
    if(!dialog.open)return;
    pdf.GlobalWorkerOptions.workerSrc=asset('pdf.worker.mjs');
    const data=new Uint8Array(await file.arrayBuffer());
    if(!dialog.open)return;
    task=pdf.getDocument({data,isEvalSupported:false,useWorkerFetch:false,disableFontFace:true,enableXfa:false,maxImageSize:16000000});
    doc=await task.promise;
    if(dialog.open)await draw(1);
  });
}
