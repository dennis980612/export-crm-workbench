// Bounded MIME decoding. Never render HTML, follow URLs or analyze forwarded messages.
const utf8=new TextDecoder();
const clean=/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g;
const extensions={
  'application/pdf':'pdf','application/vnd.ms-excel':'xls','text/csv':'csv',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet':'xlsx'
};
const fileTypes=/\.(?:pdf|xlsx?|csv|docx?|pptx?|txt|rtf|ods|odt|jpe?g|png|gif|webp|bmp|tiff?|heic|zip|7z|rar|gz|tar|dwg|dxf|stp|step|igs|iges|stl|sldprt|sldasm|slddrw|x_t|prt|asm|3mf)$/i;

function split(raw){
  const start=raw.subarray(0,32768);
  let pos=0,end;
  while((end=start.indexOf(10,pos))>=0){
    if(end===pos||(end===pos+1&&start[pos]===13)){
      const fields=Object.create(null);
      const lines=utf8.decode(start.subarray(0,pos)).replace(/\r?\n[ \t]+/g,' ').split(/\r?\n/);
      for(const line of lines){
        const at=line.indexOf(':');
        if(at<1)continue;
        const key=line.slice(0,at).trim().toLowerCase();
        if(key==='message-id'&&key in fields)throw Error('duplicate id');
        if((key==='in-reply-to'||key==='references')&&key in fields)fields.ambiguousRefs=true;
        fields[key]??=line.slice(at+1).trim();
      }
      return {fields,body:raw.subarray(end+1)};
    }
    pos=end+1;
  }
  throw Error('missing header');
}

function params(value){
  const result=Object.create(null);
  for(const m of value.matchAll(/;\s*([\w.*-]+)\s*=\s*(?:"((?:[^"\\]|\\.)*)"|([^;]*))/g)){
    result[m[1].toLowerCase()]=m[2]?.replace(/\\(["\\])/g,'$1')??m[3].trim();
  }
  return result;
}

function filename(info,key,decodeWords){
  let encoded=info[key+'*'];
  const parts=Object.keys(info).filter(k=>k.startsWith(key+'*')&&k!==key+'*');
  if(parts.length){
    if(parts.length>16||encoded!==undefined)throw Error('filename');
    const starred=info[key+'*0*']!==undefined;
    encoded='';
    for(let i=0;i<parts.length;i++){
      const segment=key+'*'+i;
      if(starred&&info[segment+'*']!==undefined)encoded+=info[segment+'*'];
      else if(info[segment]!==undefined)encoded+=starred?info[segment].replaceAll('%','%25'):info[segment];
      else throw Error('filename');
    }
    if(!starred)return decodeWords(encoded);
  }
  if(!encoded)return decodeWords(info[key]||'');
  const [,charset,data]=encoded.match(/^([^']*)'[^']*'(.*)$/)||[];
  if(!data)throw Error('filename');
  const raw=data.replace(/%([0-9a-f]{2})/gi,(_,n)=>String.fromCharCode(parseInt(n,16)));
  return new TextDecoder(charset||'utf-8',{fatal:true}).decode(Uint8Array.from(raw,c=>c.charCodeAt(0)));
}

function nibble(b){
  if(b>=48&&b<=57)return b-48;
  if(b>=65&&b<=70)return b-55;
  if(b>=97&&b<=102)return b-87;
  return -1;
}
function decode(bytes,encoding){
  if(encoding==='base64'){
    const source=utf8.decode(bytes);
    if(Uint8Array.fromBase64)return Uint8Array.fromBase64(source);
    const raw=atob(source),data=new Uint8Array(raw.length);
    for(let i=0;i<data.length;i++)data[i]=raw.charCodeAt(i);
    return data;
  }
  if(encoding==='quoted-printable'){
    const out=new Uint8Array(bytes.length);
    let n=0;
    for(let i=0;i<bytes.length;i++){
      if(bytes[i]===61){
        if(bytes[i+1]===10){i++;continue;}
        if(bytes[i+1]===13&&bytes[i+2]===10){i+=2;continue;}
        const hi=nibble(bytes[i+1]),lo=nibble(bytes[i+2]);
        if(hi>=0&&lo>=0){out[n++]=hi*16+lo;i+=2;continue;}
      }
      out[n++]=bytes[i];
    }
    return out.subarray(0,n);
  }
  if(!['','7bit','8bit','binary'].includes(encoding))throw Error('encoding');
  return bytes;
}

// Locate MIME boundaries before decoding transfer encodings or charsets.
function* parts(body,boundary,truncated){
  if(!boundary||!/^[\x20-\x7e]{1,70}$/.test(boundary))throw Error('boundary');
  const mark='--'+boundary;
  let start=-1;
  for(let i=body.indexOf(45);i>=0;i=body.indexOf(45,i+1)){
    if((i&&body[i-1]!==10)||body[i+1]!==45)continue;
    if(!body.subarray(i,i+mark.length).every((b,j)=>b===mark.charCodeAt(j))||i+mark.length>body.length)continue;
    let j=i+mark.length;
    const last=body[j]===45&&body[j+1]===45;
    if(last)j+=2;
    while(body[j]===32||body[j]===9)j++;
    if(body[j]===13)j++;
    if(body[j]!==10&&!(last&&j===body.length))continue;
    if(start>=0)yield body.subarray(start,i-(body[i-2]===13?2:1));
    if(last)return;
    start=j+1;
  }
  // A truncated multipart can still contain complete nested parts. Never yield a cut-off leaf.
  if(truncated&&start>=0){
    const tail=body.subarray(start);
    if(/^multipart\//i.test(split(tail).fields['content-type']||''))yield tail;
  }
  throw Error('incomplete');
}

const symbols={nbsp:' ',amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",commat:'@',ndash:'–',mdash:'—',
  hellip:'…',euro:'€',pound:'£',yen:'¥',times:'×',plusmn:'±',deg:'°',lsquo:'‘',rsquo:'’',ldquo:'“',rdquo:'”'};
function entities(s){
  return s.replace(/&([a-z]{2,10}|#\d{1,7}|#x[\da-f]{1,6});/gi,(raw,key)=>{
    if(key[0]!=='#')return Object.hasOwn(symbols,key.toLowerCase())?symbols[key.toLowerCase()]:raw;
    const cp=key[1].toLowerCase()==='x'?parseInt(key.slice(2),16):+key.slice(1);
    return cp>0&&cp<=0x10ffff?String.fromCodePoint(cp):' ';
  });
}
function htmlText(text,detail){
  text=text.replace(/<!--[^]*?(?:-->|$)|<(head|script|style|template|noscript)\b[^>]*>[^]*?(?:<\/\1\s*>|$)/gi,' ');
  if(!detail)return entities(text.replace(/<blockquote\b[^>]*>[^]*?(?:<\/blockquote\s*>|$)/gi,' ')
    .replace(/<\/?(?:br|div|p|li|tr|hr|h[1-6])\b[^>]*>/gi,'\n').replace(/<\/?[a-z!][^<>]*>/gi,' '));
  let href='';
  return entities(text.replace(/<(!|\/?)([a-z][\w:-]*)\b([^<>]*)>/gi,(_,close,tag,attrs)=>{
    switch(tag.toLowerCase()){
      case 'td':case 'th':return close?'\t':'';
      case 'a':{
        if(close){const suffix=href?' ('+href+')':'';href='';return suffix;}
        const attr=attrs.match(/\shref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+))/i);
        const link=attr?.slice(1).find(Boolean)||'';
        href=/^(?:https?:\/\/|mailto:|tel:)/i.test(link)&&link.length<=2048?link:'';
        return '';
      }
      case 'img':{
        const alt=attrs.match(/\salt\s*=\s*(?:"([^"]+)"|'([^']+)')/i);
        return alt?'[图片：'+(alt[1]||alt[2])+']':'';
      }
      case 'blockquote':return close?'\n':'\n──── 引用 ────\n';
      default:return /^(?:br|div|p|li|tr|hr|section|h[1-6])$/i.test(tag)?'\n':'';
    }
  })).replace(/[ \f\v]+/g,' ').replace(/[ \t]+\r?\n/g,'\n');
}
function decodeText(bytes,charset,html,warnings){
  if(!charset&&html)charset=utf8.decode(bytes.subarray(0,2048)).match(/<meta\b[^<>]*charset\s*=\s*["']?([\w.-]+)/i)?.[1];
  if(/^(?:us-)?ascii$/i.test(charset))charset='utf-8';
  try{return new TextDecoder(charset||'utf-8',{fatal:true}).decode(bytes);}
  catch{
    warnings.add('字符编码异常，部分符号可能不准确。');
    const guess=utf8.decode(bytes);
    if(!guess.includes('\ufffd'))return guess;
    if(charset)try{return new TextDecoder(charset).decode(bytes);}catch{}
    try{return new TextDecoder('gb18030',{fatal:true}).decode(bytes);}
    catch{return new TextDecoder('windows-1252').decode(bytes);}
  }
}
const placeholder=s=>s.length<240&&/^(?:view (?:in|this (?:message|email) in) (?:a |your )?browser|this (?:message|email) is [^\n]{0,60}html format|请使用.{0,30}(?:浏览器|HTML))/i.test(s);
function preferred(a,b){
  if(!a||placeholder(a))return b;
  return !placeholder(b)&&b.length>=a.length?b:a;
}

// Mask quoted names, encoded words and nested comments before splitting addresses.
// Decoding a display name first could turn its commas or angle brackets into mailboxes.
function maskNames(value){
  let out='',quoted=false,depth=0;
  value=value.replace(/=\?[^\s?]{1,40}\?[qb]\?[^?\r\n]{1,2048}\?=/gi,'""');
  for(let i=0;i<value.length;i++){
    const c=value[i];
    if((quoted||depth)&&c==='\\'){i++;continue;}
    if(depth){
      if(c==='(')depth++;
      if(c===')')depth--;
    }else if(c==='"'){
      quoted=!quoted;
      if(quoted)out+='""';
    }else if(!quoted){
      if(c==='('){depth++;out+=' ';}
      else out+=c;
    }
  }
  return quoted||depth?'':out;
}

function contactFields(fields){
  const cc=new Set(),refs=new Set();
  for(const part of maskNames(fields.cc||'').split(/[,;]/)){
    const name=part.trim();
    const address=(name.match(/^[^<>]*<([^<>]+)>$/)?.[1]??name).trim().toLowerCase();
    if(address.length<=254&&!address.startsWith('.')&&!address.includes('..')&&!address.includes('.@')&&
       /^[a-z0-9!#$%&'*+/=?^_\x60{|}~.-]{1,64}@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,24}$/.test(address))cc.add(address);
    if(cc.size===20)break;
  }
  let parent,ambiguous=fields.ambiguousRefs;
  for(const key of ['in-reply-to','references']){
    if(!(key in fields))continue;
    const value=maskNames(fields[key]),pattern=/<[!-;=?-~]{1,498}>/g;
    const ids=value.match(pattern)||[];
    if(!ids.length||ids.length>32||value.replace(pattern,'').trim()||
       ids.some(id=>!/^<[!-;=?A-~]+@[!-;=?A-~]+>$/.test(id)||id===fields['message-id']))ambiguous=true;
    if(key==='in-reply-to'){
      if(ids.length===1)parent=ids[0];
      else ambiguous=true;
    }else if(parent&&ids.at(-1)!==parent)ambiguous=true;
    for(const id of ids.slice(-32))if(refs.size<32)refs.add(id);
  }
  return {...(cc.size?{cc:[...cc]}:{}),...(refs.size?{refs:[...refs]}:{}),
    ...(ambiguous?{ambiguousRefs:true}:parent?{parent}:{})};
}

const ocrTypes={'image/png':'png','image/jpeg':'jpg','image/jpg':'jpg','image/webp':'webp','application/pdf':'pdf'};
const decorative=/(?:^|[-_ .])(?:logo|e?signature|signatur|icon|avatar|spacer|pixel|tracking|banner|qrcode|facebook|linkedin|twitter|instagram|whatsapp|wechat|签名档?|图标|二维码|标志)(?:[-_ .@\d]|$)/i;
// Only inspect bounded container metadata. Never decompress image data in the mail reader.
export function dimensions(bytes,ext){
  const d=new DataView(bytes.buffer,bytes.byteOffset,bytes.length),n=bytes.length;
  if(ext==='png'){
    if(d.getUint32(0)!==0x89504e47||d.getUint32(4)!==0x0d0a1a0a||d.getUint32(8)!==13||
       d.getUint32(12)!==0x49484452||d.getUint32(n-8)!==0x49454e44||d.getUint32(n-4)!==0xae426082)return;
    let data=false;
    for(let i=33,k=0;i+12<=n&&k++<2048;){
      const size=d.getUint32(i),tag=d.getUint32(i+4);
      if(tag===0x6163544c)return; // APNG
      if(tag===0x49444154&&size)data=true;
      if(tag===0x49454e44)return data&&!size&&i+12===n?[d.getUint32(16),d.getUint32(20)]:null;
      i+=12+size;
    }
  }else if(ext==='jpg'){
    if(d.getUint16(0)!==0xffd8||d.getUint16(n-2)!==0xffd9)return;
    let frame;
    for(let i=2,k=0;i+4<n&&k++<256;){
      if(bytes[i++]!==255)return;
      const tag=bytes[i++],size=d.getUint16(i);
      if(size<2||i+size>=n-2)return;
      if(tag===0xda)return size>=8?frame:null;
      if(tag>=0xc0&&tag<=0xc2){
        if(frame||size<11||bytes[i+2]!==8)return;
        frame=[d.getUint16(i+5),d.getUint16(i+3)];
      }
      i+=size;
    }
  }else if(ext==='webp'){
    if(d.getUint32(0)!==0x52494646||d.getUint32(4,true)!==n-8||d.getUint32(8)!==0x57454250)return;
    let canvas,frame,k=0;
    for(let i=12;i<n;){
      const tag=d.getUint32(i),size=d.getUint32(i+4,true),at=i+8;
      i=at+size+(size&1);
      if(++k>64||i>n||tag===0x414e494d||tag===0x414e4d46)return;
      if(tag===0x56503858){ // VP8X
        if(canvas||size!==10||(bytes[at]&2))return;
        canvas=[1+(d.getUint32(at+4,true)&0xffffff),1+(d.getUint32(at+6,true)>>>8)];
      }else if(tag===0x5650384c){ // VP8L
        if(frame||size<5||bytes[at]!==47)return;
        const bits=d.getUint32(at+1,true);
        frame=[1+(bits&16383),1+((bits>>>14)&16383)];
      }else if(tag===0x56503820){ // VP8
        if(frame||size<10||(d.getUint32(at+3)>>>8)!==0x9d012a)return;
        frame=[d.getUint16(at+6,true)&16383,d.getUint16(at+8,true)&16383];
      }
    }
    if(!canvas||frame&&frame[0]===canvas[0]&&frame[1]===canvas[1])return frame;
  }
}
export function ocrFile(name,kind,body,transfer,inline){
  const ext=name.match(/\.(png|jpe?g|webp|pdf)$/i)?.[1].toLowerCase().replace('jpeg','jpg');
  if(!ext)return 'unsupported';
  if(kind!=='application/octet-stream'&&ocrTypes[kind]!==ext)return 'invalid';
  if(ext!=='pdf'&&decorative.test(name))return 'decorative';
  const bytes=decode(body,transfer);
  if(!bytes.length||bytes.length>4*1024*1024)return 'invalid';
  let width,height;
  if(ext==='pdf'){
    if(!/^%PDF-\d\.\d/.test(utf8.decode(bytes.subarray(0,8)))||
       !/%%EOF\s*$/.test(utf8.decode(bytes.subarray(-1024))))return 'invalid';
  }else{
    [width,height]=dimensions(bytes,ext)||[];
    if(!width||!height||Math.max(width,height)>8192||width*height>24000000)return 'invalid';
    if(Math.min(width,height)<100||width*height<(inline?180000:90000))return 'decorative';
  }
  const file={name,bytes:bytes.buffer.byteLength===bytes.length?bytes:new Uint8Array(bytes),
    type:ext==='pdf'?'application/pdf':'image/'+(ext==='jpg'?'jpeg':ext)};
  return width?{...file,width,height}:file;
}

export function parseMime(raw,mid,decodeWords,truncated=false,headersOnly=false,filesOnly=false,detail=false,limitMiB=1,ocr=false){
  if(ocr){filesOnly=true;detail=false;}
  detail=filesOnly&&detail;
  if(filesOnly&&truncated&&!detail)return {attachments:[],warning:'整封邮件超过 12 MiB，请在原邮箱查看。'};
  const root=split(raw);
  if(((headersOnly||filesOnly)&&!mid)||(mid&&decodeWords(root.fields['message-id']||'')!==mid)){
    const warning='邮件标识与索引不符，未识别。';
    return headersOnly?{warning}:ocr?{attachments:[],warning}:{text:'',attachments:[],warning};
  }
  const contacts=filesOnly?{}:contactFields(root.fields);
  if(headersOnly)return contacts;
  const warnings=new Set(),attachments=[],skipped={decorative:0,unsupported:0,invalid:0};
  let plain='',html='',nodes=0;
  if(truncated)warnings.add(detail?'整封邮件超过 12 MiB，仅展示可读取的部分，附件可能不完整，请核对原邮箱。':
    '邮件超过 '+limitMiB+' MiB，仅识别已完整读取的部分。');
  function visit({fields,body},depth,forwarded=false){
    const type=fields['content-type']||'text/plain',kind=type.split(';',1)[0].trim().toLowerCase();
    const disposition=fields['content-disposition']||'';
    const attachment=/^attachment\b/i.test(disposition);
    const transfer=(fields['content-transfer-encoding']||'').replace(/\([^()]{0,128}\)$/,'').trim().toLowerCase();
    if(detail&&kind==='message/rfc822'&&!attachment&&depth<6&&(!truncated||depth)){
      const quoted=visit(split(decode(body,transfer)),depth+1,true);
      return quoted?'\n──── 转发邮件 ────\n'+quoted:'';
    }
    if(kind.startsWith('message/')||kind==='multipart/digest')return;
    const info=params(type);
    if(kind.startsWith('multipart/')){
      if(attachment)return;
      if(depth>=6)throw Error('depth');
      const sections=[];
      try{
        for(const part of parts(body,info.boundary,truncated)){
          if(++nodes>48)throw Error('parts');
          try{
            const section=visit(split(part),depth+1,forwarded);
            if(section)sections.push(section);
          }catch(error){
            if(filesOnly&&!detail&&error.message==='incomplete')throw error;
            warnings.add('部分邮件内容无法完整解码。');
          }
        }
      }catch(error){
        if(!detail)throw error;
        if(!truncated)warnings.add('邮件分段不完整，请核对原邮箱。');
      }
      // Alternatives describe the same body. Mixed/related parts may contain distinct sections.
      if(kind==='multipart/alternative')return sections.reduce(preferred,'');
      return sections.join('\n\n');
    }
    if(!depth&&truncated&&!detail)return;
    const label=filename(params(disposition),'filename',decodeWords)||filename(info,'name',decodeWords);
    const inferPDF=kind==='application/pdf'&&!label.includes('.');
    const ext=(ocr||!filesOnly)&&Object.hasOwn(ocrTypes,kind)?ocrTypes[kind]:extensions[kind];
    const name=inferPDF||(ocr||!filesOnly)&&kind.startsWith('image/')&&ext&&!label.includes('.')?
      (label||'未命名附件')+'.'+ext:label||(ext?'未命名附件.'+ext:'');
    const image=kind.startsWith('image/')||kind==='application/octet-stream'&&/\.(?:png|jpe?g|webp)$/i.test(name);
    if(!filesOnly&&image){
      let candidate;
      try{candidate=ocrFile(name,kind,body,transfer,!attachment);}catch{candidate='invalid';}
      if(typeof candidate==='object'||attachment&&candidate!=='decorative')
        warnings.add('图片附件需打开原件核对或使用 OCR。');
      return;
    }
    if(ocr&&image&&!name){skipped.unsupported++;return;}
    if(name||attachment){
      if(forwarded||!depth&&truncated)return;
      if((ocr||!filesOnly)&&/^application\/(?:x-)?pkcs7-signature$/.test(kind)&&/^smime\.p7s$/i.test(name))return;
      if(!name||name.length>180||/[\/\\:\x00-\x1f\x7f]/.test(name)||name.includes('..')||
         (filesOnly&&/[<>|?*\x80-\x9f\u202a-\u202e\u2066-\u2069]/.test(name))){
        if(ocr)skipped.invalid++;
        warnings.add('附件文件名缺失或不符合要求，已跳过。');
        return;
      }
      if(ocr){
        if(attachments.length>=8){skipped.unsupported++;warnings.add('OCR 每封最多处理 8 个附件。');return;}
        let file;
        try{file=ocrFile(name,kind,body,transfer,!attachment);}catch{file='invalid';}
        if(typeof file==='string')skipped[file]++;
        else attachments.push(file);
        return;
      }
      if(!(filesOnly?fileTypes:/\.(?:pdf|xlsx?|csv)$/i).test(name)){
        const category=/\.(?:zip|7z|rar|gz|tar)$/i.test(name)?'压缩包':
          /\.(?:docx?|pptx?|txt|rtf|ods|odt)$/i.test(name)?'文档':
          /\.(?:dwg|dxf|stp|step|igs|iges|stl|sldprt|sldasm|slddrw|x_t|prt|asm|3mf)$/i.test(name)?'图纸':
          /\.(?:vcf|vcard)$/i.test(name)?'联系人名片':/\.ics$/i.test(name)?'日历':
          /^winmail\.dat$/i.test(name)?'Outlook 封装':'';
        const ext=name.match(/\.([a-z0-9]{1,8})$/i)?.[1].toUpperCase();
        if(/\.(?:png|jpe?g|gif|bmp|webp|tiff?|heic)$/i.test(name))
          warnings.add('图片附件需打开原件核对或使用 OCR。');
        else warnings.add(category?category+'附件不支持自动识别，请核对原件。':
          ext?'暂不支持 '+ext+' 附件，请核对原件。':'不支持的附件类型，已跳过。');
        return;
      }
      if(attachments.length>=(filesOnly?24:4)){
        warnings.add(filesOnly?'附件超出 24 个，已跳过余下附件。':'自动识别仅处理前 4 个支持的附件。');
        return;
      }
      const bytes=decode(body,transfer);
      if(inferPDF&&utf8.decode(bytes.subarray(0,5))!=='%PDF-'){
        warnings.add('无后缀附件未通过 PDF 文件头校验，已跳过。');
        return;
      }
      if(filesOnly&&bytes.length>8*1024*1024){warnings.add('单个附件超过 8 MiB，请在原邮箱查看。');return;}
      if(bytes.length)attachments.push({name,bytes:filesOnly&&bytes.buffer.byteLength!==bytes.length?new Uint8Array(bytes):bytes});
      return;
    }
    if(filesOnly&&!detail)return;
    if(kind!=='text/plain'&&kind!=='text/html'||plain&&!placeholder(plain)||kind==='text/html'&&html)return;
    // Decode the complete transfer first. Slicing encoded Base64 can invalidate the entire body.
    let bytes=decode(body,transfer);
    const byteLimit=detail?4*1024*1024:192*1024;
    if(bytes.length>byteLimit){warnings.add('正文较长，仅显示开头部分。');bytes=bytes.subarray(0,byteLimit);}
    let text=decodeText(bytes,info.charset,kind==='text/html',warnings);
    if(kind==='text/html')text=htmlText(text,detail);
    text=text.replace(clean,'').replace(/\r\n?/g,'\n').trim();
    if(detail)return text.replace(/\n{3,}/g,'\n\n');
    text=text.replace(/[ \t]+/g,' ').replace(/\n(?: *\n)+/g,'\n\n');
    const maxText=24000;
    if(text.length>maxText)warnings.add('正文较长，仅识别开头部分。');
    if(kind==='text/plain')plain=text.slice(0,maxText);
    else html=text.slice(0,maxText);
  }
  let displayed='';
  try{displayed=visit(root,0)||'';}catch{
    if(filesOnly)return {attachments:[],warning:'邮件格式异常或内容不完整，请在原邮箱查看。'};
    if(!truncated)warnings.add('邮件内容无法完整解码。');
  }
  if(filesOnly&&detail){
    if(displayed.length>1048576)warnings.add('正文超过 1,048,576 字符，余下部分请在原邮箱查看。');
    const addresses=cc=>contactFields({cc}).cc||[];
    const h=root.fields;
    return {attachments,warning:[...warnings].join(''),detail:{
      text:displayed.slice(0,1048576),replyTo:addresses(h['reply-to']||h.from),toList:addresses(h.to),cc:addresses(h.cc)
    }};
  }
  if(ocr){
    if(skipped.unsupported)warnings.add('含 OCR 暂不支持的附件，请核对原件。');
    if(skipped.invalid)warnings.add('附件格式、尺寸或内容校验未通过，单件上限为 4 MiB。');
    return {attachments,skipped,warning:[...warnings].join('')};
  }
  if(filesOnly)return {attachments,warning:[...warnings].join('')};
  const text=placeholder(plain)&&html?html:plain||html;
  if(!text&&!attachments.length&&!warnings.size)warnings.add('未找到可识别的正文或报价附件。');
  return {text,attachments,warning:[...warnings].join(''),...contacts};
}
