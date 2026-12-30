// Isolated Workers runtime. No network, customer mailbox or production keys.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {Miniflare}=require('miniflare'),{build}=require('esbuild');
const source=String.raw`
import {chat} from './chat.mjs';
import {modelRoute} from './route.mjs';
import {priceCheck,infer} from './meter.mjs';
let calls=0;
export default {async fetch(req,env){
 const url=new URL(req.url),fail=req.headers.get('mock');
 env.ANALYTICS_SQL={query:async({query})=>{
  if(!query.includes('events.aiInference')||query.includes('accountTag'))throw Error('unbounded');
  return {data:[{dt:new Date().toISOString().slice(0,10),used:12.5}]};
 }};
 env.AI={run:async(model,input)=>{
  if(input.messages){
    ++calls;if(!model.startsWith('@cf/google/')&&!model.startsWith('@cf/aisingapore/'))throw Error('wrong model');
    if(JSON.stringify(input).includes('abc123secret'))throw Error('leak');
    return {choices:[{finish_reason:'stop',message:{content:'请报价 350 个 M12，每件 USD 53.90。'}}],usage:{prompt_tokens:100,completion_tokens:35}};
  }
  if(model!=='@cf/cloudflare/'+input.model)throw Error('routing');
  if(fail==='retired')throw Error('5035 paid plan');
  if(fail==='429')throw Error('429');
  if(!input.images&&!input.documents)throw Error('no file');
  ++calls;
  return {answers:{lines:{value:['M12-X']},quantity:{value:350},unit_price:{value:fail==='wrong'?1:53.9}},usage:{input_tokens:1000}};
 }};
 if(url.pathname==='/chat')try{return Response.json({text:await chat(env,{system:'Translate',prompt:'M12\\nPassword: abc123secret'.replace('\\n','\n')})})}catch(e){return Response.json({error:e.publicStatus||500})}
 if(url.pathname==='/upload')return Response.json(await infer(env,{images:[{}]},{manual:true}));
 if(url.pathname==='/mock')return Response.json({calls});
 if(url.pathname==='/prices')return Response.json(priceCheck(await req.text()));
 if(url.pathname==='/reserve')return Response.json(await infer(env,{images:[{}]},{lease:'mock'}));
 return modelRoute(req,url,env,{'Cache-Control':'no-store'},async r=>r.arrayBuffer());
}}`;
(async()=>{
 const code=await build({stdin:{contents:source,resolveDir:__dirname},bundle:true,write:false,format:'esm',loader:{'.js':'text','.css':'text','.html':'text'}});
 const mf=new Miniflare({host:'127.0.0.1',port:0,modules:true,script:code.outputFiles[0].text,compatibilityDate:'2026-01-10',
   d1Databases:['MAIL_DB'],outboundService:()=>{throw Error('no connections')}});
 try{
  const db=await mf.getD1Database('MAIL_DB'),url='https://fixture.invalid',pathAPI='/api/models';
  const sql=fs.readFileSync(path.join(__dirname,'../register/schema.sql'),'utf8');
  const run=(s,...p)=>db.prepare(s).bind(...p).run();
  await db.exec(sql.trim().replace(/\s+/g,' ').replaceAll(/; (?=CREATE|INSERT|UPDATE)/g,';\n'));
  const now=Date.now(),day=Math.floor(now/86400000);
  await run("UPDATE mail_ocr_meter SET lease='mock',expires=?,tokens=91751,day=?",now+360000,day-1);
  await run("UPDATE ai_settings SET checked_at=?",now);
  for(let i=0;i<2;i++)await run(sql.slice(sql.indexOf('INSERT OR IGNORE INTO ai_usage')).trim());
  const call=async(op,model,revision=1,expected=200,mock='',origin=url,group='ocr')=>{
   const response=await mf.dispatchFetch(url+pathAPI,op?{method:'POST',headers:{origin,'x-exportcrm':'1','content-type':'application/json',mock},body:JSON.stringify({op,model,revision,group})}:{});
   const data=await response.json();assert.equal(response.status,expected,JSON.stringify(data).slice(0,130));return data;
  };
  const prices='| Workers Free | 10,000 Neurons per day |\nSome models require a paid billing method.\n| @cf/cloudflare/clairic | value | 21818 neurons per M input tokens |\n| @cf/cloudflare/clairic-flash | value | 9091 neurons per M input tokens |';
  const parse=body=>mf.dispatchFetch(url+'/prices',{method:'POST',body}).then(r=>r.json());
  assert.deepEqual((await parse(prices)).slice(0,2),['','']);
  assert.ok((await parse(prices.replace('9091','9999')))[0]);
  assert.ok((await parse(prices.replace('method.',"method. \x60@cf/cloudflare/clairic\x60")))[1]);
  assert.equal(await parse('error'),null);
  const flash='clairic-flash',standard='clairic';
  let state=await call();
  assert.equal(state.history.length,30);assert.equal(state.history[0].accountUsed,12.5);
  assert.equal(state.history[1].used,91751*9091/1e6);assert.equal(state.history[2].tracked,false);
  await call('test','untrusted',1,400);await call('pause',undefined,1,403,'','https://another.invalid');
  await call('switch',standard,1,409);
  await call('test',standard,1,409,'wrong');
  await run('UPDATE ai_models SET tested=0');
  state=await call('test',standard);
  assert.equal(state.active,flash);assert.equal(state.history[0].items[0].tests,3);
  state=await call('switch',standard);
  assert.equal(state.active,standard);
  await call('switch',flash,1,409);
  const inference=mock=>mf.dispatchFetch(url+'/reserve',{headers:{mock:mock||''}}).then(r=>r.json());
  assert.equal((await inference()).model,standard);
  assert.equal((await call('pause',undefined,2)).paused,true);
  assert.ok((await inference()).stopped);
  await call('test',flash,3);
  state=await call('switch',flash,3);
  assert.ok(state.paused);
  assert.equal(state.history[0].used,(21818*4+9091*2)/1000);
  state=await call('resume',undefined,4);
  assert.ok(!state.paused);
  await run("UPDATE ai_models SET valid_until=1 WHERE model='clairic'");
  await call('switch',standard,5,409);
  assert.ok((await inference('retired')).stopped);
  state=await call();assert.ok(state.blocked);assert.ok((await inference()).stopped);
  await run('UPDATE ai_models SET tested=0');
  await call('test',standard,5);
  state=await call('switch',standard,5);
  assert.ok(!state.blocked);
  assert.ok((await inference('429')).limit);
  assert.ok((await call()).resumeAt>now);
  await run('UPDATE mail_ocr_meter SET resume=0');await run('UPDATE ai_policy SET halt_day=-1');
  await run("INSERT INTO ai_usage VALUES('cap',?,'clairic',21818,390000,0,'ocr',0)",day);
  assert.ok((await inference()).limit);
  assert.equal((await call()).active,standard);
  await run('DELETE FROM ai_calls');await run('DELETE FROM ai_usage');
  const textOp=(op,model,revision,status)=>call(op,model,revision,status,'',url,'chat');
  const invoke=async path=>mf.dispatchFetch(url+path).then(r=>r.json());
  const chatId='gemma-sea-lion-v4-27b-it';
  assert.match((await invoke('/chat')).text,/M12/);
  await textOp('switch',chatId,6,409);
  await textOp('test',flash,6,400);
  await textOp('test',chatId,6,200);
  state=await textOp('switch',chatId,6,200);
  assert.equal(state.active,standard);assert.equal(state.chat,chatId);
  assert.equal(state.history[0].items.find(x=>x.model===chatId).output,35);
  await textOp('pause',undefined,7,200);
  assert.equal((await invoke('/chat')).error,503);
  assert.equal((await invoke('/upload')).model,standard);
  await textOp('resume',undefined,8,200);
  assert.match((await invoke('/chat')).text,/53.90/);
  await run("UPDATE ai_settings SET analytics=?,analytics_at=?",JSON.stringify([[day,9499.99]]),Date.now());
  const count=(await invoke('/mock')).calls;
  assert.ok((await invoke('/upload')).limit);
  assert.equal((await invoke('/chat')).error,429);
  await run("UPDATE ai_settings SET analytics=?",JSON.stringify([[day,9500]]));
  assert.equal((await call()).hit,true);
  assert.ok((await inference()).limit);
  await run('UPDATE ai_models SET tested=0');
  await call('test',standard,9,429);
  assert.equal((await invoke('/mock')).calls,count);
  await run("UPDATE ai_settings SET analytics='[]',analytics_at=?",(day-1)*86400000);
  await run("UPDATE ai_policy SET halt_day=?",day-1);
  assert.match((await invoke('/chat')).text,/M12/);
  await run("UPDATE ai_policy SET halt_day=?",day);
  assert.equal((await invoke('/chat')).error,429);
  await run('UPDATE ai_policy SET halt_day=-1');
  await run('DELETE FROM ai_calls');
  await run("UPDATE ai_settings SET analytics=?,analytics_at=?",JSON.stringify([[day,8065]]),Date.now());
  const parallel=await Promise.all([invoke('/upload'),invoke('/upload')]);
  assert.equal(parallel.filter(r=>r.model===standard).length,1);
  assert.equal(parallel.filter(r=>r.limit).length,1);
  console.log('PASS two independent selectors, exact 95% cutoff, preflight, tests, manual upload, chat, OCR, reset and no credential leak');
  console.log('PASS model selection, mandatory validation, simulation, pause, shared weight, legacy day, prices, outage, stale state, origin and cap');
 }finally{await mf.dispose()}
})().catch(e=>{console.error(e.stack.slice(0,920));process.exitCode=1});
