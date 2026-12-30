// Isolated synthetic transport. Never connect to a provider or use a mailbox.
import assert from 'node:assert/strict';
import {test} from 'node:test';
import {readFileSync} from 'node:fs';
import {parseMime} from './mime.mjs';
import {decodeWords} from './words.mjs';

const source=readFileSync(new URL('./imap.mjs',import.meta.url),'utf8')
  .replace("import {connect} from 'cloudflare:sockets';",'')
  .replace("import {parseMime} from './mime.mjs';",'')
  .replace("import {decodeWords} from './words.mjs';",'')
  .replaceAll('export async function','async function');
const options={account:'test@example.invalid',provider:'tencent',secret:'dummy-test',
  validity:'17',folder:'inbox',items:[{uid:42,mid:'<m42>'}]};
const msg=(body,id=42)=>Buffer.from('Message-ID: <m'+id+'>\r\n'+body);
const text=msg('Content-Type: text/plain;charset=UTF-8\r\n\r\nHello\r\n李先生');
const bid='--mix';
const mix=parts=>msg('Content-Type: multipart/mixed; boundary="mix"\r\n\r\nPreamble\r\n'+
  parts.map(part=>bid+'\r\n'+part+'\r\n').join('')+bid+'--\r\nEpilogue');

const threadHeaders='HEADER.FIELDS (MESSAGE-ID CC IN-REPLY-TO REFERENCES)';
function peer(results,epoch=17){
  const wire=[],response=results.map(({uid=42,raw=text,size,after=false,octets=raw.length,section=''})=>
    Buffer.concat([Buffer.from('* 1 FETCH ('+(after?'':'UID '+uid+' ')+
      (size==null?'':'RFC822.SIZE '+size+' ')+'BODY['+section+']<0> {'+octets+'}\r\n'),raw,
      Buffer.from((after?' UID '+uid:'')+')\r\n')]));
  let closed=false;
  function connect(address,options){
    assert.equal(address.port,993);
    assert.equal(options.secureTransport,'on');
    let stream;
    const readable=new ReadableStream({start(c){stream=c;c.enqueue(Buffer.from('* OK hello\r\n'));}});
    const writable=new WritableStream({write(bytes){
      const [tag,command]=Buffer.from(bytes).toString().trim().split(/ (.*)/);
      wire.push(command);
      if(command.startsWith('EXAMINE '))stream.enqueue(Buffer.from('* OK [UIDVALIDITY '+epoch+'] done\r\n'));
      if(command.startsWith('UID FETCH '))for(const r of response){
        const stride=r.length>1024?4096:5;
        for(let i=0;i<r.length;i+=stride)stream.enqueue(r.subarray(i,i+stride));
      }
      stream.enqueue(Buffer.from(tag+' OK completed\r\n'));
    }});
    return {opened:Promise.resolve(),closed:Promise.resolve(),readable,writable,
      close:async()=>{closed=true;stream.close();}};
  }
  const read=Function('connect','parseMime','decodeWords',source+'\nreturn readSources;')(connect,parseMime,decodeWords);
  return {read:input=>read({...options,...input}),wire,closed:()=>closed};
}

test('single IMAP session, PEEK only, UID order, traditional bytes and UTF-8',async()=>{
  const gb=msg('Content-Type: text/plain; charset=GBK\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n=D6=D0=CE=C4=\r\n=20M8',52);
  const m=peer([{uid:52,raw:gb,after:true},{uid:42}]);
  const result=await m.read({folder:'sent',items:[...options.items,{uid:52,mid:'<m52>'}]});
  assert.deepEqual(result.map(r=>[r.uid,r.text]),[[42,'Hello\n李先生'],[52,'中文 M8']]);
  assert.equal(m.wire.length,4);
  assert.equal(m.wire[2],'EXAMINE "Sent Messages"');
  assert.equal(m.wire[3],'UID FETCH 42,52 (UID BODY.PEEK[]<0.1048576>)');
  assert.ok(m.closed());
});

test('OCR requests are single-message, read-only and never return body or mismatched bytes',async()=>{
  const pdf='%PDF-1.5\n1 0 obj\n<<>>\nendobj\n%%EOF';
  const raw=mix(['Content-Type: text/plain\r\n\r\nprivate body',
    'Content-Type: application/pdf; name=order.pdf\r\n\r\n'+pdf]);
  const m=peer([{raw,after:true}]);
  const [parsed]=await m.read({ocr:true});
  assert.deepEqual(m.wire.slice(1),['EXAMINE "INBOX"','UID FETCH 42 (UID BODY.PEEK[]<0.12582913>)']);
  assert.equal(parsed.text,undefined);
  assert.equal(parsed.attachments[0].type,'application/pdf');
  assert.equal(Buffer.from(parsed.attachments[0].bytes).toString(),pdf);
  assert.equal(parsed.warning,'');
  for(const mid of [null,'',' ','<other>']){
    const [out]=await peer([{raw}]).read({ocr:true,items:[{uid:42,mid}]});
    assert.ok(out.warning);assert.deepEqual(out.attachments,[]);
  }
  const stale=peer([{raw}],18);
  assert.equal((await stale.read({ocr:true}))[0].attachments.length,0);
  assert.equal(stale.wire.length,2);
  for(const flags of [{items:[...options.items,{uid:18,mid:'<m18>'}]},{bodyOnly:true},{headersOnly:true},{detail:true},{local:true}]){
    const m=peer([]);
    await assert.rejects(m.read({...flags,ocr:true}));
    assert.deepEqual(m.wire,[]);
  }
  await assert.rejects(peer([{uid:7,raw}]).read({ocr:true}),{code:'PROTOCOL'});
  await assert.rejects(peer([{raw,section:'1'}]).read({ocr:true}),{code:'PROTOCOL'});
  await assert.rejects(peer([{raw},{raw}]).read({ocr:true}),{code:'PROTOCOL'});
});

test('Tencent FETCH: literal octets are authoritative even when RFC822.SIZE differs or is absent',async()=>{
  for(const size of [undefined,text.length-4,text.length+1]){
    const [out]=await peer([{size}]).read();
    assert.equal(out.text,'Hello\n李先生');assert.equal(out.warning,'');
  }
  await assert.rejects(peer([{octets:text.length+1}]).read(),{code:'PROTOCOL'});
  await assert.rejects(peer([{octets:1048577}]).read(),{code:'LIMIT'});
});

test('only root CC mailboxes and thread ids, never display names, hidden recipients, nested headers or body',async()=>{
  const raw=msg('Cc: "fake@example.org, <bad@example.org>" <Tech@Buyer.Example>,\r\n'+
    ' Finance+Order@buyer.example (HQ, <skip@example.org> (team)), TECH@buyer.example,\r\n'+
    ' =?utf-8?Q?old@example.org?= <joe@buyer.example>, "faux@example.org", x..x@buyer.example, x@-bad.example\r\n'+
    'Bcc: secret@example.org\r\nIn-Reply-To: <Parent@Company.example>\r\n'+
    'References: <root@company.example> (ignore <bogus>)\r\n <Parent@Company.example>\r\n'+
    'Content-Type: multipart/mixed; boundary="mix"\r\n\r\n--mix\r\n'+
    'Cc: nested@example.org\r\nReferences: <child>\r\n\r\nCc: body@example.org\r\n--mix--\r\n');
  const [r]=await peer([{raw}]).read();
  assert.deepEqual(r.cc,['tech@buyer.example','finance+order@buyer.example','joe@buyer.example']);
  assert.deepEqual(r.refs,['<Parent@Company.example>','<root@company.example>']);
  assert.equal(r.parent,'<Parent@Company.example>');
  assert.equal(r.ambiguousRefs,undefined);
  assert.equal(r.text,'Cc: body@example.org');
  const [wrong]=await peer([{raw}]).read({items:[{uid:42,mid:'<other>'}]});
  assert.ok(wrong.warning);assert.equal(wrong.cc,undefined);assert.equal(wrong.refs,undefined);
});

test('only one unambiguous In-Reply-To is a direct parent',()=>{
  const headers=s=>parseMime(msg(s+'\r\n\r\n'),'<m42>',decodeWords,false,true);
  const parent='<p@company.example>',old='<old@company.example>';
  assert.equal(headers('In-Reply-To: (ignore '+old+') '+parent).parent,parent);
  assert.deepEqual(headers('References: '+old+' '+parent),{refs:[old,parent]});
  for(const field of [parent+' '+old,parent+'\r\nIn-Reply-To: '+old,
    parent+'\r\nReferences: '+old,parent+'\r\nReferences: '+parent+'\r\nReferences: '+old,
    parent+' <bad','<bad>','"<forged@company.example>"']){
    const row=headers('In-Reply-To: '+field);
    assert.equal(row.parent,undefined,field);
    assert.equal(row.ambiguousRefs,true,field);
  }
});

test('header backfill fetches only matching thread headers via PEEK and bounds result sizes',async()=>{
  const many=Array.from({length:45},(_,i)=>'user'+i+'@buyer.example');
  const raw=msg('Cc: '+many.join(', ')+'\r\nReferences: '+many.map(id=>'<'+id+'>').join(' ')+'\r\n\r\n');
  const row={raw,section:threadHeaders.toLowerCase(),after:true};
  const m=peer([row]);
  const [out]=await m.read({headersOnly:true});
  assert.equal(m.wire[2],'UID FETCH 42 (UID BODY.PEEK['+threadHeaders+']<0.16384>)');
  assert.deepEqual(out,{uid:42,cc:many.slice(0,20),refs:many.slice(-32).map(id=>'<'+id+'>'),ambiguousRefs:true});
  const reordered='HEADER.FIELDS ("cc" "references" "message-id" "in-reply-to")';
  assert.deepEqual(await peer([{raw,section:reordered}]).read({headersOnly:true}),[out]);
  await assert.rejects(peer([{raw,section:reordered.replace('"cc"','"bcc"')}]).read({headersOnly:true}),{code:'PROTOCOL'});
  for(const mid of ['<other>',null,'']){
    const [r]=await peer([row]).read({headersOnly:true,items:[{uid:42,mid}]});
    assert.ok(r.warning);assert.deepEqual(Object.keys(r),['uid','warning']);
  }
  const stale=peer([row],19);
  assert.ok((await stale.read({headersOnly:true}))[0].warning);assert.equal(stale.wire.length,2);
  await assert.rejects(peer([{raw}]).read({headersOnly:true}),{code:'PROTOCOL'});
  await assert.rejects(peer([{...row,octets:16385}]).read({headersOnly:true}),{code:'LIMIT'});
});

test('nested alternatives, signatures, named quote files, no forwarded messages, logos or remote content',async()=>{
  const bytes=Buffer.from([37,80,68,70,45,0,1,127,128,255,13,10]);
  const content='Please quote M12\r\nRegards,\r\nTest Buyer\r\nTel: +00 12345';
  const raw=mix([
    'Content-Type: multipart/alternative; boundary=alt\r\n\r\n--alt\r\n'+
    'Content-Type: text/html\r\n\r\n<p>other version</p>\r\n--alt\r\n'+
    'Content-Type: text/plain;charset="utf-8"\r\nContent-Transfer-Encoding: base64\r\n\r\n'+
    Buffer.from(content).toString('base64')+'\r\n--alt--',
    'Content-Type: message/rfc822\r\n\r\nFrom: forwarded@example.invalid\r\n\r\nIgnore.',
    'Content-Type: image/png; name="signature.png"\r\n\r\nimage',
    'Content-Type: application/pdf\r\nContent-Transfer-Encoding: base64\r\n'+
    'Content-Disposition: attachment;\r\n filename="=?UTF-8?B?'+Buffer.from('报价单.pdf').toString('base64')+'?="\r\n\r\n'+
    bytes.toString('base64'),
    "Content-Type: text/csv; name*=UTF-8''List%20Name.csv\r\n\r\nM12,50,USD",
    "Content-Type: application/octet-stream\r\nContent-Disposition: attachment; filename*0*=utf-8''sheet%20;\r\n filename*1*=2.xlsx\r\n\r\nabc",
    "Content-Type: application/vnd.ms-excel; name='wrong'\r\nContent-Disposition: attachment; filename=sheet.xls\r\n\r\nxls"
  ]);
  const [out]=await peer([{raw}]).read();
  assert.equal(out.text,content.replaceAll('\r',''));
  assert.equal(out.warning,'');
  assert.deepEqual(out.attachments.map(a=>a.name),['报价单.pdf','List Name.csv','sheet 2.xlsx','sheet.xls']);
  assert.deepEqual(Buffer.from(out.attachments[0].bytes),bytes);
});

test('HTML only removes scripts, links and quoted sections and keeps visible signature',async()=>{
  const raw=msg('Content-Type: text/html; charset=utf-8\r\n\r\n<head>x</head><style>css</style><!--hidden-->'+
    '<div>Price &amp; MOQ?<br>Company &lt;HQ&gt;</div><script>alert(1)</script>'+
    '<img src="https://example.invalid/track"><p>Buyer&#64;example.org</p><blockquote>quoted</blockquote>');
  const [out]=await peer([{raw}]).read();
  assert.match(out.text,/Price & MOQ\?/);
  assert.match(out.text,/Company <HQ>/);
  assert.match(out.text,/Buyer@example.org/);
  assert.doesNotMatch(out.text,/alert|css|example.invalid|quoted|hidden/);
});

test('identity mismatches, duplicate ids, deletion, partial bytes, arbitrary UIDs fail closed',async()=>{
  const reset=peer([{raw:text}],18);
  assert.equal((await reset.read())[0].text,'');
  assert.equal(reset.wire.length,2);
  for(const results of [[],[{raw:msg('Content-Type: text/plain\r\n\r\nWrong',18)}],
      [{raw:msg('Message-ID: <m42>\r\n\r\nWrong')}],[{raw:Buffer.alloc(0)}],[{raw:Buffer.from('To: person\r\n\r\nNo id')}]]){ 
    const [out]=await peer(results).read();
    assert.equal(out.text,'');assert.ok(out.warning);assert.equal(out.attachments.length,0);
  }
  await assert.rejects(peer([{uid:78}]).read(),{code:'PROTOCOL'});
  await assert.rejects(peer([{},{}]).read(),{code:'PROTOCOL'});
  for(const items of [[{uid:'42\r\nNOOP'}],[{uid:8},{uid:8}],[1,2,3,4].map(uid=>({uid}))]){
    const m=peer([]);
    await assert.rejects(m.read({items}));assert.deepEqual(m.wire,[]);
  }
});

test('unsafe filenames and incomplete attachments are skipped',async()=>{
  const raw=mix(['Content-Type: text/plain\r\n\r\nTest',
    'Content-Type: application/pdf; name="../bad.pdf"\r\n\r\nfile',
    'Content-Type: application/pdf; name="C:\\tmp\\bad.pdf"\r\n\r\nfile',
    "Content-Type: application/pdf; name*=utf-8''..%2Fbad.pdf\r\n\r\nfile",
    'Content-Type: application/pdf; name="large.pdf"\r\n\r\n'+'A'.repeat(1048576)]);
  const [out]=await peer([{raw:raw.subarray(0,1048576),size:raw.length}]).read();
  assert.equal(out.text,'Test');assert.equal(out.attachments.length,0);assert.match(out.warning,/1 MiB/);
});

test('automatic analysis receives complete PDFs beyond the previous one MiB message limit',async()=>{
  const bytes=Buffer.concat([Buffer.from('%PDF-1.7\n'),Buffer.alloc(1200000,65)]);
  const raw=mix(['Content-Type: text/plain\r\n\r\nPrice attached',
    'Content-Type: application/pdf; name="pi.pdf"\r\nContent-Transfer-Encoding: base64\r\n\r\n'+bytes.toString('base64')]);
  const box=peer([{raw}]),[parsed]=await box.read({analyzeAttachments:true});
  assert.equal(box.wire[2],'UID FETCH 42 (UID BODY.PEEK[]<0.6291457>)');
  assert.equal(parsed.text,'Price attached');
  assert.deepEqual(Buffer.from(parsed.attachments[0].bytes),bytes);
});

test('automatic analysis at 6 MiB keeps complete nested parts but never consumes a cut-off part',async()=>{
  const limit=6*1024*1024;
  const exact=mix(['Content-Type: text/plain\r\n\r\nComplete']);
  const full=Buffer.concat([exact,Buffer.alloc(limit-exact.length,65)]);
  const [ok]=await peer([{raw:full}]).read({analyzeAttachments:true});
  assert.equal(ok.warning,'');
  assert.equal(ok.text,'Complete');
  const pre=msg('Content-Type: multipart/mixed; boundary=m\r\n\r\n--m\r\n'+
    'Content-Type: multipart/related; boundary=n\r\n\r\n--n\r\n'+
    'Content-Type: text/plain\r\n\r\nPlease quote for M12\r\n--n\r\n'+
    'Content-Type: application/pdf; name=quote.pdf\r\n\r\n%PDF-1.4\r\n--n\r\n'+
    'Content-Type: application/pdf; name=partial.pdf\r\n\r\n%PDF-1.5');
  const partial=Buffer.concat([pre,Buffer.alloc(limit+1-pre.length,65)]);
  const [cut]=await peer([{raw:partial}]).read({analyzeAttachments:true});
  assert.match(cut.warning,/6 MiB/);
  assert.equal(cut.text,'Please quote for M12');
  assert.deepEqual(cut.attachments.map(a=>a.name),['quote.pdf']);
  await assert.rejects(peer([{octets:limit+2}]).read({analyzeAttachments:true}),{code:'LIMIT'});
});
