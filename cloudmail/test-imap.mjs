// Only simulated peers. Loading the source this way keeps all sockets offline in Node.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {decodeWords} from './words.mjs';
import {parseMime} from './mime.mjs';
import {test} from 'node:test';

const source=readFileSync(new URL('./imap.mjs',import.meta.url),'utf8')
  .replace("import {connect} from 'cloudflare:sockets';",'')
  .replace("import {parseMime} from './mime.mjs';",'')
  .replace("import {decodeWords} from './words.mjs';",'')
  .replace('export async function readSources','async function readSources')
  .replace('export async function readMailbox','async function readMailbox');
const options={provider:'tencent',account:'test@example.invalid',secret:'test"\\pass'};
const head='Subject: =?UTF-8?B?5Lit5paH?=\r\n =?utf-8?Q?_test_=26_more?=\r\n'+
  'From: 张三 <sender@example.invalid>\r\nTo: user@example.invalid\r\nMessage-ID: <x42>\r\n\r\n';
const body='BODY[HEADER.FIELDS (DATE FROM TO SUBJECT MESSAGE-ID)]<0>';
const literal=text=>'{'+Buffer.byteLength(text)+'}\r\n'+text;
const fetchLine=(n,text=head)=>'* '+n+' FETCH (FLAGS ('+(n%2?'\\Seen':'')+
  ') INTERNALDATE " 9-Jan-2026 01:15:11 +0800" '+body+' '+literal(text)+' UID '+n+')\r\n';

function fixture(config={}){
  const state={commands:[],closed:false};
  function connect(addr,opts){
    state.address=addr;
    state.transport=opts;
    let client;
    function send(data){
      const bytes=new TextEncoder().encode(data);
      const size=config.chunk||bytes.length;
      for(let i=0;i<bytes.length;i+=size)client.enqueue(bytes.subarray(i,i+size));
    }
    const readable=new ReadableStream({start(c){client=c;send('* OK ready\r\n');}});
    const writable=new WritableStream({write(bytes){
      const wire=new TextDecoder().decode(bytes);
      const match=wire.match(/^(T\d+) ([^\r\n]+)\r\n$/);
      assert.ok(match);
      const [,tag,command]=match;
      state.commands.push(command);
      if(config.stall)return;
      let data='',status='OK';
      if(command.startsWith('LOGIN ')){
        if(config.auth===false)status='NO secret error '+options.secret;
        if(config.fail)throw Error(options.secret);
      }else if(command==='LIST "" "*"'){
        data=config.list??'* LIST (\\HasNoChildren \\Sent) "/" "Sent folder"\r\n';
        if(config.noList)status='BAD';
      }else if(command.startsWith('EXAMINE ')){
        if(config.noFolder)status='NO';
        if(!config.noEpoch)data='* 11 EXISTS\r\n* OK [UIDVALIDITY '+(typeof config.epoch==='function'?config.epoch():config.epoch||'47')+'] ok\r\n';
      }else if(command.startsWith('UID SEARCH ')){
        const ids=command.includes('SINCE')?config.ids:config.check;
        data='* SEARCH '+(ids||[]).join(' ')+'\r\n';
      }else if(command.startsWith('UID FETCH ')){
        const ids=command.split(' ')[2].split(',').map(Number);
        state.fetched=ids;
        data=config.section?config.section(command):config.fetch??ids.map(id=>fetchLine(id)).join('');
      }else throw Error('invalid command');
      send(data+tag+' '+status+' complete\r\n');
    }});
    return {opened:Promise.resolve(),closed:Promise.resolve(),readable,writable,
      close:async()=>{state.closed=true;client.close();}};
  }
  const read=Function('connect','decodeWords',source.replace(',18000)',',30)')+'\nreturn readMailbox;')(connect,decodeWords);
  const rescue=Function('connect','decodeWords','parseMime',source+'\nreturn readSources;')(connect,decodeWords,parseMime);
  return {state,read:opts=>read({...options,...opts}),rescue:opts=>rescue({...options,bodyOnly:true,validity:'47',items:[{uid:42,mid:'<x42>'}],...opts})};
}

test('verify performs an authenticated, TLS, read-only EXAMINE only',async()=>{
  const {state,read}=fixture();
  const result=await read({verifyOnly:true,folder:'sent'});
  assert.deepEqual(state.address,{hostname:'imap.exmail.qq.com',port:993});
  assert.equal(state.transport.secureTransport,'on');
  assert.deepEqual(state.commands,['LOGIN "test@example.invalid" "test\\"\\\\pass"','EXAMINE "INBOX"']);
  assert.equal(state.closed,true);
  assert.deepEqual(result,{validity:'47',high:0,before:0,messages:[],more:false});
});

test('fragmented literals, UTF-8, encoded words, UID after literal, flags and UTC date',async()=>{
  const {state,read}=fixture({ids:[11,12],chunk:1});
  const result=await read();
  assert.deepEqual(result.messages[0],{uid:12,subject:'中文 test & more',from:'张三 <sender@example.invalid>',
    to:'user@example.invalid',mid:'<x42>',date:'2026-01-08T17:15:11.000Z',unread:true});
  assert.equal(result.messages[1].unread,false);
  assert.match(state.commands[2],/^UID SEARCH SINCE \d+-\w+-\d{4}$/);
  assert.equal(state.commands[3],'UID FETCH 11,12 (UID FLAGS INTERNALDATE BODY.PEEK[HEADER.FIELDS (DATE FROM TO SUBJECT MESSAGE-ID)]<0.16384>)');
  assert.equal(state.commands.length,4);
  assert.equal(state.closed,true);
});

test('newest first, partial historical cursor and high-water mark never skip new UIDs',async()=>{
  const ids=Array.from({length:40},(_,i)=>i+1);
  let {read}=fixture({ids});
  const first=await read();
  assert.deepEqual([first.high,first.before,first.more],[40,25,true]);
  assert.deepEqual(first.messages.map(x=>x.uid),ids.slice(-16).reverse());
  const next=fixture({ids:[1,...ids.slice(1,24),40,41,42]});
  const second=await next.read({cursor:first});
  assert.match(next.state.commands[2],/ UID 1:24,41:\*$/);
  assert.deepEqual([second.high,second.before,second.more],[42,11,true]);
  assert.deepEqual(second.messages.map(m=>m.uid),[42,41,...ids.slice(10,24).reverse()]);
  const fresh=fixture({ids:[1,...Array.from({length:21},(_,i)=>43+i)]});
  const third=await fresh.read({cursor:second});
  assert.deepEqual([third.high,third.before,third.more],[58,11,true]);
  const fourth=await fixture({ids:[1,2,59,60,61,62,63]}).read({cursor:third});
  assert.deepEqual([fourth.high,fourth.before,fourth.more],[63,0,false]);
  const same=fixture({ids:[63]});
  const empty=await same.read({cursor:fourth});
  assert.deepEqual([empty.high,empty.before,empty.more,empty.messages.length],[63,0,false,0]);
  assert.equal(same.state.fetched,undefined);
  const reset=await fixture({epoch:'48',ids:[1]}).read({cursor:empty});
  assert.deepEqual([reset.validity,reset.high,reset.before,reset.more],['48',1,0,false]);
});

test('sent folder special-use, literal and safe provider fallbacks',async()=>{
  for(const [cfg,provider,hostname,folder] of [
    [{},'gmail','imap.gmail.com','Sent folder'],
    [{list:'* LIST (\\Sent) "/" '+literal('New Sent')+'\r\n'},'tencent','imap.exmail.qq.com','New Sent'],
    [{list:'* LIST (\\Inbox) "/" "INBOX"\r\n'},'aliyun','imap.qiye.aliyun.com','&XfJT0ZAB-'],
    [{list:''},'gmail','imap.gmail.com','[Gmail]/Sent Mail'],
    [{noList:true,list:''},'tencent','imap.exmail.qq.com','Sent Messages']
  ]){
    const {read,state}=fixture(cfg);
    await read({folder:'sent',provider});
    assert.equal(state.address.hostname,hostname);
    assert.equal(state.commands[2],'EXAMINE "'+folder+'"');
  }
});

test('missing or corrupted results do not advance the cursor; expunged UIDs are harmless',async()=>{
  const vanished=await fixture({ids:[1,2],fetch:fetchLine(2),check:[]}).read();
  assert.equal(vanished.high,2);
  assert.deepEqual(vanished.messages.map(m=>m.uid),[2]);
  for(const [cfg,code] of [
    [{ids:[1,2],fetch:fetchLine(2),check:[1]},'PROTOCOL'],
    [{ids:[1],fetch:fetchLine(3)},'PROTOCOL'],
    [{ids:[1],fetch:fetchLine(1)+fetchLine(1)},'PROTOCOL'],
    [{ids:[1],fetch:'* 1 FETCH (UID 1 '+body+' {100000}\r\n'},'LIMIT'],
    [{noEpoch:true},'PROTOCOL'],[{noFolder:true},'FOLDER'],
    [{auth:false},'AUTH'],[{fail:true},'CONNECT'],[{stall:true},'TIMEOUT']
  ]){
    const {read,state}=fixture(cfg);
    await assert.rejects(read(),e=>e.code===code&&e.message===code);
    assert.equal(state.closed,true);
  }
});

test('no arbitrary hosts, injected commands or cursor fields',async()=>{
  for(const input of [{provider:'unknown'},{provider:'constructor'},{account:'demo\r\nNOOP'},
    {secret:'bad\nNOOP'},{folder:'spam'}]){
    const {read,state}=fixture();
    await assert.rejects(read(input),MailError=>['PROTOCOL','FOLDER'].includes(MailError.code));
    assert.equal(state.address,undefined);
  }
  await assert.rejects(fixture().read({cursor:{validity:'47',high:'0\r\nDELETE',before:0}}),{code:'PROTOCOL'});
});

const identity='Message-ID: <x42>\r\nCc: Finance <pay@buyer.invalid>\r\nReferences: <old>\r\n';
function sections(root,parts={},replace=(line)=>line){
  return command=>{
    const [,name]=command.match(/^UID FETCH 42 \(UID BODY\.PEEK\[([^\]]+)\]<0\.\d+>\)$/);
    const item=name.startsWith('HEADER.FIELDS')?root:parts[name];
    if(item===undefined)return '';
    return replace('* 3 FETCH (BODY['+name+']<0> '+literal(item)+' UID 42)\r\n',name);
  };
}
const mixed=identity+'Content-Type: multipart/mixed; boundary=outer\r\n\r\n';
const textMime='Content-Type: text/plain; charset=utf-8\r\n\r\n';
test('body-only fallback checks identity first, then reads just a nested text section using PEEK',async()=>{
  const m=fixture({section:sections(mixed,{
    '1.MIME':'Content-Type: multipart/alternative; boundary=x\r\n\r\n',
    '1.1.MIME':'Content-Type: text/plain; charset=GBK\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n',
    '1.1':'=D6=D0=CE=C4 M12',
    '2.MIME':'Content-Type: application/pdf\r\n\r\n','2':'private file'
  })});
  const [r]=await m.rescue();
  assert.equal(r.text,'中文 M12');assert.deepEqual(r.attachments,[]);
  assert.deepEqual(r.cc,['pay@buyer.invalid']);assert.deepEqual(r.refs,['<old>']);
  assert.match(r.warning,/仅补读正文.*附件/);
  assert.equal(m.state.commands[1],'EXAMINE "INBOX"');
  assert.match(m.state.commands[2],/BODY\.PEEK\[HEADER\.FIELDS \(MESSAGE-ID /);
  assert.deepEqual(m.state.commands.slice(3).map(s=>s.match(/PEEK\[([^\]]+)\]/)[1]),['1.MIME','1.1.MIME','1.1']);
  assert.ok(m.state.closed);
  const plain=fixture({section:sections(identity+textMime,{TEXT:'Reply to quote'})});
  assert.equal((await plain.rescue())[0].text,'Reply to quote');
});
test('body-only fallback refuses ambiguous identity, attachments, forwards, nonzero offsets and truncated parts',async()=>{
  const second=(header,edit)=>fixture({section:sections(mixed,{'1.MIME':header,1:'Hidden'},edit)});
  for(const m of [
    fixture({epoch:'48',section:sections(mixed)}),
    fixture({section:sections(mixed.replace('<x42>','<wrong>'))}),
    fixture({section:sections(identity+mixed)}),
    second('Content-Type: application/pdf\r\n\r\n'),
    second('Content-Type: message/rfc822\r\n\r\n'),
    second('Content-Disposition: attachment\r\n'+textMime),
    second("Content-Type: text/plain; name*=utf-8''sample.txt\r\n\r\n"),
    second(textMime+textMime),
    second(textMime,line=>line.replace('UID 42','UID 43')),
    second(textMime,line=>line.replace('1.MIME','2.MIME')),
    second(textMime,line=>line.replace('<0>','<7>')),
    second(textMime,line=>line+line),
  ]){
    const [r]=await m.rescue();
    assert.equal(r.text,'');assert.deepEqual(r.attachments,[]);assert.ok(r.warning);
    assert.ok(!m.state.commands.some(s=>/PEEK\[(?:\d+|TEXT|\d+\.\d+)\]/.test(s)));
  }
  for(const value of ['x'.repeat(256*1024+1),'x'.repeat(256*1024+2)]){
    const [r]=await fixture({section:sections(identity+textMime,{TEXT:value})}).rescue();
    assert.equal(r.text,'');assert.match(r.warning,/超/);
  }
  const m=fixture();
  await assert.rejects(m.rescue({items:[{uid:42,mid:'<x42>'},{uid:43,mid:'<x43>'}]}));
  assert.ok((await m.rescue({items:[{uid:42,mid:''}]}))[0].warning);
  assert.deepEqual(m.state.commands,[]);
});

const scan=Buffer.from('%PDF-1.5\n1 0 obj\n<<>>\nendobj\n%%EOF').toString('base64');
const image=Buffer.from('ffd8ffe000044a46ffc0000b080258032001011100ffda0008010100003f0001ffd9','hex').toString('base64');
const structure='(("TEXT" "PLAIN" NIL NIL NIL "7BIT" 70 1)'+
  '(("IMAGE" "JPEG" NIL NIL NIL "BASE64" '+image.length+') "RELATED")'+
  '("APPLICATION" "PDF" NIL NIL NIL "BASE64" '+scan.length+')'+
  '("APPLICATION" "PDF" NIL NIL NIL "BASE64" 19999999)'+
  '("APPLICATION" "ZIP" NIL NIL NIL "BASE64" 91) "MIXED")';
function oversized(edit=(s)=>s,epoch='47'){
  const headers={'2.1.MIME':'Content-Type: image/jpeg; name=photo.jpg\r\nContent-Transfer-Encoding: base64\r\n\r\n',
    '2.1':image,'3.MIME':'Content-Type: application/pdf; name=scan.pdf\r\nContent-Transfer-Encoding: base64\r\n\r\n','3':scan};
  const reply=sections('Message-ID: <x42>\r\n\r\n',headers,edit);
  return fixture({epoch,section:command=>{
    if(command.includes('PEEK[]'))return edit('* 3 FETCH (UID 42 BODY[]<0> {12582914}\r\n','whole');
    if(command.endsWith('(UID BODYSTRUCTURE)'))return edit('* 3 FETCH (UID 42 BODYSTRUCTURE '+structure+')\r\n','meta');
    return reply(command);
  }});
}
test('OCR-only oversized mail rereads bounded, complete image and PDF parts without fetching text or over-limit sections',async()=>{
  for(const edit of [s=>s,(s,name)=>name==='whole'?'* 3 FETCH (UID 42 BODY[]<0> '+literal('x')+'bad\r\n':s]){
    const m=oversized(edit);
    const [out]=await m.rescue({ocr:true,bodyOnly:false});
    assert.deepEqual(out.attachments.map(a=>a.name),['photo.jpg','scan.pdf']);
    assert.equal(Buffer.from(out.attachments[1].bytes).toString('base64'),scan);
    assert.ok(out.warning);assert.ok(out.skipped.unsupported+out.skipped.invalid>0);
    assert.equal(m.state.commands.filter(c=>c.startsWith('EXAMINE ')).length,2);
    assert.equal(m.state.commands.filter(c=>c.includes('PEEK[]')).length,1);
    assert.ok(!m.state.commands.some(c=>/PEEK\[(1|4|5|TEXT)\]/.test(c)));
    assert.ok(m.state.commands.filter(c=>c.startsWith('UID FETCH')).every(c=>/BODY\.PEEK|BODYSTRUCTURE/.test(c)));
  }
  const m=oversized();
  await assert.rejects(m.rescue({filesOnly:true,bodyOnly:false}),{code:'LIMIT'});
  assert.equal(m.state.commands.filter(c=>c.startsWith('EXAMINE ')).length,1);
});
test('OCR parts cannot cross a changed mailbox, message, part number or declared length',async()=>{
  let epoch=46;
  for(const m of [
    oversized(undefined,()=>++epoch),
    oversized((s,k)=>k.startsWith('HEADER')?s.replace('x42','x43'):s),
    oversized((s,k)=>k==='meta'?s.replace('UID 42','UID 99'):s),
    oversized((s,k)=>k==='meta'?s.replace('"RELATED"','('):s),
    oversized((s,k)=>k==='2.1.MIME'?s.replace('UID 42','UID 99'):s),
    oversized((s,k)=>k==='2.1'?s.replace('[2.1]','[4.1]'):s),
    oversized((s,k)=>k==='2.1'?s.replace('<0>','<1>'):s),
    oversized((s,k)=>k==='2.1'?s.replace(literal(image),literal(image.slice(0,-4))):s),
    oversized((s,k)=>k==='3'?s.replace('UID 42','UID 99'):s)
  ]){
    const [out]=await m.rescue({ocr:true,bodyOnly:false});
    assert.ok(out.warning);assert.deepEqual(out.attachments,[]);
  }
});
