// In-memory mail index and synthetic IMAP server only.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {DatabaseSync} from 'node:sqlite';
import {parseMime} from './mime.mjs';
import {decodeWords} from './words.mjs';

const source=name=>readFileSync(new URL(name,import.meta.url),'utf8');
const offline=name=>source(name).replace(/^import .*;$/gm,'').replaceAll('export async function','async function');
const id='10000000-0000-4000-8000-000000000001';
const valid=['orbit',id,'inbox',42];
const part=(name,body='YWJj')=>'Content-Disposition: attachment; filename="'+name+'"\r\nContent-Transfer-Encoding: base64\r\n\r\n'+body;
const message=parts=>'Message-ID: <file>\r\nContent-Type: multipart/mixed; boundary=mix\r\n\r\n--mix\r\n'+
  parts.join('\r\n--mix\r\n')+'\r\n--mix--\r\n';
const data=message([part('gear.step')]);

test('reader keeps reply targets separate from display text and rechecks the clicked message',async()=>{
  const raw='From: Customer <buyer@example.invalid>\r\nReply-To: "Other <ignore@example.invalid>" <reply@example.invalid>\r\n'+
    'To: Desk <test@example.invalid>\r\nCc: "Finance, Dept" <finance@example.invalid>\r\n'+
    message(['Content-Type: text/html; charset=utf-8\r\n\r\n<p>Price &amp; delivery</p><img src="https://example.invalid/a"><script>blocked()</script>',part('sample.dxf')]);
  const {fetch,wire}=fixture({raw});
  assert.deepEqual((await fetch(...valid,'<stale>')).files,[]);
  assert.equal(wire.length,0);
  const result=await fetch(...valid,'<file>');
  assert.deepEqual(result.detail,{replyTo:['reply@example.invalid'],toList:['test@example.invalid'],cc:['finance@example.invalid'],text:'Price & delivery'});
  assert.equal(result.files[0].name,'sample.dxf');
  assert.equal((await fixture({raw,change:true}).fetch(...valid,'<file>')).detail,undefined);
});

function fixture({raw=data,validity=17,uid=42,auth=true,change=false}={}){
  const db=new DatabaseSync(':memory:');
  db.exec(source('schema.sql'));
  db.prepare("INSERT INTO mail_accounts(id,site,provider,purpose,account,sealed,started,cursors,updated) VALUES(?,'orbit','tencent','customer','test@example.invalid','dummy',1,?,'init')")
    .run(id,JSON.stringify({inbox:{validity:'17'},sent:{validity:'17'}}));
  db.prepare("INSERT INTO mail_headers VALUES(?,'inbox',42,'date','subject','sender','recipient','<file>',1)").run(id);
  const env={MAIL_DB:{prepare(sql){
    assert.match(sql,/^SELECT /i);
    return {bind:(...args)=>({first:async()=>db.prepare(sql).get(...args)})};
  }}};
  const wire=[];
  function connect(address,transport){
    assert.equal(address.hostname,'imap.exmail.qq.com');
    assert.equal(address.port,993);
    assert.equal(transport.secureTransport,'on');
    let stream;
    const send=s=>stream.enqueue(Buffer.from(s));
    const readable=new ReadableStream({start(c){stream=c;send('* OK ready\r\n');}});
    const writable=new WritableStream({write(bytes){
      const [tag,cmd]=Buffer.from(bytes).toString().trim().split(/ (.*)/);
      wire.push(cmd);
      if(!auth)return send(tag+' NO dummy-sensitive-provider-response\r\n');
      if(cmd.startsWith('EXAMINE '))send('* OK [UIDVALIDITY '+validity+'] ok\r\n');
      if(cmd.startsWith('UID FETCH ')){
        if(change)db.exec('UPDATE mail_accounts SET enabled=0');
        send('* 1 FETCH (UID '+uid+' BODY[]<0> {'+Buffer.byteLength(raw)+'}\r\n');
        send(raw);send(')\r\n');
      }
      send(tag+' OK done\r\n');
    }});
    return {readable,writable,closed:Promise.resolve(),opened:Promise.resolve(),close:async()=>stream.close()};
  }
  const read=Function('connect','parseMime','decodeWords',offline('imap.mjs')+'\nreturn readSources;')(connect,parseMime,decodeWords);
  const files=Function('crypt','readSources',offline('files.mjs')+'\nreturn mailFiles;')(async()=>'dummy-secret',read);
  return {wire,db,fetch:(...args)=>files(env,...args)};
}

test('read only the indexed message, return attachments without any other MIME content',async()=>{
  const raw=message(['Content-Type: text/plain\r\n\r\nprivate body',part('gear.step'),
    "Content-Type: image/png; name*=utf-8''%E5%9B%BE.png\r\n\r\nPNG",
    part('a.zip'),part('a.pdf'),part('a.xls'),part('a.docx')]);
  const {fetch,wire}=fixture({raw});
  const r=await fetch(...valid);
  assert.deepEqual(Object.keys(r).sort(),['files','warning']);
  assert.equal(r.warning,'');
  assert.deepEqual(r.files.map(f=>f.name),['gear.step','图.png','a.zip','a.pdf','a.xls','a.docx']);
  assert.equal(Buffer.from(r.files[1].bytes).toString(),'PNG');
  assert.equal(r.files[1].bytes.buffer.byteLength,3);
  assert.equal(wire.length,3);
  assert.deepEqual(wire.slice(1),['EXAMINE "INBOX"','UID FETCH 42 (UID BODY.PEEK[]<0.12582913>)']);
  assert.deepEqual(parseMime(Buffer.from(raw),'<file>',x=>x).attachments.map(f=>f.name),['a.pdf','a.xls']);
});

test('scope, disabled accounts, missing Message-ID and invalid IDs stop before connecting',async()=>{
  const {fetch,db,wire}=fixture();
  for(const args of [['meadow',id,'inbox',42],['orbit',id,'sent',42],['orbit',id,'inbox',43],
    ['orbit',id,'inbox','42\r\nNOOP'],['orbit',id,'inbox',[42]],['orbit',id,'inbox','042']]){
    assert.deepEqual((await fetch(...args)).files,[]);
  }
  db.exec('UPDATE mail_accounts SET enabled=0');
  assert.deepEqual((await fetch(...valid)).files,[]);
  db.exec("UPDATE mail_accounts SET enabled=1;UPDATE mail_headers SET mid=''");
  assert.deepEqual((await fetch(...valid)).files,[]);
  assert.deepEqual(wire,[]);
});

test('large browser decode rechecks the exact authenticated message before returning any bytes',async()=>{
  const raw=message(['Content-Type: text/plain\r\n\r\nHello',part('quote.pdf',Buffer.alloc(250000,1).toString('base64'))]);
  const sample=fixture({raw});
  const local=await sample.fetch(...valid,'<file>',true);
  assert.deepEqual(Buffer.from(local.raw),Buffer.from(raw));
  assert.equal(local.truncated,false);
  assert.equal((await fixture({raw,change:true}).fetch(...valid,'<file>',true)).raw,undefined);
  assert.equal((await fixture({raw:raw.replace('<file>','<other>')}).fetch(...valid,'<file>',true)).raw,undefined);
  assert.equal((await fixture({raw,validity:9}).fetch(...valid,'<file>',true)).raw,undefined);
  assert.equal((await fixture({raw}).fetch(...valid,'<stale>',true)).raw,undefined);
  const legacy=await fixture({raw}).fetch(...valid,'<file>');
  assert.equal(legacy.files[0].bytes.length,250000);
  assert.equal(legacy.detail.text,'Hello');
});

test('sent attachments use the selected folder, handle encoded names and preserve complete files',async()=>{
  const raw=message([part('=?utf-8?B?'+Buffer.from('图纸.step').toString('base64')+'?='),
    part('../unsafe.pdf'),part('bad.exe')]);
  const {db,fetch,wire}=fixture({raw});
  db.exec("UPDATE mail_headers SET folder='sent'");
  const result=await fetch('orbit',id,'sent','42');
  assert.ok(result.warning);
  assert.deepEqual(result.files.map(f=>f.name),['图纸.step']);
  assert.equal(Buffer.from(result.files[0].bytes).toString(),'abc');
  assert.equal(wire[2],'EXAMINE "Sent Messages"');
  assert.equal(wire.length,4);
});

test('failed authentication, stale headers, paused connection, incomplete or unrelated files never leak',async()=>{
  for(const opts of [{auth:false},{validity:18},{uid:41},{raw:data.replace('<file>','<wrong>')},
    {change:true},{raw:data.slice(0,-7)},{raw:message([part('a.exe'),part('../other.pdf'),part('bad.pdf','?')])}]){
    const {fetch}=fixture(opts);
    const r=await fetch(...valid);
    assert.deepEqual(r.files,[]);assert.ok(r.warning);assert.doesNotMatch(r.warning,/dummy|sensitive/);
  }
});

test('manual reading supports 8 MiB files but never serves oversized or truncated data',async()=>{
  for(const n of [8388608,8388609]){
    const raw=message([part('test.dwg',Buffer.alloc(n,15).toString('base64'))]);
    const result=await fixture({raw}).fetch(...valid);
    if(n===8388608)assert.equal(result.files[0].bytes.length,n);
    else {assert.match(result.warning,/8 MiB/);assert.deepEqual(result.files,[]);}
  }
  const r=await fixture({raw:data.padEnd(12582913,' ')}).fetch(...valid);
  assert.match(r.warning,/12 MiB/);assert.deepEqual(r.files,[]);
});
