// Read visible, literal cells only. No spreadsheet engine, macros or external references.
const view=b=>new DataView(b.buffer,b.byteOffset,b.byteLength);
const word=(v,i)=>v.getUint16(i,true),dword=(v,i)=>v.getUint32(i,true);
const unicode=(b,charset='utf-8')=>new TextDecoder(charset,{fatal:true}).decode(b);
function check(ok){if(!ok)throw Error('SHEET');}

function collect(){
  const lines=[];
  let size=0;
  return {
    row(values){
      check(values.length<=64);
      const line=Array.from(values,x=>{
        const text=String(x??'').replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]+/g,' ').trim();
        return /^[=@]|^[-+]\s*[a-z_]+\s*\(/i.test(text)?'':text;
      }).join('\t').trimEnd();
      if(!line)return;
      if(size+line.length>20000)return false;
      lines.push(line);size+=line.length+1;
      return lines.length<500&&size<20000;
    },
    text(){check(lines.length);return lines.join('\n');}
  };
}

function csv(bytes,out){
  let text;
  if(bytes[0]===255&&bytes[1]===254)text=unicode(bytes,'utf-16le');
  else try{text=unicode(bytes);}catch{text=unicode(bytes,'gbk');}
  check(!text.includes('\0'));
  const first=text.trimStart().slice(0,8192).split(/\r?\n/,1)[0].split('"').filter((_,i)=>i%2===0).join('');
  const sep=first.includes('\t')?'\t':first.split(';').length>first.split(',').length?';':',';
  let row=[],value='',quoted=false,closed=false;
  for(let i=0;i<=text.length;i++){
    const c=text[i]??'\n';
    if(c==='"'){
      if(quoted&&text[i+1]==='"'){value+='"';i++;}
      else if(quoted){closed=true;quoted=false;}
      else{check(!closed&&!value);quoted=true;}
    }else if(!quoted&&(c===sep||c==='\n'||c==='\r')){
      row.push(value);check(row.length<=64);
      value='';closed=false;
      if(c!==sep){
        if(out.row(row)===false)return;
        row=[];
        if(c==='\r'&&text[i+1]==='\n')i++;
      }
    }else if(closed)check(c===' ');
    else{value+=c;check(value.length<=20000);}
  }
  check(!quoted);
}

function numeric(n,fmt=''){
  if(!Number.isFinite(n))return '';
  if(fmt.includes('%'))return +(100*n).toPrecision(12)+'%';
  if(/^0{2,16}$/.test(fmt)&&Number.isInteger(n)&&n>=0)return String(n).padStart(fmt.length,'0');
  const mark=fmt.replace(/\[\$-/g,'[').match(/USD|EUR|GBP|CNY|RMB|CAD|AUD|JPY|HKD|[$€¥£]/i)?.[0];
  return (mark?mark.toUpperCase()+' ':'')+String(n);
}

// Never extract the archive to disk. Read only known workbook parts within both advertised and actual limits.
function zip(bytes){
  const v=view(bytes),entries=new Map();
  let end=bytes.length-22;
  while(end>=Math.max(0,bytes.length-65557)&&dword(v,end)!==0x06054b50)end--;
  check(end>=0&&end+22+word(v,end+20)===bytes.length&&dword(v,end+4)===0);
  const count=word(v,end+10);
  let pos=dword(v,end+16),total=0;
  check(count<=256&&pos+dword(v,end+12)===end);
  for(let i=0;i<count;i++){
    check(dword(v,pos)===0x02014b50&&!(word(v,pos+8)&1));
    const n=word(v,pos+28),path=unicode(bytes.subarray(pos+46,pos+46+n));
    check(path&&!entries.has(path)&&!/^[\\\/]|\\|:|(?:^|\/)\.\.?(?:$|\/)|[\x00-\x1f]|vbaproject|macrosheets/i.test(path));
    const method=word(v,pos+10),length=dword(v,pos+24),packed=dword(v,pos+20),p=dword(v,pos+42);
    total+=length;check(total<=8*1024*1024);
    check(dword(v,p)===0x04034b50&&word(v,p+8)===method&&word(v,p+26)===n&&
      unicode(bytes.subarray(p+30,p+30+n))===path);
    const offset=p+30+n+word(v,p+28);
    check(offset+packed<=dword(v,end+16));
    entries.set(path,{method,length,data:bytes.subarray(offset,offset+packed)});
    pos+=46+n+word(v,pos+30)+word(v,pos+32);
  }
  check(pos===end);
  let remaining=2*1024*1024;
  return async(path,optional=false)=>{
    if(optional&&!entries.has(path))return '';
    check(entries.has(path));
    const {method,length,data}=entries.get(path);
    remaining-=length;
    check(remaining>=0&&length<=1024*1024&&(method===0||method===8));
    let raw=data;
    if(method===8){
      const stream=new Response(data).body.pipeThrough(new DecompressionStream('deflate-raw'));
      const reader=stream.getReader();
      raw=new Uint8Array(length);
      let i=0;
      for(;;){
        const {value,done}=await reader.read();
        if(done)break;
        if(i+value.length>length){await reader.cancel();check(false);}
        raw.set(value,i);i+=value.length;
      }
      check(i===length);
    }
    check(raw.length===length);
    const xml=unicode(raw);
    check(!/<!DOCTYPE|<!ENTITY|<!\[CDATA/i.test(xml));
    return xml.replace(/<!--[^]*?-->/g,'').replace(/(<\/?)[\w.-]+:/g,'$1');
  };
}

const entities={amp:'&',lt:'<',gt:'>',quot:'"',apos:"'"};
function unescapeXML(s){
  return s.replace(/&(#\d{1,7}|#x[\da-fA-F]{1,6}|amp|lt|gt|quot|apos);/g,(_,name)=>
    entities[name]??String.fromCodePoint(name[1]==='x'?parseInt(name.slice(2),16):+name.slice(1)));
}
function* tags(xml,tag){
  const opening=new RegExp('<'+tag+'\\b([^<>]*)>','g'),close='</'+tag+'>';
  let match;
  while((match=opening.exec(xml))){
    check(match[1].length<=8192);
    const attrs=Object.create(null);
    for(const a of match[1].matchAll(/\s([\w.:-]{1,64})\s*=\s*(?:"([^"]*)"|'([^']*)')/g))attrs[a[1]]=unescapeXML(a[2]??a[3]);
    let content='';
    if(!match[1].endsWith('/')){
      const end=xml.indexOf(close,opening.lastIndex);
      check(end>=0);
      content=xml.slice(opening.lastIndex,end);opening.lastIndex=end+close.length;
    }
    yield {attrs,content};
  }
}
const strings=xml=>Array.from(tags(xml,'t'),t=>unescapeXML(t.content)).join('');
const hidden=attrs=>attrs.hidden==='1'||attrs.hidden==='true';
async function xlsx(bytes,out){
  const read=zip(bytes);
  const relationships=new Map();
  for(const {attrs:a} of tags(await read('xl/_rels/workbook.xml.rels'),'Relationship')){
    if(a.TargetMode==='External'||!a.Type?.endsWith('/worksheet'))continue;
    const path=a.Target.replace(/^\/xl\//,'');
    check(/^worksheets\/[\w.-]+\.xml$/.test(path)&&!relationships.has(a.Id));
    relationships.set(a.Id,'xl/'+path);
  }
  const shared=[];
  for(const {content} of tags(await read('xl/sharedStrings.xml',true),'si')){
    check(shared.length<10000);shared.push(strings(content));
  }
  const styles=await read('xl/styles.xml',true),formats=new Map([['9','%'],['10','%']]);
  for(const {attrs:a} of tags(styles,'numFmt'))formats.set(a.numFmtId,a.formatCode||'');
  const xf=tags(styles,'cellXfs').next().value;
  const patterns=Array.from(tags(xf?.content||'','xf'),c=>formats.get(c.attrs.numFmtId));
  let sheets=0,cells=0;
  for(const {attrs:sheet} of tags(await read('xl/workbook.xml'),'sheet')){
    if(sheet.state&&sheet.state!=='visible')continue;
    check(++sheets<=12);
    const xml=await read(relationships.get(sheet['r:id'])),skip=new Set();
    for(const {attrs:a} of tags(xml,'col'))if(hidden(a)){
      for(let i=Math.max(1,+a.min);i<=Math.min(+a.max,64);i++)skip.add(i);
    }
    for(const {attrs,content} of tags(xml,'row')){
      if(hidden(attrs))continue;
      const row=[];
      let col=0;
      for(const cell of tags(content,'c')){
        const a=cell.attrs;
        check(++cells<=12000);
        if(a.r){
          const ref=a.r.match(/^([A-Z]{1,3})[1-9]\d*$/);check(ref);
          col=0;
          for(const ch of ref[1])col=col*26+ch.charCodeAt(0)-64;
        }else col++;
        if(col>64||skip.has(col)||a.t==='e'||/<f\b/.test(cell.content))continue;
        const value=tags(cell.content,'v').next().value?.content||'';
        if(a.t==='inlineStr')row[col-1]=strings(cell.content);
        else if(a.t==='s'){check(/^\d+$/.test(value)&&+value<shared.length);row[col-1]=shared[+value];}
        else if(value)row[col-1]=a.t&&a.t!=='n'?unescapeXML(value):numeric(+value,patterns[a.s]);
      }
      if(out.row(row)===false)return;
    }
  }
}

// Small BIFF8 workbooks use either a normal FAT chain or the root's mini stream.
function workbook(bytes){
  const v=view(bytes),end=0xfffffffe;
  check(dword(v,0)===0xe011cfd0&&dword(v,4)===0xe11ab1a1&&word(v,28)===0xfffe);
  const span=2**word(v,30);
  check((span===512||span===4096)&&word(v,32)===6&&bytes.length%span===0&&dword(v,56)===4096);
  const sectors=bytes.length/span-1;
  function sector(n){
    check(n<sectors);return bytes.subarray((n+1)*span,(n+2)*span);
  }
  const count=dword(v,44);
  check(count&&count<=109&&dword(v,72)===0);
  const fat=new Uint8Array(count*span);
  for(let i=0;i<count;i++)fat.set(sector(dword(v,76+4*i)),span*i);
  function chain(n,length,mini=null){
    const table=mini?.table||view(fat),size=mini?64:span;
    const limit=mini?mini.data.length:bytes.length;
    check(length<=limit);
    const out=new Uint8Array(length||limit),visited=new Set();
    let p=0;
    while(n!==end){
      check(!visited.has(n)&&p<out.length);visited.add(n);
      const part=mini?mini.data.subarray(n*size,(n+1)*size):sector(n);
      check(part.length===size);
      out.set(part.subarray(0,out.length-p),p);
      p+=size;n=dword(table,4*n);
    }
    check(p>=length);return out.subarray(0,p);
  }
  const directory=view(chain(dword(v,48),0));
  let book,root;
  for(let p=0;p<directory.byteLength;p+=128){
    const type=directory.getUint8(p+66);
    if(!type)continue;
    const length=word(directory,p+64);
    check(length>=2&&length<=64);
    const label=unicode(new Uint8Array(directory.buffer,p,length-2),'utf-16le');
    check(!/vba|encryptedpackage|encryptioninfo/i.test(label));
    const entry={start:dword(directory,p+116),length:dword(directory,p+120)};
    if(type===5){check(!root);root=entry;}
    if(type===2&&/^(workbook|book)$/i.test(label)){check(!book);book=entry;}
  }
  check(root&&book&&book.length);
  if(book.length>=4096)return chain(book.start,book.length);
  check(root.length&&dword(v,64));
  const table=view(chain(dword(v,60),dword(v,64)*span));
  return chain(book.start,book.length,{table,data:chain(root.start,root.length)});
}

function xls(bytes,out){
  const data=workbook(bytes),v=view(data);
  const targets=[],shared=[],patterns=[],formats=new Map([[9,'%'],[10,'%']]);
  const rkBuffer=new DataView(new ArrayBuffer(8));
  function rk(num){
    rkBuffer.setUint32(4,num&~3,true);
    return (num&2?num>>2:rkBuffer.getFloat64(0,true))/(num&1?100:1);
  }
  let records=0;
  function* stream(start,type){
    check(word(v,start)===0x809&&word(v,start+4)===0x600&&word(v,start+6)===type);
    for(let p=start;p<data.length;){
      const key=word(v,p),size=word(v,p+2);
      p+=4;
      check(++records<=16000&&p+size<=data.length&&key!==0x2f);
      if(key===0x0a)return;
      yield [key,view(data.subarray(p,p+size))];p+=size;
    }
    check(false);
  }
  function str(record,p){
    const count=word(record,p),flags=record.getUint8(p+2);
    p+=3;
    const rich=flags&8?word(record,p):0;
    if(flags&8)p+=2;
    const extended=flags&4?dword(record,p):0;
    if(flags&4)p+=4;
    const len=count*(1+(flags&1)),next=p+len+rich*4+extended;
    check(next<=record.byteLength&&count<=10000); // Spanning CONTINUE records require manual review.
    const s=new Uint8Array(record.buffer,record.byteOffset+p,len);
    return [flags&1?unicode(s,'utf-16le'):String.fromCharCode(...s),next];
  }
  for(const [key,r] of stream(0,5)){
    if(key===0x85){
      check(r.getUint8(5)!==1&&r.getUint8(5)!==6);
      if(!r.getUint8(4)&&!r.getUint8(5))targets.push(dword(r,0));
    }else if(key===0xfc){
      const n=dword(r,4);check(n<=4000&&!shared.length);
      let p=8;
      for(let i=0;i<n;i++){
        const [text,next]=str(r,p);shared.push(text);p=next;
      }
    }else if(key===0x41e)formats.set(word(r,0),str(r,2)[0]);
    else if(key===0xe0)patterns.push(word(r,2));
  }
  check(targets.length<=12);
  for(const start of targets){
    const rows=new Map(),hiddenRows=new Set(),hiddenCols=new Set();
    for(const [key,r] of stream(start,0x10)){
      if(key===0x208&&word(r,12)&0x20)hiddenRows.add(word(r,0));
      if(key===0x7d&&word(r,8)&1)for(let i=word(r,0);i<=Math.min(word(r,2),63);i++)hiddenCols.add(i);
      if(![0xfd,0x204,0x203,0x27e,0xbd].includes(key))continue;
      const y=word(r,0),x=word(r,2);
      check(y<2000&&x<64);
      if(!rows.has(y))rows.set(y,[]);
      const row=rows.get(y),fmt=i=>formats.get(patterns[word(r,i)]);
      if(key===0xfd){const index=dword(r,6);check(index<shared.length);row[x]=shared[index];}
      else if(key===0x204)row[x]=str(r,6)[0];
      else if(key===0x203)row[x]=numeric(r.getFloat64(6,true),fmt(4));
      else if(key===0x27e)row[x]=numeric(rk(dword(r,6)),fmt(4));
      else{
        const last=word(r,r.byteLength-2);
        check(last>=x&&last<64&&r.byteLength===6+(last-x+1)*6);
        for(let j=x,p=4;j<=last;j++,p+=6)row[j]=numeric(rk(dword(r,p+2)),fmt(p));
      }
    }
    for(const [i,row] of [...rows].sort((a,b)=>a[0]-b[0])){
      if(hiddenRows.has(i))continue;
      for(const col of hiddenCols)delete row[col];
      if(out.row(row)===false)return;
    }
  }
}

export async function sheetText({name,bytes}){
  try{
    check(bytes instanceof Uint8Array&&bytes.length>0&&bytes.length<=1024*1024);
    const out=collect();
    if(/\.csv$/i.test(name))csv(bytes,out);
    else if(/\.xlsx$/i.test(name))await xlsx(bytes,out);
    else if(/\.xls$/i.test(name))xls(bytes,out);
    else check(false);
    return out.text();
  }catch{throw Error('SHEET');}
}
