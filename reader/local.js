import {parseQuote} from './parse.mjs';
import {sheetText} from '../cloudmail/sheets.mjs';
import {asset,canvas,linesOf,ocr} from './pdf-tools.mjs';
export {parseQuote};

async function imageText(file,notify){
 const bmp=await createImageBitmap(file).catch(()=>{throw Error('无法解码图片，请检查 PNG、JPEG 或 WebP 文件。');});
 const c=canvas(bmp.width,bmp.height),ctx=c.getContext('2d');
 ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);ctx.drawImage(bmp,0,0,c.width,c.height);bmp.close();
 return ocr(c,notify);
}
async function pdfText(bytes,notify){
 notify('正在读取 PDF 文字层…');
 const pdf=await import(asset('pdf.mjs'));
 pdf.GlobalWorkerOptions.workerSrc=asset('pdf.worker.mjs');
 const task=pdf.getDocument({data:bytes,isEvalSupported:false,useWorkerFetch:false,disableFontFace:true,
  enableXfa:false,maxImageSize:16000000,stopAtErrors:true});
 const pages=[];let scanned=0;
 try{
  const doc=await task.promise;
  if(doc.numPages>20)throw Error('每次最多读取 20 页 PDF，请拆分后重试。');
  for(let i=1;i<=doc.numPages;i++){
   const page=await doc.getPage(i);
   let text=linesOf((await page.getTextContent()).items);
   if(!text.trim()){
    if(++scanned>3)throw Error('每次最多识别 3 页扫描件，请拆分 PDF 或上传单页截图。');
    const source=page.getViewport({scale:2}),c=canvas(source.width,source.height);
    const viewport=page.getViewport({scale:c.width/source.width*2});
    await page.render({viewport,canvasContext:c.getContext('2d')}).promise;
    text=await ocr(c,notify);
   }
   pages.push(text);page.cleanup();
  }
  return {text:pages.join('\n'),scanned};
 }finally{await task.destroy();}
}
export async function local(site,input,notify){
 if(!['orbit','meadow'].includes(site))throw Error('请选择业务站点。');
 const file=input instanceof FormData?input.get('file'):null;
 if(file&&file.size>8*1024*1024)throw Error('文件超过 8 MiB，请拆分后重试。');
 let name='粘贴原文',text=input.text||'',scanned=false,sheet=false;
 const bytes=file?new Uint8Array(await file.arrayBuffer()):new TextEncoder().encode(text);
 const digest=await crypto.subtle.digest('SHA-256',bytes);
 const fingerprint='qr-'+site+'-'+Array.from(new Uint8Array(digest).slice(0,12),b=>b.toString(16).padStart(2,'0')).join('');
 if(file){
  name=file.name.slice(0,180);
  if(/\.pdf$/i.test(file.name)){
   try{({text,scanned}=await pdfText(bytes,notify));}
   catch(e){throw Error(/[\u3400-\u9fff]/.test(e.message)?e.message:'无法读取 PDF。请检查加密、文件完整性与浏览器版本，或上传单页截图。');}
  }else if(/\.(xlsx?|csv)$/i.test(file.name)){
   sheet=true;
   if(bytes.length>1048576)throw Error('Excel 或 CSV 不能超过 1 MiB。大表可直接复制所需区域到「粘贴报价」。');
   try{text=await sheetText({name:file.name,bytes});}
   catch{throw Error('表格可能加密、超出读取范围或没有可读单元格。请复制带表头的明细到「粘贴报价」。');}
  }else if(/\.(png|jpe?g|webp)$/i.test(file.name)){
   text=await imageText(file,notify);scanned=true;
  }else throw Error('请选择 PDF、XLSX、XLS、CSV、PNG、JPEG 或 WebP。');
 }
 if(!text.trim())throw Error('没有读到文字，请使用清晰截图或粘贴原文。');
 const result=parseQuote(text.slice(0,60000),{site,name,fingerprint});
 if(scanned){
  result.ocr_text=text.slice(0,60000);
  result.warnings.unshift('包含 OCR 识别结果，请重点核对型号、小数点、数量与币种。');
 }
 if(sheet)result.warnings.unshift('只读取可见单元格的静态值，最多 500 行、2 万字符。公式和隐藏区域不参与识别。');
 if(text.length>60000)result.warnings.push('只读取了前 6 万字符，请按页拆分后核对。');
 return result;
}
