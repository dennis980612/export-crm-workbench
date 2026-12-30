// In-memory D1, a synthetic secret binding, and no network or real mailbox.
const assert=require('node:assert/strict');
const crypto=require('node:crypto');
const fs=require('node:fs');
const path=require('node:path');
const {build}=require('esbuild');
const {Miniflare}=require('miniflare');

(async()=>{
 const source=file=>fs.readFileSync(path.join(__dirname,file),'utf8');
 const edge=source('../core/private.mjs');
 const bounded=edge.slice(edge.indexOf('async function bounded('),edge.indexOf('const redirect='));
 const master=crypto.randomBytes(32).toString('base64');
 const [oldCode,newCode,badCode,otherCode]=Array.from({length:4},()=>crypto.randomBytes(10).toString('hex'));
 const mock=`
   export const calls=[];
   let revoke=false;
   let failSent=false;
   export function failSentOnce(){failSent=true}
   export function revokeOnce(){revoke=true}
   export async function readMailbox({provider,account,secret,folder,cursor,verifyOnly}){
     const version=secret==='${oldCode}'?'original':secret==='${newCode}'?'updated':secret==='${otherCode}'?'other':'invalid';
     calls.push({provider,account,folder,verifyOnly:!!verifyOnly,version});
     if(folder==='sent'&&failSent){
       failSent=false;
       throw Object.assign(new Error('mock sent failure'),{code:'FOLDER'});
     }
     if(version==='invalid'||revoke){
       revoke=false;
       throw Object.assign(new Error('AUTH '+secret),{code:'AUTH'});
     }
     const message={uid:4,subject:account+' '+folder,date:'2026-01-17T03:44:10.000Z',
        from:'sender@example.invalid',to:'inbox@example.invalid',mid:'<demo@example.invalid>',unread:true};
     return {validity:'17',high:4,before:0,messages:verifyOnly?[]:[message],more:false};
   }`;
 const {outputFiles}=await build({
  stdin:{resolveDir:__dirname,contents:bounded+`
    import {cloudMail,tick} from './route.mjs';
    import {calls,revokeOnce,failSentOnce} from './imap.mjs';
    export default {async fetch(req,env,ctx){
      const url=new URL(req.url);
      if(url.pathname==='/test-tick'){await tick(env);return Response.json({ok:true})}
      if(url.pathname==='/test-log')return Response.json(calls.splice(0));
      if(url.pathname==='/test-revoke'){revokeOnce();return Response.json({ok:true})}
      if(url.pathname==='/test-sent'){failSentOnce();return Response.json({ok:true})}
      return cloudMail(req,url,env,{'X-Robots-Tag':'noindex','Cache-Control':'no-store'},bounded,
        req.headers.get('x-test-background')?ctx:undefined);
    }};`},
  format:'esm',bundle:true,write:false,
  plugins:[{name:'offline',setup(api){
   api.onResolve({filter:/^\.\/imap\.mjs$/},()=>({path:'imap',namespace:'stub'}));
   api.onResolve({filter:/\.(?:js|css|html)$/},()=>({path:'asset',namespace:'stub'}));
   api.onLoad({filter:/.*/,namespace:'stub'},({path})=>({contents:path==='imap'?mock:'export default "";'}));
  }}]
 });
 const mf=new Miniflare({host:'127.0.0.1',port:0,script:outputFiles[0].text,modules:true,
   compatibilityDate:'2026-01-10',d1Databases:['MAIL_DB'],d1Persist:false,bindings:{MAIL_MASTER_V1:master},
   outboundService:()=>{throw Error('Network access disabled')}});
 const base='https://desk.example.invalid',url='/api/cloud-mail';
 const headers={'Origin':base,'Content-Type':'application/json','X-ExportCRM':'1'};
 function noSecrets(text){
   for(const value of [master,oldCode,newCode,badCode,otherCode])assert.ok(!text.includes(value),'secret exposure');
 }
 async function request(route,options={},success=true){
   const r=await mf.dispatchFetch(base+route,options);
   const body=await r.text();
   noSecrets(body);
   if(JSON.parse(body).pending)assert.equal(r.status,202);
   assert.equal(r.ok,success,route+' '+r.status+' '+(options.method||'GET'));
   if(route.startsWith(url)){
     assert.equal(r.headers.get('x-robots-tag'),'noindex');
     assert.match(r.headers.get('cache-control')||'',/no-store/);
     assert.doesNotMatch(body,/"(?:secret|sealed|cursors|lease|held_until)"\s*:/);
   }
   return JSON.parse(body);
 }
 const post=(data,success=true,changes={},query='')=>request(url+query,
      {method:'POST',headers:{...headers,...changes},body:JSON.stringify(data)},success);
 const tick=()=>request('/test-tick');
 const calls=()=>request('/test-log');
 const list=async site=>(await request(url+'?site='+site)).accounts;
 const page=(site,id,folder='inbox',offset=0,success=true)=>
   request(url+'?'+new URLSearchParams({site,id,folder,offset}),{},success);
 const tc='orbit',ta='meadow';
 const input={op:'add',site:tc,account:'test@orbit.example.invalid',provider:'tencent',purpose:'customer',secret:oldCode};
 const second={...input,site:ta,account:'test@meadow.example.invalid',provider:'aliyun',purpose:'editor',secret:otherCode};
 try{
   const db=await mf.getD1Database('MAIL_DB');
   await db.exec(source('schema.sql').trim().replace(/\s+/g,' ').replaceAll('; ',';\n'));
   const dbAccount=id=>db.prepare('SELECT * FROM mail_accounts WHERE id=?').bind(id).first();
   const persisted=async()=>{
     for(const table of ['mail_accounts','mail_headers']){
       const rows=await db.prepare('SELECT * FROM '+table).all();
       noSecrets(JSON.stringify(rows.results));
     }
   };
   const due=()=>db.prepare('UPDATE mail_accounts SET next_at=0').run();
   await request(url+'?site=beacon',{},false);
   await post(input,false,{Origin:'https://example.invalid'});
   await post(input,false,{'X-ExportCRM':'0'});
   await post(input,false,{'Content-Type':'text/plain'});
   await post(input,false,{},'?site=orbit');
   await post({...input,account:'test@beacon.example.invalid'},false);
   await post({...input,provider:'aliyun'},false);
   await post({...input,extra:'unknown'},false);
   await post({...input,secret:'x'.repeat(4200)},false);
   await post({...input,site:ta},false);
   assert.deepEqual(await calls(),[]);
   await post({...input,secret:badCode},false);
   assert.deepEqual(await list(tc),[]);
   const {id}=await post(input);
   const {id:other}=await post(second);
   assert.ok(id&&other&&id!==other);
   const op=(op,extra={})=>({site:tc,id,op,...extra});
   const account=await dbAccount(id);
   assert.ok(account.sealed);
   assert.equal(account.started,0);
   await persisted();
   assert.deepEqual((await list(tc)).map(x=>x.account),[input.account]);
   const initial=await request(url+'?site='+tc+'&folder=inbox');
   assert.equal(initial.selected,id);
   assert.deepEqual(initial.messages,[]);
   assert.equal((await request(url+'?site='+ta+'&folder=inbox')).selected,other);
   await request(url+'?site='+tc+'&id=',{},false);
   assert.deepEqual((await list(ta)).map(x=>x.account),[second.account]);
   await post(input,false);
   await page(ta,id,'inbox',0,false);
   for(const action of ['sync','pause','resume','remove'])await post(op(action,{site:ta}),false);
   await post(op('replace',{site:ta,secret:newCode}),false);
   assert.ok((await calls()).every(c=>c.verifyOnly));
   await due();await tick();
   assert.deepEqual(await calls(),[],'scheduled before first sync');
   await post(op('replace',{secret:badCode}),false);
   assert.ok((await dbAccount(id)).sealed===account.sealed,'bad replacement changed stored credentials');
   await calls();
   await db.prepare("UPDATE mail_accounts SET started=1,lease='busy',held_until=? WHERE id=?").bind(Date.now()+45000,id).run();
   const [running]=await list(tc);
   assert.ok(running.syncing&&running.retry_after>0&&!running.interrupted);
   assert.equal((await post(op('sync'))).pending,true);
   assert.deepEqual(await calls(),[],'duplicate submit started a second IMAP sync');
   await db.prepare('UPDATE mail_accounts SET held_until=1 WHERE id=?').bind(id).run();
   const [expired]=await list(tc);
   assert.ok(expired.interrupted&&!expired.syncing);
   await request('/test-sent');
   assert.equal((await post(op('sync'),true,{'x-test-background':'1'})).pending,true);
   for(let n=0;n<100&&(await dbAccount(id)).held_until;n++)await new Promise(done=>setTimeout(done,20));
   const [partial]=await list(tc);
   assert.equal(partial.inbox,1);
   assert.equal(partial.sent,0);
   assert.ok(!partial.syncing&&!partial.interrupted&&partial.issue.includes('已发送'));
   const first=await calls();
   assert.ok(first.length&&first.every(c=>c.account===input.account&&c.version==='original'&&!c.verifyOnly));
   assert.equal((await dbAccount(id)).started,1);
   await post(op('sync'));
   await calls();
   for(const folder of ['inbox','sent']){
     const box=await page(tc,id,folder);
     assert.equal(box.total,1);
     assert.deepEqual(box.messages.map(x=>x.subject),[input.account+' '+folder]);
     assert.deepEqual((await page(tc,id,folder,1)).messages,[]);
   }
   await page(tc,id,'other',0,false);
   await page(tc,id,'inbox',-1,false);
   const [tcBox]=await list(tc);
   const landing=await request(url+'?site='+tc+'&folder=inbox');
   assert.deepEqual(landing.messages,(await page(tc,id)).messages);
   assert.equal(landing.total,1);
   assert.equal(tcBox.inbox,1);
   assert.equal(tcBox.sent,1);
   assert.ok(tcBox.last_sync);
   await post(op('replace',{secret:newCode}));
   assert.ok((await dbAccount(id)).sealed!==account.sealed,'valid replacement did not update credentials');
   await calls();await due();await tick();
   const scheduled=await calls();
   assert.ok(scheduled.length&&scheduled.every(c=>c.account===input.account&&c.version==='updated'&&!c.verifyOnly));
   await request('/test-revoke');await due();await tick();
   assert.equal((await calls()).length,1);
   const [revoked]=await list(tc);
   assert.ok(revoked.issue&&!revoked.started);
   assert.equal(revoked.inbox,1);
   await due();await tick();
   assert.deepEqual(await calls(),[],'authentication failure must stop automated reads');
   await post(op('sync'));
   await calls();
   await post(op('pause'));
   assert.match((await post(op('sync'),false)).error,/已暂停/);
   await due();await tick();
   assert.deepEqual(await calls(),[],'paused mailbox was read');
   await post(op('resume'));
   await post(op('sync'));
   assert.equal((await page(tc,id)).total,1);
   await post({op:'sync',site:ta,id:other});
   await persisted();
   await post(op('remove'));
   assert.deepEqual(await list(tc),[]);
   assert.deepEqual(await request(url+'?site='+tc+'&folder=inbox'),{accounts:[]});
   assert.equal(await dbAccount(id),null);
   assert.equal((await db.prepare('SELECT count(*) AS n FROM mail_headers WHERE box=?').bind(id).first()).n,0);
   assert.equal((await page(ta,other)).messages[0].subject,second.account+' inbox');
   console.log('PASS cloud mail D1, secrets, origins, isolation, failed replacement, scheduled reads, pagination, dedup, pause/resume and scoped removal');
 }finally{await mf.dispose()}
})().catch(e=>{console.error(e.stack?.slice(0,470));process.exitCode=1});
