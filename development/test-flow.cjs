// Isolated D1, frozen clock and synthetic TLS peers. Never open a network connection.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {build}=require('esbuild'),{Miniflare}=require('miniflare');
const source=name=>fs.readFileSync(path.join(__dirname,name),'utf8');
const tc='orbit',ta='meadow',account='dev@orbit.example.invalid',base='https://fixture.invalid';
const start='2030-01-02T09:00',when=Date.parse(start+':00+08:00');
const mock=String.raw`
export const events=[];
export let mode='';
export function set(m){mode=m;}
export function connect({hostname,port},{secureTransport}){
  if(secureTransport!=='on'||!['imap.exmail.qq.com','smtp.exmail.qq.com'].includes(hostname))throw Error('unexpected host');
  events.push(port===993?'imap':'smtp');
  let c,step=0;
  const emit=s=>c.enqueue(new TextEncoder().encode(s+'\r\n'));
  const readable=new ReadableStream({start(ctrl){c=ctrl;emit(port===993?'* OK ready':'220 ready')}});
  const writable=new WritableStream({write(data){
    const s=new TextDecoder().decode(data).slice(0,-2);
    if(port===993){
      const [tag,command]=s.split(/ (.*)/);
      if(command.startsWith('UID SEARCH ')){
        events.push(command);
        if(mode==='broken')return emit(tag+' NO provider-private');
        const found=mode==='reply'&&command.includes('References')||
          ['similar','exact','missing'].includes(mode)&&command.includes('FROM ')||
          mode==='similar'&&command.includes('TO ');
        emit('* SEARCH'+(found?' 5':''));
      }else if(command.startsWith('UID FETCH 5 ')){
        if(mode!=='missing'){
          const fields=command.includes('FROM')?'FROM REPLY-TO X-FAILED-RECIPIENTS':'TO CC';
          const addr=mode==='exact'?'Sales':'International-Sales';
          const header=fields.split(' ')[0]+': Example\r\n <'+addr+'@example.invalid>\r\n\r\n';
          emit('* 5 FETCH (UID 5 BODY[HEADER.FIELDS ('+fields+')] {'+header.length+'}\r\n'+header+')');
        }
      }else if(!/^(LOGIN |EXAMINE )/.test(command))throw Error('unexpected IMAP command');
      emit(tag+' OK');return;
    }
    const codes=[250,334,334,235,250,250,354,250];
    if(step===0)emit('250-AUTH LOGIN');
    if(step===7){
      if(!s.includes('Message-ID: ')||!s.endsWith('\r\n.'))throw Error('bad message');
      events.push(s.includes('In-Reply-To: ')?'follow':'initial');
      if(mode==='unknown'){c.close();return;}
    }
    emit(codes[step++]+' ok');
  }});
  return {readable,writable,opened:Promise.resolve(),closed:Promise.resolve(),close:async()=>{}};
}`;

async function fixture(){
  const core=source('../core/private.mjs');
  const code=core.slice(core.indexOf('async function bounded('),core.indexOf('const redirect='))+`
   import {development,runCampaigns} from './route.mjs';
   import {crypt} from '../cloudmail/route.mjs';
   import {events,set} from 'cloudflare:sockets';
   let now=${when-3600000};Date.now=()=>now;
   export default {async fetch(req,env,ctx){
     const url=new URL(req.url);
     if(url.pathname==='/box'){
       const box=await req.json(),sealed=await crypt(env,box,'dummy-test-only');
       await env.MAIL_DB.prepare("INSERT INTO mail_accounts(id,site,account,provider,purpose,sealed,started,updated,last_sync) VALUES(?,?,?,?,?,?,1,'v1','synced')")
         .bind(box.id,box.site,box.account,box.provider,box.purpose,sealed).run();
       return Response.json({});
     }
     if(url.pathname==='/tick'){
       const input=await req.json();now=input.now;set(input.mode);
       await runCampaigns(env,ctx);return Response.json(events);
     }
     return await development(req,url,env,{'Cache-Control':'no-store'},bounded,ctx)||new Response(null,{status:404});
   }}`;
  const result=await build({stdin:{contents:code,resolveDir:__dirname},format:'esm',bundle:true,write:false,
   loader:{'.js':'text','.css':'text','.html':'text'},plugins:[{name:'offline',setup(api){
     api.onResolve({filter:/^cloudflare:sockets$/},()=>({path:'mock',namespace:'offline'}));
     api.onLoad({filter:/.*/,namespace:'offline'},()=>({contents:mock}));
   }}]});
  const mf=new Miniflare({host:'127.0.0.1',port:0,modules:true,script:result.outputFiles[0].text,compatibilityDate:'2026-01-10',
    d1Databases:['DB','MAIL_DB'],d1Persist:false,bindings:{MAIL_MASTER_V1:crypto.randomBytes(32).toString('base64')},
    outboundService:()=>{throw Error('offline')}});
  const db=await mf.getD1Database('DB'),mail=await mf.getD1Database('MAIL_DB');
  for(const [d,name] of [[mail,'../cloudmail/schema.sql'],[db,'../business/schema.sql'],[db,'schema.sql'],[db,'schema.sql']]){
    await d.exec(source(name).trim().replace(/\s+/g,' ').replaceAll('; ',';\n'));
  }
  async function call(p,data,status=200,headers={}){
    const r=await mf.dispatchFetch(base+p,data?{method:'POST',headers:{Origin:base,'Content-Type':'application/json','X-ExportCRM':'1',...headers},body:JSON.stringify(data)}:{});
    const text=await r.text();
    assert.doesNotMatch(text,/dummy-test-only|provider-private|sealed/);
    assert.equal(r.status,status,p+' '+text.slice(0,130));
    return JSON.parse(text);
  }
  return {db,mail,mf,call};
}
module.exports=fixture;
if(require.main===module)(async()=>{
 const {db,mail,mf,call}=await fixture();
 const get=(resource,brand=tc)=>call('/api/'+resource+'?site='+brand);
 const post=(op,data,status)=>call('/api/'+op,{site:tc,...data},status);
 const tick=(now,mode='')=>call('/tick',{now,mode});
 const add=(id,purpose,email=account,brand=tc)=>call('/box',{id,site:brand,account:email,provider:'tencent',purpose});
 const draft={site:tc,account:'',subject:'Hello {{company}}',body:'Hello {{email}}',follow_days:2,follow_subject:'Follow up',follow_body:'More info',
   recipients:'Email,Company\na@buyer.example,First\nb@buyer.example,Second\nc@buyer.example,Third',start,end:'18:00',interval:1,interval_max:3,batch_size:2,limit:2};
 const preview=(p,status)=>post('campaigns/preview',p,status);
 const schedule=(p,status)=>post('campaigns/schedule',p,status);
 try{
  const list={site:tc,text:'序号,公司名称,国家,官网,联系方式\r\n1,"Acme, Ltd",US,a.example,"电话 001 | A@buyer.example"\n2,B,DE,b.example,b@buyer.example;info@b.example\n3,C,JP,c.example,A@buyer.example\n4,D,FR,d.example,https://a.example/x@y.org',segment:'Group',keep_details:true};
  const proposed=await post('prospects/preview',list);
  assert.equal(proposed.rows.length,1);assert.equal(proposed.rows[0].company,'Acme, Ltd');assert.match(proposed.rows[0].note,/国家：US/);
  assert.deepEqual(proposed.issues.map(r=>r.kind),['multiple','duplicate','invalid']);
  const corrected={...list,choices:{3:'b@buyer.example'}};
  const ready=await post('prospects/preview',corrected);
  assert.equal(ready.rows.length,2);
  const commit={...corrected,token:ready.token,confirmed:true};
  await post('prospects/import',{...commit,confirmed:false},400);
  await post('prospects/import',{...commit,site:ta},409);
  await post('prospects/import',{...commit,segment:'other'},409);
  assert.equal((await get('prospects')).rows.length,0);
  assert.equal((await post('prospects/import',commit)).count,2);
  await post('prospects/import',commit,409);
  assert.equal((await get('prospects',ta)).rows.length,0);
  const [person]=(await get('prospects')).rows;
  await post('prospects/update',{...person,segment:'Updated'});
  await post('prospects/update',person,409);
  await post('prospects/selected',{ids:[person.id],site:ta},409);
  assert.match((await post('prospects/selected',{ids:[person.id]})).text,/b@buyer/);
  const raw={text:'Field\tCompany\tUnknown\ninfo@x.example\tB\t2026',mapping:{header:true,email:0,company:1}};
  assert.equal((await post('prospects/preview',raw)).rows[0].company,'B');
  assert.equal((await post('prospects/columns',raw)).suggested.email,0);
  await call('/api/prospects/preview',list,403,{Origin:'https://other.invalid'});
  await call('/api/prospects?site=beacon',null,400);
  await post('campaigns/draft',{...draft,revision:0});
  await post('campaigns/draft',{...draft,revision:0},409);
  const template=await post('mail-templates/create',{...draft,name:'Hello'});
  assert.equal((await get('mail-templates')).templates[0].id,template.id);
  await post('mail-templates/delete',{site:ta,id:template.id,revision:0,confirmed:true},409);
  assert.equal((await get('campaigns')).draft.body,draft.body);
  const blank=await preview(draft);
  assert.equal(blank.rows.length,2);assert.equal(blank.deferred,1);
  await schedule({...draft,confirmed:true,token:blank.token,confirm_follow:true},400);
  for(const [id,address,subject] of [[1,'past@legacy.example','RFQ'],[2,'stopped@legacy.example','Unsubscribe']]){
    await db.prepare("INSERT INTO biz_letters VALUES(?,'meadow','old@meadow.example.invalid','inbox','epoch',?,?,'thread','now',?,?,'demo',?,'',0,12,'other',0)")
      .bind(id,id,'<test'+id+'>',subject,address,address).run();
  }
  const history={...draft,subject:'Test',recipients:'past@legacy.example\nstopped@legacy.example'};
  assert.equal((await preview({...history,site:ta})).rows.length,0);
  assert.deepEqual((await preview(history)).rows.map(r=>r.email),['past@legacy.example']);
  await schedule({...draft,confirmed:true,token:blank.token,confirm_follow:true},409);
  await add('edit','editor','edit@orbit.example.invalid');await add('inquiry','customer','sales@orbit.example.invalid');
  for(const email of ['edit@orbit.example.invalid','sales@orbit.example.invalid'])await preview({...draft,account:email},409);
  assert.deepEqual((await get('campaigns')).accounts,[]);
  assert.deepEqual(await tick(when-600000),[]);
  console.log('PASS cloud CSV, arbitrary mapping, multiple addresses, template/draft isolation and no implicit schedule');
  await add('box','prospect');
  const plan={...draft,account};
  await preview({...plan,site:ta},409);
  const proposedPlan=await preview(plan);
  assert.ok(proposedPlan.rows.every(r=>[60,120,180].includes(r.delay_seconds)));
  const confirmed={...plan,token:proposedPlan.token,confirmed:true,confirm_follow:true};
  for(const key of ['confirm_follow','confirmed'])await schedule({...confirmed,[key]:false},400);
  await schedule({...confirmed,enable:true},400);
  await schedule({...confirmed,body:'different'},409);
  const {id}=await schedule(confirmed);
  await schedule(confirmed,409);
  assert.equal((await get('campaigns')).batches[0].state,'pending');
  assert.deepEqual(await tick(when-300000),[]);
  const activate=id=>({id,action:'activate',count:2,confirm_follow:true,confirmed:true,enable:true});
  for(const key of ['confirm_follow','confirmed','enable'])await post('campaigns/action',{...activate(id),[key]:false},400);
  await post('campaigns/action',{...activate(id),count:1},409);
  await post('campaigns/action',{...activate(id),site:ta},409);
  await post('campaigns/action',activate(id));
  await post('campaigns/action',{site:ta,id,action:'pause'},409);
  await post('campaigns/action',{id,action:'pause'});
  assert.deepEqual(await tick(when),[]);
  await post('campaigns/action',{id,action:'resume'},400);
  await post('campaigns/action',{id,action:'resume',confirmed:true});
  await Promise.all([tick(when),tick(when)]);
  const sent=await tick(when+1000);
  assert.equal(sent.filter(s=>s==='initial').length,1,JSON.stringify((await get('campaigns')).batches));
  const latest=await tick(when+180000);
  assert.equal(latest.filter(s=>s==='initial').length,2);
  const batch=(await get('campaigns')).batches[0];
  assert.equal(batch.rows.length,4);
  assert.deepEqual(batch.rows.slice(0,2).map(r=>r.due),proposedPlan.rows.map(r=>r.due));
  assert.equal(batch.rows.filter(r=>r.follow).length,2);
  const later=when+2*86400000+3600000;
  const replied=await tick(later,'reply');assert.ok(!replied.includes('follow'));
  const followed=await tick(later+180000);assert.equal(followed.filter(s=>s==='follow').length,1);
  assert.equal((await get('campaigns')).batches[0].state,'done');
  assert.deepEqual(await tick(later+360000),followed);
  console.log('PASS independent approval, replay prevention, handoff, clock, random spacing and no second message on reply');
  async function another(n){
    const p={...plan,start:'2030-01-'+String(n).padStart(2,'0')+'T09:00',recipients:'email,company\nnew'+n+'@buyer.example,Other'};
    const {token}=await preview(p);
    const created=await schedule({...p,token,confirmed:true,confirm_follow:true});
    await post('campaigns/action',{...activate(created.id),count:1});
    return created;
  }
  const campaign=await another(5);
  await tick(when+3*86400000,'broken');
  assert.equal((await get('campaigns')).batches[0].state,'paused');
  await post('campaigns/action',{id:campaign.id,action:'resume',confirmed:true});
  await tick(when+3*86400000+60000,'unknown');
  assert.equal((await get('campaigns')).batches[0].rows[0].state,'unknown');
  await post('campaigns/action',{id:campaign.id,action:'resume',confirmed:true},409);
  await post('campaigns/action',{id:campaign.id,action:'cancel'});
  await another(6);
  await post('campaigns/action',{action:'block',email:'new6@buyer.example',site:ta});
  assert.equal((await get('campaigns')).batches[0].rows[0].state,'skipped');
  const stop=await another(7);
  await mail.prepare("INSERT INTO mail_headers VALUES('box','inbox',1,'2030-01-07T00:00:00Z','Unsubscribe','Other <new7@buyer.example>',?,'<fake>',1)").bind(account).run();
  await tick(when+5*86400000);
  const stopped=await get('campaigns');
  assert.equal(stopped.batches.find(r=>r.id===stop.id).rows[0].state,'skipped');
  assert.ok(stopped.stops.some(r=>r.email==='new7@buyer.example'));
  assert.ok((await get('campaigns',ta)).stops.some(r=>r.email==='new7@buyer.example'));
  const manual=await another(8);
  const sentFirst=await tick(when+6*86400000);
  const parent=await db.prepare("SELECT mid FROM dev_deliveries WHERE campaign=? AND state='sent'").bind(manual.id).first();
  await mail.prepare("INSERT INTO mail_headers VALUES('box','sent',21,'2030-01-08T01:00:00Z','Hello',?,'new8@buyer.example',?,1)").bind(account,parent.mid).run();
  await db.prepare("INSERT INTO biz_changes(site,account,thread,previous,anchor,action,fields,at) VALUES('orbit',?,'manual',0,'cloud:box:sent::21','followed','{}','now')").bind(account).run();
  assert.deepEqual(await tick(when+8*86400000),sentFirst);
  assert.equal((await get('campaigns')).batches[0].rows[1].state,'skipped');
  console.log('PASS brand-specific history, global legacy opt-out and manual follow-up override');
  const background=await another(11);
  await mail.prepare("INSERT INTO mail_outbox(id,box,site,version,mid,content,created,changed,status) VALUES('test-direct','box','orbit','v1','<manual@desk>',?,1,2,'accepted')")
    .bind(JSON.stringify({to:['one@example.invalid'],bcc:['new11@buyer.example']})).run();
  assert.deepEqual(await tick(when+9*86400000),sentFirst);
  assert.equal((await get('campaigns')).batches.find(b=>b.id===background.id).rows[0].state,'skipped');
  console.log('PASS prior individual email prevents an automated duplicate before IMAP sync');
  await another(12);
  await mail.prepare("UPDATE mail_accounts SET held_until=? WHERE id='box'").bind(when+10*86400000+1000).run();
  await tick(when+10*86400000);
  assert.equal((await get('campaigns')).batches[0].state,'active');
  await mail.prepare("UPDATE mail_accounts SET purpose='editor' WHERE id='box'").run();
  const events=await tick(when+10*86400000+60000);
  assert.equal((await get('campaigns')).batches[0].state,'paused');
  await db.prepare("UPDATE dev_campaigns SET state='active',approved=0").run();
  assert.deepEqual(await tick(when+11*86400000),events);
  console.log('PASS opt-outs, uncertain SMTP outcomes, stale identity, unapproved history, no real network');
 }finally{await mf.dispose()}
 for(const site of [tc,ta]){
  for(const mode of ['similar','exact','missing','new-history']){
   const {mail,call,mf}=await fixture();
   try{
    const account='demo@'+site+'.example.invalid',other='international-sales@example.invalid';
    await call('/box',{id:'test',site,account,provider:'tencent',purpose:'prospect'});
    const incoming=async(uid,email)=>mail.prepare("INSERT INTO mail_headers VALUES('test','inbox',?,'2030-01-01','Inquiry',?,?,?,0)")
      .bind(uid,email,account,'<test'+uid+'@example.invalid>').run();
    await incoming(1,'Team <'+other+'>');
    const data={...draft,site,account,recipients:'email,company\n'+other+',One\nsales@example.invalid,Two'};
    const preview=await call('/api/campaigns/preview',data);
    assert.deepEqual(preview.rows.map(r=>r.email),['sales@example.invalid']);
    const {id}=await call('/api/campaigns/schedule',{...data,token:preview.token,confirmed:true,confirm_follow:true});
    await call('/api/campaigns/action',{site,id,action:'activate',count:1,confirmed:true,confirm_follow:true,enable:true});
    if(mode==='new-history')await incoming(2,'Buyer <Sales@EXAMPLE.INVALID>');
    const events=await call('/tick',{now:when,mode});
    const batch=(await call('/api/campaigns?site='+site)).batches[0];
    assert.equal(events.includes('initial'),mode==='similar');
    if(mode==='missing')assert.equal(batch.state,'paused');
    else assert.equal(batch.rows[0].state,mode==='similar'?'sent':'skipped');
   }finally{await mf.dispose()}
  }
 }
 console.log('PASS both brands, exact address history, similar IMAP matches, unavailable headers pause');
})().catch(e=>{console.error(e.stack.slice(0,1300));process.exitCode=1});
