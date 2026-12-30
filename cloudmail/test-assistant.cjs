// Synthetic mailbox, simulated model and blocked network. No live sends or model calls.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const {build}=require('esbuild'),{Miniflare}=require('miniflare'),{chromium}=require('playwright');
const file=name=>fs.readFileSync(path.join(__dirname,name),'utf8');
const base='https://mail.example.invalid';
const url='/api/mail-assistant',ref={site:'orbit',box:'demo',folder:'inbox',uid:123,mid:'<123@buyer.invalid>'};
const worker=`
import {mailAssistant} from './assistant.mjs';
export default {async fetch(r,e){
 const max=async(req,n)=>{const bytes=await req.arrayBuffer();if(bytes.byteLength>n)throw Error();return bytes};
 return mailAssistant(r,new URL(r.url),e,{},max);
}}`;
const model=`
export async function chat(env,{prompt,system}){
 if(prompt.length>6000||system.length>1200||!system.includes('Orbit'))throw Error('invalid call');
 if(prompt.includes('FAIL_CAP'))throw Object.assign(Error('95% 用量保护已生效'),{publicStatus:429});
 if(prompt.includes('FAIL_API'))throw Error('secret backend string');
 return prompt;
}`;
async function server(){
 const {outputFiles}=await build({stdin:{contents:worker,resolveDir:__dirname},format:'esm',bundle:true,write:false,plugins:[{name:'offline',setup(api){
  api.onResolve({filter:/models\/chat\.mjs$/},()=>({path:'fake',namespace:'fake'}));
  api.onLoad({filter:/.*/,namespace:'fake'},()=>({contents:model}));
 }}]});
 const mf=new Miniflare({modules:true,host:'127.0.0.1',port:0,script:outputFiles[0].text,compatibilityDate:'2026-01-10',d1Databases:['MAIL_DB'],d1Persist:false,outboundService:()=>{throw Error('network disabled')}});
 try{
  const db=await mf.getD1Database('MAIL_DB');
  await db.exec(file('schema.sql').trim().replace(/\s+/g,' ').replaceAll('; ',';\n'));
  await db.prepare("INSERT INTO mail_accounts (id,site,provider,account,purpose,sealed,updated) VALUES ('demo','orbit','aliyun','sales@fixture.invalid','customer','private','now')").run();
  await db.prepare("INSERT INTO mail_headers VALUES ('demo','inbox',123,'now','RFQ','Ana <ana@buyer.example>','sales@fixture.invalid',?,1)").bind(ref.mid).run();
  async function call(fields={},expected=200,origin=base){
    const response=await mf.dispatchFetch(base+url,{method:'POST',headers:{origin,'X-ExportCRM':'1','Content-Type':'application/json'},body:JSON.stringify({...ref,text:'Please quote M12.',action:'summary',...fields})});
    const data=await response.json();
    assert.equal(response.status,expected,JSON.stringify(data).slice(0,130));assert.equal(response.headers.get('Cache-Control'),'no-store');
    return data;
  }
  await call({},403,'https://other.invalid');
  await call({site:'meadow'},409);
  await call({uid:124},409);
  await call({mid:'<another@buyer.invalid>'},409);
  await call({action:'send'},400);
  await call({action:'translation'},400);
  await call({text:'x'.repeat(4601)},400);
  await call({text:'API key = confidential'},400);
  await call({text:'Your verification code is 123456'},400);
  await call({text:'FAIL_CAP'},429);
  assert.doesNotMatch((await call({text:'FAIL_API'},503)).error,/secret/);
  const answer=await call({instruction:'Phone: 000111222',text:'Please quote 250 pcs M12.\nSent by buyer@fixture.invalid\nIBAN: private test\nVisit https://example.invalid/secret'});
  assert.match(answer.text,/250 pcs M12/);assert.doesNotMatch(answer.text,/private|000111222|fixture.invalid|secret/);
  assert.equal(JSON.parse((await call({action:'compose'})).text).source,'撰写要点');
  const sig=await call({action:'signature',text:'RFQ\nBest regards,\nAna\nExample GmbH\nE: backup@buyer.example\nTel: +49 1234 5678'});
  assert.match(sig.text,/ana@buyer.example/);assert.match(sig.text,/backup@buyer.example/);assert.match(sig.text,/GmbH/);
  await db.prepare('UPDATE mail_accounts SET enabled=0').run();
  await call({action:'compose'},409);
  assert.equal((await db.prepare('SELECT count(*) n FROM mail_outbox').first()).n,0);
  assert.equal((await db.prepare('SELECT unread FROM mail_headers').first()).unread,1);
  console.log('PASS scoped identities, signatures, privacy, quota, paused box and no mutations');
 }finally{await mf.dispose()}
}
async function ui(browser,width){
 const p=await browser.newPage({serviceWorkers:'block',viewport:{width,height:870}});
 p.setDefaultTimeout(5000);
 const calls=[],errors=[];
 p.on('pageerror',e=>errors.push(e.message));
 const assets=new Map(['app.js','compose.js','style.css','compose.css','pdf-view.css','read.js'].map(n=>['/cloud-mail-assets/'+n,n]));
 const long='First paragraph M12\n'+'x'.repeat(4700)+'\nLast section\n-----Original Message-----\nUnsafe history';
 await p.route('**/*',async route=>{
  const req=route.request(),u=new URL(req.url()),pathname=u.pathname;
  if(u.origin!==base){errors.push('external call');return route.abort()}
  if(pathname==='/cloud-mail'||assets.has(pathname))return route.fulfill({path:path.join(__dirname,assets.get(pathname)||'index.html')});
  if(pathname==='/api/cloud-mail')return route.fulfill({json:{selected:'demo',total:1,accounts:[{id:'demo',site:'orbit',provider:'aliyun',account:'sales@fixture.invalid',purpose:'customer',inbox:1,sent:0,enabled:1,started:1}],messages:[{uid:123,mid:ref.mid,from:'ana@buyer.example',to:'sales@fixture.invalid',subject:'RFQ',date:'2026-10-12T00:00:00Z'}]}});
  if(pathname==='/api/storage/mail'){
    const form=new FormData();
    form.set('detail',JSON.stringify({text:long,replyTo:['ana@buyer.example'],cc:[],toList:[]}));
    const response=new Response(form);
    return route.fulfill({status:200,contentType:response.headers.get('content-type'),body:Buffer.from(await response.arrayBuffer())});
  }
  if(pathname==='/api/correspondence'&&req.method()==='GET')return route.fulfill({json:{signature:'Sample signature'}});
  if(pathname===url){
    const data=req.postDataJSON();calls.push(data);
    return route.fulfill({json:{text:data.action+' generated <script>throw Error()</script>'}});
  }
  errors.push(req.method()+' '+pathname);return route.abort();
 });
 try{
  await p.goto(base+'/cloud-mail?site=orbit');
  const click=async label=>p.getByRole('button',{name:label,exact:true}).click();
  const button=(s,label)=>p.locator(s).getByRole('button',{name:label,exact:true});
  await p.click('#letters details summary');
  await click('AI 助手');
  const pane='#letters .mailAI',output=p.locator(pane+' textarea').last();
  assert.equal(calls.length,0);
  const excerpt=p.getByLabel('处理片段',{exact:true});
  assert.ok(await excerpt.locator('option').count()>=3);
  await click('总结');
  await output.waitFor();
  assert.match(await output.inputValue(),/^summary/);
  assert.ok(calls[0].text.length<=4600&&!calls[0].text.includes('Unsafe history'));
  assert.ok(!calls[0].to&&!calls[0].from&&!calls[0].files);
  await excerpt.selectOption('2');
  await click('翻译');
  await output.waitFor();
  assert.match(await output.inputValue(),/^translate/);
  await excerpt.selectOption('0');
  await click('起草回复');await output.waitFor();
  assert.match(await output.inputValue(),/^reply/);
  await output.fill('My revised draft');
  await click('带入回复');
  const body=p.locator('#mc-body');
  await body.waitFor();
  assert.match(await body.inputValue(),/^My revised draft\n\n/);
  assert.equal(await p.inputValue('#mc-to'),'ana@buyer.example');
  assert.equal(await p.inputValue('#mc-subject'),'Re: RFQ');
  await click('AI 写作');
  const edit='#tdCompose .mailAI';
  await button(edit,'起草 / 润色').click();
  const result=p.locator(edit+' textarea').last();await result.waitFor();
  assert.equal(calls.at(-1).text,'My revised draft');
  assert.equal(await body.inputValue().then(t=>t.startsWith('My revised draft')),true);
  p.once('dialog',d=>d.accept());
  await button(edit,'带入正文').click();
  assert.match(await body.inputValue(),/^compose generated/);
  assert.ok((await body.inputValue()).includes('Unsafe history'));
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&document.querySelector('#tdCompose').scrollWidth<=document.querySelector('#tdCompose').clientWidth));
  assert.deepEqual(errors,[]);
  assert.deepEqual(calls.map(c=>c.action),['summary','translate','reply','compose']);
  console.log('PASS '+width+' long mail, AI actions, editable reply, compose replacement, no draft save or sending');
 }finally{await p.close()}
}
(async()=>{
 await server();
 const browser=await chromium.launch({executablePath:process.env.BROWSER_PATH,args:['--host-resolver-rules=MAP * ~NOTFOUND']});
 try{for(const width of [1440,390,320])await ui(browser,width)}finally{await browser.close()}
})().catch(e=>{console.error(e.stack?.slice(0,1000));process.exitCode=1});
