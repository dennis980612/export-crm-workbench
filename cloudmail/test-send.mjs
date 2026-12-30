// In-memory SMTP peer. No credentials, sockets, mail provider or network.
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseMime} from './mime.mjs';

const source=file=>readFileSync(new URL(file,import.meta.url),'utf8')
  .replace(/^import .*$/gm,'').replaceAll('export ','');
const transport=source('../development/transport.mjs')+'\n'+source('./send.mjs');
const box={provider:'tencent',account:'user@company.example'};
const secret='synthetic-test-password',address='demo@customer.example';
const mail={to:[address],cc:['second@customer.example'],bcc:['blind@customer.example'],
  subject:'中文报价与交期 ',body:'Dear customer,\n.\n..\n您好，报价在附件。',mid:'<order-1@company.example>',parent:'<old@customer.example>',
  files:[{name:'费用表 (1).csv',bytes:new Uint8Array([0,10,13,255,128])},{name:'报价'.repeat(50)+'.pdf',bytes:new Uint8Array(200)}]};

function fixture(options={}){
  const state={closed:false,commands:[],authorized:0,data:''};
  function connect(target,params){
    state.target=target;state.params=params;
    let client,payload=false;
    const send=s=>client.enqueue(new TextEncoder().encode(s+'\r\n'));
    const readable=new ReadableStream({start(c){client=c;send('220 hello');}});
    const writable=new WritableStream({write(chunk){
      const wire=new TextDecoder().decode(chunk);
      assert.ok(wire.endsWith('\r\n'));
      const s=wire.slice(0,-2);
      if(payload&&s!=='.'){state.data+=wire;return;}
      state.commands.push(s);
      const status=options.answer?.(s);
      if(status==='stall')return;
      if(status==='drop'){client.close();return;}
      if(status)return send(status);
      if(s==='AUTH LOGIN'||s===btoa(box.account))return send('334 auth');
      if(s===btoa(secret))return send('235 authorized');
      if(s==='DATA'){payload=true;return send('354 go');}
      if(s.startsWith('EHLO '))send('250-mailhost');
      send('250 accepted');
    }});
    return {opened:Promise.resolve(),closed:Promise.resolve(),readable,writable,
      close:async()=>{state.closed=true;try{client.close();}catch{}}};
  }
  const deliver=Function('connect',transport.replace(',20000)',options.quick?',60)':',20000)')+'\nreturn sendMail;')(connect);
  const submit=(changes={},account=box,password=secret)=>deliver(account,password,{...mail,...changes},
    async()=>{state.authorized++;return options.authorize?options.authorize():true;});
  return {submit,state};
}
test('TLS, envelope Bcc, encoded headers, thread, body and filenames round-trip',async()=>{
  const {state,submit}=fixture();
  const title='春节项目询价'.repeat(25)+' 😊';
  assert.equal(await submit({subject:title}),true);
  assert.deepEqual(state.target,{hostname:'smtp.exmail.qq.com',port:465});
  assert.deepEqual(state.params,{secureTransport:'on'});
  assert.equal(state.closed,true);
  assert.equal(state.authorized,1);
  assert.deepEqual(state.commands.slice(-5),[...mail.to,...mail.cc,...mail.bcc].map(x=>'RCPT TO:<'+x+'>').concat('DATA','.'));
  assert.doesNotMatch(state.data,/Bcc:|blind@|List-Unsubscribe|synthetic-test-password/);
  assert.match(state.data,/Cc: second@customer.example\r\n/);
  assert.match(state.data,/In-Reply-To: <old@customer.example>\r\nReferences: <old@customer.example>/);
  const chunks=[...state.data.matchAll(/=\?UTF-8\?B\?([^?]+)\?=/g)];
  assert.equal(chunks.map(m=>Buffer.from(m[1],'base64').toString()).join(''),title);
  for(const line of state.data.split('\r\n'))assert.ok(line.length<=998&&!line.startsWith('.'));
  const result=parseMime(new TextEncoder().encode(state.data),mail.mid,x=>x);
  assert.equal(result.text,mail.body);
  assert.deepEqual(result.attachments,mail.files);
});
test('non-threaded mail on other providers and refusal at final authorization',async()=>{
  for(const [provider,hostname] of [['aliyun','smtp.qiye.aliyun.com'],['gmail','smtp.gmail.com']]){
    const {state,submit}=fixture();
    assert.equal(await submit({files:[],cc:[],bcc:[],parent:''},{...box,provider}),true);
    assert.equal(state.target.hostname,hostname);
    assert.doesNotMatch(state.data,/Cc:|References:|multipart|In-Reply-To:/);
    assert.equal(Buffer.from(state.data.split('\r\n\r\n')[1],'base64').toString().replaceAll('\r\n','\n'),mail.body);
  }
  const {state,submit}=fixture({authorize:()=>false});
  assert.equal(await submit(),false);
  assert.equal(state.data,'');
  assert.equal(state.commands.at(-1),'DATA');
  assert.ok(state.closed);
});
test('invalid and duplicate addresses, injected headers and oversized attachments stop before connecting',async()=>{
  for(const changes of [{to:[]},{to:[address,address]},{cc:[address.toUpperCase()]},{bcc:['x\r\nBcc: '+address]},
    {parent:'<x>\r\nCc: x'},{mid:'<x><b>'},{subject:'test\nBcc: x'},{body:'x'.repeat(30001)},
    {to:Array.from({length:21},(_,i)=>i+'@company.example')},
    ...['../secret.txt','x.zip\r\nBcc: x','x\u202e.pdf'].map(name=>({files:[{...mail.files[0],name}]})),
    {files:[...mail.files,{name:'big.pdf',bytes:new Uint8Array(8*1024*1024)}]}]){
    const {state,submit}=fixture();
    await assert.rejects(submit(changes),{code:'INVALID',message:'INVALID'});
    assert.equal(state.target,undefined);
  }
});
test('all RCPT must succeed, known rejection versus uncertain final responses, secrets never surface',async()=>{
  for(const [command,response,code] of [
    ['AUTH LOGIN','535','AUTH'],['RCPT TO:<blind@customer.example>','550','RECIPIENT'],
    ['DATA','450','REJECTED'],['DATA','drop','CONNECT'],['DATA','stall','CONNECT'],
    ['.','550','REJECTED'],['.','451','REJECTED'],['.','drop','UNKNOWN'],['.','stall','UNKNOWN'],['.','unexpected','UNKNOWN']
  ]){
    const {submit,state}=fixture({quick:true,answer:s=>s===command?(/^\d/.test(response)?response+' '+secret:response):null});
    await assert.rejects(submit(),{code,message:code});
    assert.equal(state.closed,true);
    assert.equal(state.authorized,command==='.'?1:0);
    assert.equal(state.commands.at(-1),command);
    if(command!=='.')assert.equal(state.data,'');
  }
});
test('timeout while waiting for authorization cannot send later',async()=>{
  let resolve;
  const {submit,state}=fixture({quick:true,authorize:()=>new Promise(r=>{resolve=r})});
  await assert.rejects(submit(),{code:'CONNECT'});
  resolve(true);
  await new Promise(r=>setTimeout(r,10));
  assert.equal(state.data,'');
  assert.ok(state.closed);
});
test('8 MiB boundary survives base64 wrapping and chunking',async()=>{
  const {submit,state}=fixture();
  const bytes=new Uint8Array(8*1024*1024);
  for(let i=0;i<bytes.length;i+=1021)bytes[i]=i%256;
  assert.equal(await submit({files:[{name:'sample.pdf',bytes}]}),true);
  const start=state.data.lastIndexOf('\r\n\r\n')+4;
  const encoded=state.data.slice(start,state.data.indexOf('\r\n--td-',start));
  assert.equal(encoded.indexOf('\r\n'),76);
  assert.ok(Buffer.from(encoded,'base64').equals(bytes));
});
