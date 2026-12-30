import {sheetText} from '../cloudmail/sheets.mjs';

// Only read the text layer. Never run JavaScript, open embedded objects or dereference URLs.
function ascii85(src,cap){
  // The single character z represents four zero bytes.
  const dst=new Uint8Array(Math.min(cap,src.length*4));
  let off=0,n=0,value=0;
  function flush(size){
    if(value>0xffffffff)throw Error('base85 overflow');
    if(off+size>dst.length)throw Error('large stream');
    for(let j=0;j<size;j++)dst[off++]=(value>>>(24-j*8))&255;
    value=0;n=0;
  }
  for(const c of src){
    if(c===126)break;
    if(c<=32)continue;
    if(c===122&&!n){flush(4);continue;}
    if(c<33||c>117)throw Error('invalid base85');
    value=value*85+c-33;
    if(++n===5)flush(4);
  }
  if(n===1)throw Error('incomplete base85');
  if(n){const size=n-1;while(n++<5)value=value*85+84;flush(size);}
  return dst.subarray(0,off);
}
async function inflate(bytes,cap){
  const reader=new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  const parts=[];let length=0;
  for(;;){
    const {value,done}=await reader.read();
    if(done)break;
    length+=value.length;
    if(length>cap){await reader.cancel();throw Error('large stream');}
    parts.push(value);
  }
  if(parts.length===1)return parts[0];
  const raw=new Uint8Array(length);
  let off=0;for(const p of parts){raw.set(p,off);off+=p.length;}
  return raw;
}
// Some exporters use CID glyph numbers even for ASCII digits. Decode only an explicit,
// unambiguous ToUnicode map. A missing glyph can change a price, so reject that stream.
function unicodeMap(source){
  const map=new Map();
  let width=0;
  function add(code,hex){
    width ||= code.length;
    if(width!==code.length||![2,4].includes(width)||hex.length%4||hex.length>32||map.size>=8192)throw Error('font');
    const value=hex.replace(/.{4}/g,c=>String.fromCharCode(parseInt(c,16)));
    const id=parseInt(code,16);
    if(map.has(id)&&map.get(id)!==value)throw Error('font');
    map.set(id,value);
  }
  for(const m of source.matchAll(/beginbf(char|range)\b([\s\S]*?)endbf\1\b/g)){
    if(m[1]==='char'){
      for(const [,key,value] of m[2].matchAll(/<([\da-f]{2,4})>\s*<([\da-f]{4,32})>/gi))add(key,value);
    }else{
      for(const [,first,last,base,list] of m[2].matchAll(/<([\da-f]{2,4})>\s*<([\da-f]{2,4})>\s*(?:<([\da-f]{4})>|\[([^\]]{1,32768})\])/gi)){
        const start=parseInt(first,16),end=parseInt(last,16),offset=parseInt(base,16);
        const values=list&&Array.from(list.matchAll(/<([\da-f]{4,32})>/gi),p=>p[1]);
        if(end<start||end-start>8191||values&&values.length!==end-start+1)throw Error('font');
        for(let k=start;k<=end;k++)add(k.toString(16).padStart(first.length,'0'),values?values[k-start]:(offset+k-start).toString(16).padStart(4,'0'));
      }
    }
  }
  if(!width)throw Error('font');
  return s=>{
    let result='';
    for(let i=0;i<s.length;){
      let code=s.charCodeAt(i++);
      if(width===4)code=code*256+s.charCodeAt(i++);
      const glyph=map.get(code);
      if(!glyph||/[\x00-\x1f\ufffd]/.test(glyph))throw Error('font');
      result+=glyph;
    }
    return result;
  };
}
const western=new TextDecoder('windows-1252');
const upperBytes=western.decode(Uint8Array.from({length:128},(_,i)=>128+i));
function decode(s,font){
  if(s.startsWith('<')){
    const hex=s.slice(1,-1).replace(/\s/g,'');
    if(hex.length%2||hex.length>8192)throw Error('text');
    s=hex.replace(/../g,p=>String.fromCharCode(parseInt(p,16)));
  }else{
    s=s.slice(1,-1).replace(/\\(?:\r\n?|\n)/g,'').replace(/\\([0-7]{1,3}|[\s\S])/g,(_,c)=>/^[0-7]/.test(c)?String.fromCharCode(parseInt(c,8)&255):
      ({n:'\n',r:'\r',t:'\t',b:'',f:''})[c]??c);
  }
  if(font===null)throw Error('font');
  if(font)return font(s.replace(/[^\x00-\xff]/g,c=>String.fromCharCode(128+upperBytes.indexOf(c))));
  if(s.startsWith('\xfe\xff')||s.startsWith('\xff\xfe')){
    const bytes=Uint8Array.from(s.slice(2),c=>c.charCodeAt(0));
    return new TextDecoder(s[0]==='\xfe'?'utf-16be':'utf-16le',{fatal:true}).decode(bytes);
  }
  if(/[\x00-\x08\x0b-\x1f]/.test(s))throw Error('font');
  return s.replace(/[\x80-\x9f]/g,c=>upperBytes[c.charCodeAt(0)-128]);
}
function content(stream,fonts,orderCells){
  const rows=[];
  let count=0;
  // Process each positioning operator once. Re-scanning the text block before
  // every cell used to grow quadratically on long single-block invoices.
  for(const block of stream.matchAll(/\bBT\b([\s\S]*?)\bET\b/g)){
    let x=0,y=null,font,cell;
    const ops=/\/([^\s/]{1,80})\s+[-+\d.]+\s+Tf\b|([-+\d.]{1,20})\s+([-+\d.]{1,20})\s+(Tm|Td|TD)\b|T\*|(\((?:\\[\s\S]|[^()\\]){0,4096}\)|<[\da-fA-F\s]{2,8192}>|\[[^\]]{1,8192}\])\s*(Tj|TJ|'|")/g;
    for(const m of block[1].matchAll(ops)){
      if(m[1]){font=fonts.get(m[1]);continue;}
      if(m[4]){
        x=(m[4]==='Tm'?0:x)+Number(m[2]);
        y=(m[4]==='Tm'?0:y||0)+Number(m[3]);
        cell=null;continue;
      }
      const raw=m[5];
      if(!raw||m[6]==="'"||m[6]==='"'){y=null;cell=null;if(!raw)continue;}
      const text=raw[0]==='['?Array.from(raw.matchAll(/\((?:\\[\s\S]|[^()\\])*\)|<[\dA-Fa-f\s]+>|-?\d+(?:\.\d+)?/g),
        ([t])=>t[0]==='('||t[0]==='<'?decode(t,font):+t<=-180?' ':'').join(''):decode(raw,font);
      if(!text)continue;
      if(++count>2400)throw Error('fields');
      if(!cell){
        let row=rows.at(-1);
        if(!row||y==null||row.y==null||Math.abs(row.y-y)>1.5){row={y,cells:[]};rows.push(row);}
        cell={x,text:''};row.cells.push(cell);
      }
      cell.text+=text;
    }
  }
  if(orderCells){
    // Some generators reset the local text matrix per cell. X sorting there mixes unrelated rows.
    if(rows.some(r=>Math.abs(r.y)<=10&&r.cells.length>=8)||new Set(rows.map(r=>r.y).filter(y=>Math.abs(y)>10)).size<6)
      return rows.flatMap(r=>r.cells.map(c=>c.text.trim())).join('\n');
    // Absolute-positioned POs may paint the numeric column after all the labels.
    const lines=[];
    for(const r of rows.sort((a,b)=>b.y-a.y)){
      const last=lines.at(-1);
      if(r.y!=null&&last?.y!=null&&Math.abs(last.y-r.y)<=1.5)last.cells.push(...r.cells);
      else lines.push(r);
    }
    rows.splice(0,rows.length,...lines);
  }
  return rows.map(r=>r.cells.sort((a,b)=>a.x-b.x).map(c=>c.text.trim()).join('\t')).join('\n');
}

// PDF 1.5+ often compresses page and font dictionaries together. Offsets are relative
// to the first dictionary. Never guess which page a loose text stream belongs to.
function unpack(source,spec,objects){
  const count=Number(spec.match(/\/N\s+(\d+)\b/)?.[1]),first=Number(spec.match(/\/First\s+(\d+)\b/)?.[1]);
  if(!count||count+objects.size>1600||!first||first>48000||first>=source.length)throw Error('object stream');
  const index=source.slice(0,first).trim().split(/\s+/);
  if(index.length!==count*2||index.some(s=>!/^\d{1,9}$/.test(s)))throw Error('object index');
  for(let i=0;i<index.length;i+=2){
    const id=index[i]+' 0',start=first+Number(index[i+1]);
    const end=i+3<index.length?first+Number(index[i+3]):source.length;
    if(objects.has(id)||start>=end||end>source.length)throw Error('object offset');
    objects.set(id,source.slice(start,end));
  }
}

async function pdf(bytes,warnings,orderCells){
  const raw=western.decode(bytes);
  if(!raw.startsWith('%PDF-'))throw Error('invalid PDF');
  if(/\/Encrypt\b/.test(raw)){warnings.push('PDF 已加密，请解锁后核对。');throw Error('encrypted PDF');}
  const objects=new Map(),streams=new Map(),maps=new Map(),pages=[];
  const object=/\b(\d{1,9}\s+\d{1,5})\s+obj\b/g;
  let m,remaining=1400000,streamsRead=0;
  while((m=object.exec(raw))){
    if(objects.size>=1600)throw Error('large document');
    const begin=object.lastIndex,end=raw.indexOf('endobj',begin);
    if(end<0)throw Error('truncated');
    const body=raw.slice(begin,end),line=/\bstream(?:\r?\n|\r)/.exec(body);
    const spec=line?body.slice(0,line.index):body;
    objects.set(m[1],spec);
    object.lastIndex=end+6;
    if(!line)continue;
    const start=begin+line.index+line[0].length,stop=raw.lastIndexOf('endstream',end);
    if(stop<start)throw Error('truncated');
    const n=Number(spec.match(/\/Length\s+(\d+)\b(?!\s+\d+\s+R)/)?.[1]);
    const boundary=stop-(raw[stop-1]==='\n'?(raw[stop-2]==='\r'?2:1):0);
    streams.set(m[1],bytes.subarray(start,n>0&&start+n<=stop&&stop-start-n<=2?start+n:boundary));
  }
  async function read(id){
    if(++streamsRead>100)throw Error('too many streams');
    let stream=streams.get(id);
    const spec=objects.get(id);
    if(!stream||stream.length>1400000)throw Error('stream');
    if(/\/Filter/.test(spec)&&!/FlateDecode|ASCII85Decode/.test(spec))throw Error('filter');
    if(spec.includes('ASCII85Decode'))stream=ascii85(stream,remaining);
    if(spec.includes('FlateDecode'))stream=await inflate(stream,remaining);
    remaining-=stream.length;
    if(remaining<0)throw Error('large document');
    return western.decode(stream);
  }
  for(const id of streams.keys()){
    const spec=objects.get(id);
    if(/\/Type\s*\/ObjStm\b/.test(spec))unpack(await read(id),spec,objects);
  }
  // A font alias such as /F1 is local to the page's resource dictionary.
  async function pageFonts(spec){
    const fonts=new Map();
    for(let i=0;i<12&&!/\/Resources\b/.test(spec);i++){
      const parent=spec.match(/\/Parent\s+(\d+\s+\d+)\s+R\b/)?.[1];
      if(!parent)break;
      spec=objects.get(parent)||'';
    }
    const resources=spec.match(/\/Resources\s+(\d+\s+\d+)\s+R\b/)?.[1];
    if(resources){
      spec=objects.get(resources);
      if(!spec)throw Error('font');
    }
    const dictionary=spec.match(/\/Font\s+(\d+\s+\d+)\s+R\b/)?.[1];
    if(dictionary)spec=objects.get(dictionary)||'';
    else spec=spec.match(/\/Font\s*<<([^]*?)>>/)?.[1]||'';
    if(dictionary&&!spec)throw Error('font');
    for(const [,name,id] of spec.matchAll(/\/([^\s/]{1,80})\s+(\d+\s+\d+)\s+R\b/g)){
      const font=objects.get(id);
      const ref=font?.match(/\/ToUnicode\s+(\d+\s+\d+)\s+R\b/)?.[1];
      if(font&&!ref&&!/\/(?:Type0|Identity-[HV]|Differences)\b/.test(font))continue;
      if(ref&&!maps.has(ref)){
        try{maps.set(ref,unicodeMap(await read(ref)));}catch{maps.set(ref,null);}
      }
      const map=maps.get(ref)||null;
      fonts.set(name,fonts.has(name)&&fonts.get(name)!==map?null:map);
    }
    return fonts;
  }
  for(const spec of objects.values()){
    if(!/\/Type\s*\/Page\b/.test(spec))continue;
    if(pages.length>=80){warnings.push('PDF 超过自动读取页数上限，请核对后续页面。');break;}
    let refs=spec.match(/\/Contents\s*(\[[^\]]*\]|\d+\s+\d+\s+R)/)?.[1]||'';
    const indirect=objects.get(refs.replace(/\s+R$/,''));
    if(indirect?.trimStart().startsWith('['))refs=indirect;
    pages.push({spec,ids:Array.from(refs.matchAll(/(\d+\s+\d+)\s+R\b/g),m=>m[1])});
  }
  if(!pages.length&&objects.size===1&&streams.size===1)pages.push({spec:'',ids:[...streams.keys()]});
  const parts=[];
  let size=0,failed=false,unmapped=false;
  for(const {spec,ids} of pages){
    if(remaining<=0||size>=60000||streamsRead>=100||parts.length>=80){failed=true;break;}
    try{
      const fonts=await pageFonts(spec),chunks=[];
      for(const id of ids){
        if(maps.has(id)||/\/(?:Image|FontFile\w*|ObjStm|XRef|EmbeddedFile)\b/.test(objects.get(id)))throw Error('non-text');
        chunks.push(await read(id));
      }
      const text=content(chunks.join('\n'),fonts,orderCells);
      if(!text){failed=true;continue;}
      if(size+text.length>60000){failed=true;break;}
      parts.push(text);size+=text.length;
    }catch(e){failed=true;unmapped||=e.message==='font';}
  }
  if(unmapped)warnings.push('PDF 字体编码无法可靠识别，请打开附件核对或使用 OCR。');
  else if(!parts.length)warnings.push('PDF 没有可识别的文字层，请打开附件使用 OCR。');
  else if(failed)warnings.push('PDF 部分内容未能识别，请逐页核对，必要时使用 OCR。');
  return parts.join('\n').trim();
}
export async function attachmentText(file,warnings=[],{orderCells=false}={}){
  const isPdf=/\.pdf$/i.test(file?.name);
  if(!file?.bytes?.length||file.bytes.length>(isPdf?4:1)*1024*1024){
    if(isPdf)warnings.push('PDF 为空或超过自动读取的 4 MiB 上限，请打开原件核对。');
    throw Error('File size');
  }
  if(isPdf)return pdf(file.bytes,warnings,orderCells);
  if(/\.csv$/i.test(file.name)&&file.bytes[0]===254&&file.bytes[1]===255){
    const text=new TextDecoder('utf-16be',{fatal:true}).decode(file.bytes);
    return sheetText({name:file.name,bytes:new TextEncoder().encode(text)});
  }
  if(/\.(xlsx?|csv)$/i.test(file.name))return sheetText(file);
  throw Error('Unsupported attachment');
}
