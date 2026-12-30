import {connect} from 'cloudflare:sockets';
import {parseMime} from './mime.mjs';
import {decodeWords} from './words.mjs';

const providers={
  tencent:['imap.exmail.qq.com','Sent Messages'],
  aliyun:['imap.qiye.aliyun.com','&XfJT0ZAB-'],
  gmail:['imap.gmail.com','[Gmail]/Sent Mail']
};
const pageSize=16, maxUid=4294967295;
const utf8=new TextDecoder(), encoder=new TextEncoder();
class MailError extends Error {
  constructor(code){super(code);this.code=code;}
}
function fail(code='PROTOCOL'){throw new MailError(code);}
function quoted(value){
  if(typeof value!=='string'||!/^[\x20-\x7e]{1,512}$/.test(value))fail();
  return '"'+value.replace(/["\\]/g,'\\$&')+'"';
}

// IMAP literal lengths are octets, not JS string lengths. Read bytes before decoding.
function protocol(socket,budget=1024*1024){
  const reader=socket.readable.getReader(),writer=socket.writable.getWriter();
  let buffer=new Uint8Array(), bytes=0, serial=0;
  async function take(size=null,binary=false){
    const parts=[];
    let count=0;
    while(count!==size){
      if(!buffer.length){
        const {value,done}=await reader.read();
        if(done)fail('CONNECT');
        bytes+=value.length;
        if(bytes>budget)fail('LIMIT');
        buffer=value;
      }
      const end=size===null?buffer.indexOf(10):-1;
      const n=size===null?(end<0?buffer.length:end+1):Math.min(size-count,buffer.length);
      parts.push(buffer.subarray(0,n));
      buffer=buffer.subarray(n);
      count+=n;
      if((!binary&&count>512*1024)||parts.length>8192)fail('LIMIT');
      if(end>=0)break;
    }
    if(parts.length===1)return binary?parts[0]:utf8.decode(parts[0]);
    const all=new Uint8Array(count);
    let at=0;
    for(const part of parts){all.set(part,at);at+=part.length;}
    return binary?all:utf8.decode(all);
  }
  async function line(){
    const s=await take();
    if(!s.endsWith('\r\n'))fail();
    return s.slice(0,-2);
  }
  async function command(text,error='PROTOCOL',binaryLimit=0){
    const tag='T'+(++serial);
    await writer.write(encoder.encode(tag+' '+text+'\r\n'));
    const records=[];
    for(;;){
      let s=await line();
      if(s.startsWith(tag+' ')){
        const status=s.slice(tag.length+1);
        if(/^OK\b/i.test(status))return records;
        if(error===null&&/^(?:NO|BAD)\b/i.test(status))return null;
        fail(error||'PROTOCOL');
      }
      if(/^\* BYE\b/i.test(s))fail('CONNECT');
      if(!s.startsWith('* ')||records.length>=2048)fail();
      const literal=s.match(/\{(\d+)\}$/);
      let value;
      if(literal){
        if(+literal[1]>(binaryLimit||32768))fail('LIMIT');
        value=await take(+literal[1],!!binaryLimit);
        const tail=await line();
        if(/\{\d+\}$/.test(tail))fail();
        if(binaryLimit&&!/^(?:[ \t]+[a-zA-Z].*)?[ \t]*\)$/.test(tail))fail();
        s=s.slice(0,literal.index)+tail;
      }
      records.push({s,value});
    }
  }
  return {line,command};
}

async function sentFolder(command,fallback){
  const folders=await command('LIST "" "*"',null);
  for(const {s,value} of folders||[]){
    const m=s.match(/^\* LIST \(([^)]*)\) (?:NIL|"(?:\\.|[^"\\])*") (.*)$/i);
    if(!m||!m[1].toLowerCase().split(' ').includes('\\sent'))continue;
    const name=value??m[2].replace(/^"(.*)"$/,'$1').replace(/\\(["\\])/g,'$1');
    if(/^[\x20-\x7e]{1,512}$/.test(name))return name;
  }
  return fallback;
}

function message(uid,s,headers){
  const fields=Object.create(null);
  for(const entry of headers.split(/\r?\n\r?\n/,1)[0].replace(/\r?\n[ \t]+/g,' ').split(/\r?\n/)){
    const i=entry.indexOf(':');
    if(i>0)fields[entry.slice(0,i).toLowerCase()]??=entry.slice(i+1).trim();
  }
  const field=(key,length)=>decodeWords(fields[key]||'').slice(0,length);
  const stamp=s.match(/\bINTERNALDATE "([^"]+)"/i)?.[1]||fields.date||'';
  const time=Date.parse(stamp.trim().replace(/^(\d{1,2})-(\w{3})-/,'$1 $2 '));
  if(!Number.isFinite(time))fail();
  const flags=s.match(/\bFLAGS \(([^)]*)\)/i)?.[1]||'';
  return {uid,date:new Date(time).toISOString(),unread:!flags.toLowerCase().split(' ').includes('\\seen'),
    subject:field('subject',500),from:field('from',500),to:field('to',1000),mid:field('message-id',500)};
}

async function search(command,criteria){
  const records=await command('UID SEARCH '+criteria);
  const result=records.find(r=>/^\* SEARCH(?: |$)/i.test(r.s));
  if(!result)fail();
  const text=result.s.slice(8).trim();
  if(!text)return [];
  const ids=text.split(/ +/).map(Number);
  if(ids.length>50000)fail('LIMIT');
  if(ids.some(id=>!Number.isInteger(id)||id<1||id>maxUid))fail();
  return ids;
}

async function examine(command,folder,fallback){
  const target=folder==='inbox'?'INBOX':await sentFolder(command,fallback);
  const open=await command('EXAMINE '+quoted(target),'FOLDER');
  const validity=open.map(r=>r.s.match(/^\* OK \[UIDVALIDITY (\d+)\]/i)?.[1]).find(Boolean);
  if(!validity||+validity<1||+validity>maxUid)fail();
  return validity;
}

async function retrieve(command,folder,fallback,cursor,verifyOnly){
  const validity=await examine(command,verifyOnly?'inbox':folder,fallback);
  const out={validity,high:0,before:0,messages:[],more:false};
  if(verifyOnly)return out;
  const {high=0,before=0}=cursor?.validity===validity?cursor:{};
  if([high,before].some(n=>!Number.isSafeInteger(n)||n<0||n>maxUid)||before>high)fail();
  const cutoff=new Date(Date.now()-365*86400000);
  const month='Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')[cutoff.getUTCMonth()];
  const range=high?' UID '+(before>1?'1:'+(before-1)+',':'')+Math.min(high+1,maxUid)+':*':'';
  const found=await search(command,'SINCE '+cutoff.getUTCDate()+'-'+month+'-'+cutoff.getUTCFullYear()+range);
  // IMAP n:* also matches the last UID if n exceeds it. Filter that duplicate.
  const ids=Array.from(new Set(found)).sort((a,b)=>a-b);
  const fresh=high?ids.filter(n=>n>high):[];
  const older=high?ids.filter(n=>n<before):ids;
  const recent=fresh.slice(0,pageSize);
  const history=older.slice(Math.max(0,older.length-pageSize+recent.length));
  const requested=[...recent,...history];
  out.high=Math.max(high,...requested);
  if(older.length>history.length)out.before=history[0]||before;
  out.more=out.before>0||fresh.length>recent.length;
  if(!requested.length)return out;
  const pending=new Set(requested);
  const items=await command('UID FETCH '+requested.join(',')+
    ' (UID FLAGS INTERNALDATE BODY.PEEK[HEADER.FIELDS (DATE FROM TO SUBJECT MESSAGE-ID)]<0.16384>)');
  for(const {s,value} of items){
    if(value===undefined)continue;
    const uid=Number(s.match(/\bUID (\d+)\b/i)?.[1]);
    if(!/^\* \d+ FETCH \(/i.test(s)||!/\bBODY\[HEADER\.FIELDS /i.test(s)||!pending.delete(uid))fail();
    out.messages.push(message(uid,s,value));
  }
  // A message may be expunged between SEARCH and FETCH. Never skip an extant UID.
  if(pending.size&&(await search(command,'UID '+[...pending].join(','))).length)fail();
  out.messages.sort((a,b)=>b.uid-a.uid);
  return out;
}

async function session({provider,account,secret,folder='inbox'},read,budget){
  if(!Object.hasOwn(providers,provider)||!['inbox','sent'].includes(folder))fail('FOLDER');
  const [hostname,fallback]=providers[provider];
  const login='LOGIN '+quoted(account)+' '+quoted(secret);
  let socket,timer;
  try{
    socket=connect({hostname,port:993},{secureTransport:'on'});
    socket.closed.catch(()=>{});
    const run=async()=>{
      await socket.opened;
      const {line,command}=protocol(socket,budget);
      if(!/^\* OK\b/i.test(await line()))fail('CONNECT');
      await command(login,'AUTH');
      return read(command,folder,fallback);
    };
    return await Promise.race([run(),new Promise((_,reject)=>{
      timer=setTimeout(()=>reject(new MailError('TIMEOUT')),18000);
    })]);
  }catch(e){
    if(e instanceof MailError)throw e;
    fail('CONNECT');
  }finally{
    clearTimeout(timer);
    try{socket?.close().catch(()=>{});}catch{}
  }
}

export async function readMailbox(options){
  return session(options,(command,folder,fallback)=>
    retrieve(command,folder,fallback,options.cursor,options.verifyOnly));
}

const sourceLimit=1024*1024;
const threadFields=['MESSAGE-ID','CC','IN-REPLY-TO','REFERENCES'];
const threadHeaders='HEADER.FIELDS ('+threadFields.join(' ')+')';

function matchesThreadHeaders(s,expected=threadFields){
  const fields=s.match(/\bBODY\[HEADER\.FIELDS\s+\(([^)]+)\)\](?:<0>)?\s/i)?.[1];
  if(!fields)return false;
  const keys=fields.trim().toUpperCase().split(/\s+/).map(key=>key.replace(/^"([^"]+)"$/,'$1'));
  return keys.length===expected.length&&expected.every(key=>keys.includes(key));
}

function partReader(command,uid,fields){
  const header='HEADER.FIELDS ('+fields.join(' ')+')';
  return async function section(name=header,limit=16384){
    const records=await command('UID FETCH '+uid+' (UID BODY.PEEK['+name+']<0.'+(limit+1)+'>)','PROTOCOL',limit+1);
    const literals=records.filter(r=>r.value!==undefined);
    if(literals.length!==1)fail();
    const [{s,value}]=literals;
    const ids=[...s.matchAll(/\bUID (\d+)\b/gi)];
    const parts=[...s.matchAll(/\bBODY\[([^\]]+)\](?:<0>)?\s/gi)];
    if(!/^\* \d+ FETCH \(/i.test(s)||ids.length!==1||+ids[0][1]!==uid||parts.length!==1||s.match(/\bBODY\[/gi)?.length!==1||
       !(name===header?matchesThreadHeaders(s,fields):parts[0][1].toUpperCase()===name))fail();
    if(value.length>limit)fail('LIMIT');
    return value;
  };
}

// Last resort for servers rejecting a ranged fetch of the entire message.
// Validate the indexed envelope before requesting even the first MIME part.
async function bodySource(command,{uid,mid}){
  const section=partReader(command,uid,[...threadFields,'CONTENT-TYPE','CONTENT-DISPOSITION','CONTENT-TRANSFER-ENCODING']);
  const out={uid,text:'',attachments:[]};
  try{
    let raw=await section(),path='';
    const contacts=parseMime(raw,mid,decodeWords,false,true);
    if(contacts.warning)return {...out,warning:contacts.warning};
    Object.assign(out,contacts);
    for(let depth=0;depth<=4;depth++){
      const lines=utf8.decode(raw).replace(/\r?\n[ \t]+/g,' ').split(/\r?\n/);
      if(lines.indexOf('')!==lines.length-2||lines.at(-1)!=='')fail();
      const types=lines.filter(line=>/^content-type\s*:/i.test(line));
      if(types.length!==1||lines.some(line=>/^content-disposition\s*:(?!\s*inline\s*$)/i.test(line)))break;
      const kind=types[0].split(':',2)[1].split(';',1)[0].trim().toLowerCase();
      if(/;\s*(?:file)?name\b/i.test(types[0]))break;
      if(depth<4&&/^multipart\/(?:mixed|related|alternative)$/.test(kind)){
        path=path?path+'.1':'1';
        raw=await section(path+'.MIME');
        continue;
      }
      if(!/^text\/(?:plain|html)$/.test(kind))break;
      const data=await section(path||'TEXT',256*1024);
      const part=new Uint8Array(raw.length+data.length);
      part.set(raw);part.set(data,raw.length);
      const {text,warning}=parseMime(part,path?'':mid,decodeWords);
      if(text)return {...out,text,warning:'仅补读正文，附件待人工核对。'+warning};
      break;
    }
    return {...out,warning:'未找到可安全补读的首段正文，请核对原件。'};
  }catch(error){
    if(error instanceof MailError&&!['PROTOCOL','LIMIT'].includes(error.code))throw error;
    return {...out,warning:error.code==='LIMIT'?'正文或邮件头超过补读上限，请核对原件。':'邮件分段校验失败，请核对原件。'};
  }
}

// Accept only a bounded, single-line IMAP structure. Generate part numbers from
// the nesting order; never interpolate filenames or server strings into commands.
function structure(records,uid){
  if(records.length!==1||records[0].value!==undefined||records[0].s.length>32768)fail();
  const m=records[0].s.match(/^\* \d+ FETCH \((?:UID (\d+) )?BODYSTRUCTURE (\(.*\))(?: UID (\d+))?\)$/i);
  if(!m||!!m[1]===!!m[3]||+(m[1]||m[3])!==uid)fail();
  const stack=[[]],tokens=/\s*(\(|\)|"(?:[^"\\]|\\.)*"|NIL|\d{1,10})/iy;
  for(let k=0;tokens.lastIndex<m[2].length;k++){
    const t=tokens.exec(m[2])?.[1];
    if(!t||k>2048||stack.length>16)fail();
    if(t==='('){const a=[];stack.at(-1).push(a);stack.push(a);}
    else if(t===')'){if(stack.length===1)fail();stack.pop();}
    else stack.at(-1).push(t[0]==='"'?t.slice(1,-1).toLowerCase():/^\d/.test(t)?Number(t):null);
  }
  if(stack.length!==1||stack[0].length!==1||!Array.isArray(stack[0][0]))fail();
  return stack[0][0];
}

async function ocrParts(command,{uid,mid}){
  const section=partReader(command,uid,['MESSAGE-ID']);
  const id=await section();
  if(!/^message-id:[^\r\n]+\r\n\r\n$/i.test(utf8.decode(id))||parseMime(id,mid,decodeWords,false,true).warning)fail();
  const root=structure(await command('UID FETCH '+uid+' (UID BODYSTRUCTURE)'),uid);
  const skipped={decorative:0,unsupported:0,invalid:0},attachments=[];
  let examined=0,remaining=12*sourceLimit;
  async function walk(node,path,depth){
    if(depth>5||!node.length)fail();
    if(Array.isArray(node[0])){
      const n=node.findIndex(v=>!Array.isArray(v));
      if(n<1||!['mixed','related','alternative','signed'].includes(node[n])){skipped.unsupported++;return;}
      for(let i=0;i<n;i++)await walk(node[i],path?path+'.'+(i+1):String(i+1),depth+1);
      return;
    }
    const [type,subtype,,,,encoding,size]=node;
    if(type==='text')return;
    if(typeof type!=='string'||typeof subtype!=='string'||!Number.isSafeInteger(size)||size<0)fail();
    const kind=type+'/'+subtype;
    if(!/^(?:application\/(?:pdf|octet-stream)|image\/(?:jpe?g|png|webp))$/.test(kind)||
       !['base64','binary','7bit','8bit','quoted-printable'].includes(encoding)||examined>=8){skipped.unsupported++;return;}
    const max=encoding==='base64'?Math.floor(4*sourceLimit/3)*4:4*sourceLimit;
    if(!size||size>max||size>remaining){skipped.invalid++;return;}
    examined++;
    const raw=await section((path||'1')+'.MIME');
    const lines=utf8.decode(raw).replace(/\r?\n[ \t]+/g,' ').split(/\r?\n/);
    const types=lines.filter(l=>/^content-type:/i.test(l)),transfers=lines.filter(l=>/^content-transfer-encoding:/i.test(l));
    if(lines.indexOf('')!==lines.length-2||lines.at(-1)!==''||types.length!==1||transfers.length>1||
       lines.some(l=>/^message-id:/i.test(l))||lines.filter(l=>/^content-disposition:/i.test(l)).length>1||
       types[0].split(':',2)[1].split(';',1)[0].trim().toLowerCase()!==kind||
       (transfers[0]?.split(':',2)[1].trim().toLowerCase()||'7bit')!==encoding)fail();
    if(kind==='application/octet-stream'&&!lines.some(l=>/\.(?:pdf|png|jpe?g|webp)(?=["';\s]|$)/i.test(l))){
      skipped.unsupported++;return;
    }
    const data=await section(path||'1',size);
    if(data.length!==size)fail();
    remaining-=size;
    const part=new Uint8Array(id.length-2+raw.length+size);
    part.set(id.subarray(0,-2));part.set(raw,id.length-2);part.set(data,id.length-2+raw.length);
    const parsed=parseMime(part,mid,decodeWords,false,false,true,false,12,true);
    if(!parsed.skipped)fail();
    for(const key of Object.keys(skipped))skipped[key]+=parsed.skipped[key];
    attachments.push(...parsed.attachments);
  }
  await walk(root,'',0);
  return {uid,attachments,skipped,warning:'整封邮件未能读取，已分段提取可核实的图片和 PDF，其他内容请核对原件。'};
}

export async function readSources(options){
  const {items,validity}=options;
  const ocr=options.ocr===true,headersOnly=options.headersOnly===true,filesOnly=ocr||options.filesOnly===true;
  if(ocr&&(headersOnly||options.detail||options.local))fail();
  const bodyOnly=options.bodyOnly===true;
  if(bodyOnly&&(headersOnly||filesOnly))fail();
  const local=filesOnly&&options.detail===true&&options.local===true;
  const mib=filesOnly?12:options.analyzeAttachments===true?6:1;
  // One extra octet distinguishes an exact limit from an incomplete message.
  const limit=headersOnly?16384:mib*sourceLimit+Number(mib>1);
  const unavailable=(uid,warning)=>headersOnly?{uid,warning}:ocr?{uid,attachments:[],warning}:{uid,text:'',attachments:[],warning};
  if(!Array.isArray(items)||!items.length||items.length>(filesOnly||bodyOnly?1:3))fail('LIMIT');
  const requested=new Map();
  for(const item of items){
    if(!Number.isInteger(item?.uid)||item.uid<1||item.uid>maxUid||requested.has(item.uid)||
       (item.mid!=null&&typeof item.mid!=='string'))fail();
    requested.set(item.uid,item);
  }
  if(bodyOnly&&!items[0].mid?.trim())return [unavailable(items[0].uid,'缺少邮件标识，未补读。')];
  if(ocr&&(!items[0].mid?.trim()||items[0].mid.length>500||/[\x00-\x1f]/.test(items[0].mid)))
    return [unavailable(items[0].uid,'邮件标识缺失或无效，未提取附件。')];
  const result=await session(options,async(command,folder,fallback)=>{
    if(await examine(command,folder,fallback)!==String(validity))
      return items.map(({uid})=>unavailable(uid,'文件夹标识已变化，请刷新邮件索引。'));
    if(bodyOnly)return [await bodySource(command,items[0])];
    let records;
    try{
      records=await command('UID FETCH '+[...requested.keys()].join(',')+
        ' (UID BODY.PEEK['+(headersOnly?threadHeaders:'')+']<0.'+limit+'>)','PROTOCOL',limit);
    }catch(error){
      if(ocr&&['LIMIT','PROTOCOL'].includes(error.code))return null;
      throw error;
    }
    const output=new Map();
    for(const {s,value} of records){
      if(value===undefined)continue;
      const uid=Number(s.match(/\bUID (\d+)\b/i)?.[1]);
      const sectionOK=headersOnly?matchesThreadHeaders(s):/\bBODY\[\](?:<0>)?\s/i.test(s);
      if(!/^\* \d+ FETCH \(/i.test(s)||!sectionOK||
         !requested.has(uid)||output.has(uid))fail();
      if(ocr&&(s.match(/\bUID \d+/gi)?.length!==1||s.match(/\bBODY\[/gi)?.length!==1))fail();
      if(!value.length){
        output.set(uid,unavailable(uid,'原邮件为空，未识别。'));
        continue;
      }
      try{
        // Servers can normalize line endings. Trust the IMAP literal frame, not RFC822.SIZE.
        const mid=requested.get(uid).mid;
        if(ocr&&value.length===limit&&records.length===1&&!parseMime(value,mid,decodeWords,false,true).warning)return null;
        if(local&&value.length>192*1024){
          // Check the envelope here before allowing the signed-in browser to decode a large message.
          const header=parseMime(value,mid,decodeWords,false,true);
          output.set(uid,header.warning?unavailable(uid,header.warning):{uid,raw:value,truncated:value.length===limit});
          continue;
        }
        const parsed=parseMime(value,mid,decodeWords,value.length===limit,headersOnly,filesOnly,options.detail===true,mib,ocr);
        output.set(uid,{uid,...parsed});
      }catch{
        output.set(uid,unavailable(uid,'邮件格式异常，未识别。'));
      }
    }
    return items.map(({uid})=>output.get(uid)||unavailable(uid,'未找到索引对应的原邮件。'));
  },bodyOnly?sourceLimit:limit*items.length+256*1024);
  if(result!==null)return result;
  // Never reuse a connection with a partially consumed or rejected literal.
  const [item]=items;
  try{
    return await session(options,async(command,folder,fallback)=>{
      if(await examine(command,folder,fallback)!==String(validity))fail();
      return [await ocrParts(command,item)];
    },12*sourceLimit+256*1024);
  }catch(error){
    if(!['LIMIT','PROTOCOL'].includes(error.code))throw error;
    return [unavailable(item.uid,'邮件超限或分段未通过校验，请在原邮箱核对。')];
  }
}
