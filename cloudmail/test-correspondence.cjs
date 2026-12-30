// Real Worker handlers, temporary D1 and R2, frozen clock and a stub transport.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {build}=require('esbuild'),{Miniflare}=require('miniflare');
const source=name=>fs.readFileSync(path.join(__dirname,name),'utf8');

(async()=>{
  const edge=source('../core/private.mjs');
  const bounded=edge.slice(edge.indexOf('async function bounded('),edge.indexOf('const redirect='));
  const start=Date.parse('2030-04-05T10:00:00Z'),key=crypto.randomBytes(32).toString('base64');
  const sender=source('send.mjs');
  const transport=sender.slice(sender.indexOf('export const validRecipient'),sender.indexOf('function checkMail'))+String.raw`
    export const submissions=[];
    export async function sendMail(box,secret,mail,authorize){
      if(secret!=='mock-app-password')throw Error('invalid test setup');
      const error=code=>Object.assign(Error('private-server-message '+secret),{code});
      if(mail.subject==='auth-error')throw error('AUTH');
      if(!await authorize())return false;
      submissions.push({...mail,account:box.account,files:mail.files.map(f=>({name:f.name,bytes:Array.from(f.bytes)}))});
      if(mail.subject==='connection-lost')throw error('UNKNOWN');
      if(mail.subject==='refused')throw error('REJECTED');
      return true;
    }
  `;
  const {outputFiles}=await build({
    stdin:{resolveDir:__dirname,contents:bounded+`
      import {correspondence,tickMail} from './correspondence.mjs';
      import {crypt} from './route.mjs';
      import {submissions} from './send.mjs';
      let now=${start};Date.now=()=>now;
      export default {async fetch(req,env,ctx){
        const url=new URL(req.url);
        if(url.pathname==='/setup'){
          const box=await req.json(),cipher=await crypt(env,box,'mock-app-password');
          await env.MAIL_DB.prepare("INSERT INTO mail_accounts(id,account,site,provider,purpose,updated,started,sealed) VALUES(?,?,?,?,?,'v1',1,?)")
            .bind(box.id,box.account,box.site,box.provider,box.purpose,cipher).run();
          return Response.json({});
        }
        if(url.pathname==='/tick'){
          now+=60000*Number(url.searchParams.get('add'));
          await tickMail(env,2);
          return Response.json({});
        }
        if(url.pathname==='/submissions')return Response.json(submissions);
        return correspondence(req,url,env,{'Cache-Control':'private, no-store'},bounded,ctx);
      }};`},
    bundle:true,write:false,format:'esm',loader:{'.js':'text','.css':'text','.html':'text'},
    plugins:[{name:'offline',setup(api){
      api.onResolve({filter:/^\.\/send\.mjs$/},()=>({path:'sender',namespace:'mock'}));
      api.onResolve({filter:/^cloudflare:sockets$/},()=>({path:'sockets',namespace:'mock'}));
      api.onLoad({filter:/.*/,namespace:'mock'},({path})=>({contents:path==='sender'?transport:
        "export function connect(){throw Error('No network in test')}"}));
    }}]
  });
  const mf=new Miniflare({host:'127.0.0.1',port:0,script:outputFiles[0].text,modules:true,compatibilityDate:'2026-01-10',
    d1Databases:['MAIL_DB','DB'],d1Persist:false,r2Buckets:['BACKUPS'],r2Persist:false,bindings:{MAIL_MASTER_V1:key},
    outboundService:()=>{throw Error('Network disabled')}});
  const base='https://desk.example.invalid',url='/api/correspondence',origin={origin:base,'x-exportcrm':'1'};
  const tc={site:'orbit',box:crypto.randomUUID()},ta={site:'meadow',box:crypto.randomUUID()};
  const mail={to:['buyer@example.invalid'],cc:['cc@example.invalid'],bcc:['hidden@example.invalid'],
    subject:'产品报价',body:'您好，附件请查收。\nSigned',parent:'<1@buyer.invalid>'};
  const files=[{name:'报价单.csv',bytes:[1,2,3,0,255]},{name:'图纸.dxf',bytes:[4,5,6]}];
  async function call(route,opts={},status=200){
    const r=await mf.dispatchFetch(base+route,opts);
    const body=await r.text();
    assert.ok(!body.includes(key)&&!/mock-app-password|private-server-message|"sealed"/.test(body));
    assert.equal(r.status,status,route+' '+body.slice(0,140));
    if(route.startsWith(url))assert.match(r.headers.get('cache-control'),/no-store/);
    return JSON.parse(body);
  }
  const post=(data,status=200,scope=tc,h=origin)=>call(url,{method:'POST',headers:{...h,'content-type':'application/json'},body:JSON.stringify({...scope,...data})},status);
  const list=(scope=tc,status=200)=>call(url+'?'+new URLSearchParams(scope),{},status);
  const sent=()=>call('/submissions');
  const tick=add=>call('/tick?add='+add);
  async function preview(changes={},attachments=[],status=200,scope=tc,op='preview'){
    const form=new FormData();
    form.set('data',JSON.stringify({...scope,op,mail:{...mail,...changes}}));
    for(const f of attachments)form.append('file',new Blob([new Uint8Array(f.bytes)]),f.name);
    const encoded=new Response(form);
    return call(url,{method:'POST',headers:{...origin,'content-type':encoded.headers.get('content-type')},body:await encoded.arrayBuffer()},status);
  }
  const confirm=(id,status=200,scope=tc)=>post({op:'confirm',id},status,scope);
  try{
    const db=await mf.getD1Database('DB'),boxes=await mf.getD1Database('MAIL_DB'),bucket=await mf.getR2Bucket('BACKUPS');
    for(const [binding,file] of [[db,'../development/schema.sql'],[boxes,'schema.sql']])
      await binding.exec(source(file).trim().replace(/\s+/g,' ').replaceAll('; ',';\n'));
    for(const scope of [tc,ta]){
      const box={id:scope.box,site:scope.site,account:'test@'+scope.site+'.invalid',provider:scope===tc?'tencent':'aliyun',purpose:'customer'};
      await call('/setup',{method:'POST',body:JSON.stringify(box)});
    }
    const row=id=>boxes.prepare('SELECT * FROM mail_outbox WHERE id=?').bind(id).first();
    const keys=async()=> (await bucket.list()).objects.map(o=>o.key);
    await list({...tc,site:'meadow'},400);
    await list({...ta,site:'beacon'},400);
    await call(url+'?site=orbit&site=meadow&box='+tc.box,{},400);
    await post({op:'signature',signature:'x'},403,tc,{'x-exportcrm':'1',origin:'https://other.invalid'});
    await post({op:'signature',signature:'Signed'});
    assert.equal((await list()).signature,'Signed');
    assert.equal((await list(ta)).signature,'');
    const draft=await post({op:'draft',mail:{body:'before'}});
    const updated=await post({op:'draft',mail:{...mail,id:draft.id,changed:draft.changed}});
    assert.equal((await list()).drafts[0].body,mail.body);
    assert.deepEqual(await list({...tc,view:'signature'}),{signature:'Signed'});
    const summary=await list({...tc,view:'drafts'});
    assert.equal(summary.drafts[0].subject,mail.subject);
    assert.equal(summary.drafts[0].body,undefined);
    assert.equal(summary.drafts[0].bcc,undefined);
    const single=await list({...tc,view:'draft',id:draft.id});
    assert.equal(single.signature,'Signed');
    assert.equal(single.item.body,mail.body);
    assert.equal(single.item.changed,updated.changed);
    await list({...ta,view:'draft',id:draft.id},400);
    await list({...tc,view:'detail',id:draft.id},400);
    await list({...tc,view:'invalid'},400);
    await post({op:'draft',mail:{id:draft.id,changed:draft.changed,body:'stale'}},400);
    await post({op:'discard',id:draft.id,changed:draft.changed},400);
    await preview({id:draft.id,changed:draft.changed},[],400);
    await post({op:'draft',mail:{id:draft.id,body:'old-tab'}},400);
    await post({op:'discard',id:draft.id},400);
    await preview({id:draft.id},[],400);
    assert.equal((await list({...tc,view:'draft',id:draft.id})).item.changed,updated.changed);
    await post({op:'discard',id:draft.id},400,ta);
    await confirm(draft.id,400);
    await preview({id:draft.id},[],400,ta);
    await preview({subject:'Hi\r\nBcc: bad'},[],400);
    await preview({cc:[mail.to[0].toUpperCase()]},[],400);
    await preview({to:['bad@-domain.example']},[],400);
    await preview({parent:'<bad@domain@address>'},[],400);
    await preview({},Array(11).fill(files[0]),400);
    const {id}=await preview({id:draft.id,changed:updated.changed},files);
    const duplicate=await preview({id:draft.id,changed:updated.changed,subject:'另一标签页'});
    await list({...tc,view:'detail',id},400);
    assert.deepEqual((await list()).outbox,[]);
    assert.deepEqual(await sent(),[]);
    const [file]=await keys();
    const ciphertext=Buffer.from(await (await bucket.get(file)).arrayBuffer());
    assert.ok(!ciphertext.includes(Buffer.from(files.flatMap(f=>f.bytes))));
    await confirm(id,400,ta);
    assert.deepEqual(await sent(),[]);
    assert.equal((await confirm(id)).status,'accepted');
    await confirm(id,400);
    await confirm(duplicate.id,400);
    const [message]=await sent();
    assert.equal(message.account,'test@orbit.invalid');
    for(const name of Object.keys(mail))assert.deepEqual(message[name],mail[name]);
    assert.deepEqual(message.files,files);
    assert.equal((await sent()).length,1);
    assert.deepEqual(await keys(),[]);
    assert.deepEqual((await list()).drafts,[]);
    assert.equal((await list()).outbox[0].status,'accepted');
    const history=await list({...tc,view:'history'});
    assert.equal(history.outbox[0].status,'accepted');
    assert.equal(history.outbox[0].body,undefined);
    assert.equal(history.outbox[0].bcc,undefined);
    assert.equal(history.outbox[0].files,undefined);
    const detail=await list({...tc,view:'detail',id});
    assert.deepEqual(detail.item.bcc,mail.bcc);
    assert.equal(detail.item.body,mail.body);
    await list({...ta,view:'detail',id},400);
    await list({...tc,view:'draft',id},400);
    console.log('PASS compact compose, history and draft lists; scoped lazy details; stale edits cannot submit or discard');
    assert.deepEqual((await list(ta)).outbox,[]);
    console.log('PASS signatures, draft isolation, explicit single confirmation, encrypted attachment round-trip, Cc/Bcc and reply metadata');

    const due=new Date(start+120000).toISOString();
    const pending=await post({op:'draft',mail});
    const cancel=await preview({id:pending.id,changed:pending.changed,due},files);
    const competing=await preview({id:pending.id,changed:pending.changed});
    assert.equal((await confirm(cancel.id)).status,'scheduled');
    await confirm(competing.id,400);
    await post({op:'cancel',id:cancel.id},400,ta);
    await post({op:'cancel',id:cancel.id});
    assert.equal((await row(cancel.id)).status,'cancelled');
    await post({op:'discard',id:pending.id,changed:pending.changed});
    await confirm(competing.id,400);
    assert.deepEqual(await keys(),[]);
    const later=await preview({due},files);
    await confirm(later.id);
    await tick(1);
    assert.equal((await sent()).length,1);
    await tick(1);await tick(0);
    assert.equal((await sent()).length,2);
    assert.equal((await row(later.id)).status,'accepted');
    assert.deepEqual(await keys(),[]);
    const expired=await preview({},files);
    await tick(11);
    await confirm(expired.id,400);
    assert.deepEqual(await keys(),[]);
    assert.equal((await sent()).length,2);
    console.log('PASS scheduled delivery, cancellation, expiry cleanup and no replay');

    const saveFiles=(changes={},attachments=files,status=200)=>preview({fullDraft:true,...changes},attachments,status,tc,'draft');
    const loadFiles=async d=>{
      const r=await mf.dispatchFetch(base+url,{method:'POST',headers:{...origin,'content-type':'application/json'},
        body:JSON.stringify({...tc,op:'draft-files',id:d.id,changed:d.changed})});
      assert.equal(r.status,200);assert.match(r.headers.get('cache-control'),/no-store/);
      return Array.from(new Uint8Array(await r.arrayBuffer()));
    };
    const full=await saveFiles({due});
    const info=(await list({...tc,view:'draft',id:full.id})).item;
    assert.equal(info.due,due);assert.equal((await row(full.id)).due,0);
    assert.equal(info.files[0].name,files[0].name);
    await confirm(full.id,400);
    await post({op:'draft-files',id:full.id,changed:full.changed},400,ta);
    await post({op:'draft-files',id:full.id,changed:full.changed-1},400);
    await post({op:'draft',mail:{id:full.id,changed:full.changed}},400);
    await preview({id:full.id,changed:full.changed},[],400);
    await tick(0);
    assert.equal((await sent()).length,2);
    assert.deepEqual(await loadFiles(full),files.flatMap(f=>f.bytes));
    const replacement=await saveFiles(full,files.slice(1));
    await saveFiles(full,files,400);
    assert.equal((await keys()).length,1);assert.deepEqual(await loadFiles(replacement),files[1].bytes);
    assert.equal((await list()).drafts.length,1);
    const noFiles=await saveFiles(replacement,[]);
    assert.deepEqual(await keys(),[]);
    const final=await saveFiles(noFiles);
    await post({op:'discard',id:final.id,changed:final.changed});
    assert.deepEqual(await keys(),[]);
    assert.equal((await list()).drafts.length,0);assert.equal((await sent()).length,2);
    console.log('PASS encrypted complete drafts, time without activation, stale edits, replacement and attachment cleanup');

    const future=new Date(start+16*60000).toISOString();
    const revoked=await preview({due:future},files);
    const old=await preview();
    await confirm(revoked.id);
    await boxes.prepare("UPDATE mail_accounts SET updated='v2' WHERE id=?").bind(tc.box).run();
    await confirm(old.id,400);
    await tick(3);
    assert.equal((await row(revoked.id)).status,'failed');
    assert.deepEqual(await keys(),[]);
    const stopped=await preview();
    await db.prepare('INSERT INTO dev_do_not_contact(email,created) VALUES(?,?)').bind(mail.bcc[0].toUpperCase(),'now').run();
    await preview({},[],400);
    assert.equal((await confirm(stopped.id)).status,'failed');
    assert.equal((await sent()).length,2);
    await db.exec('DELETE FROM dev_do_not_contact');
    for(const [subject,status] of [['auth-error','failed'],['refused','failed'],['connection-lost','unknown']]){
      const test=await preview({subject},files);
      assert.equal((await confirm(test.id)).status,status);
      assert.equal((await row(test.id)).status,status);
      await confirm(test.id,400);
      assert.deepEqual(await keys(),[]);
    }
    await tick(30);
    assert.equal((await sent()).length,4);
    const lastDraft=await saveFiles();
    const actual=await preview({...lastDraft,fullDraft:true},files);
    assert.equal((await confirm(actual.id)).status,'accepted');
    assert.deepEqual((await sent()).at(-1).files,files);
    assert.deepEqual(await keys(),[]);
    assert.deepEqual((await list()).drafts,[]);
    await list();
    console.log('PASS credential rotation, stop-list including Bcc, sanitized failures, unknown result never retried');
  }finally{await mf.dispose()}
})().catch(e=>{console.error(e);process.exitCode=1});
