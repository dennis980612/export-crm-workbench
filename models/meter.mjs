export const DAY=86400000,LIMIT=10000,CAP=9500;
export const models=[
  {id:'clairic-flash',name:'Clairic Flash',rate:9091},
  {id:'clairic',name:'Clairic',rate:21818},
  {id:'gemma-4-26b-a4b-it',name:'Gemma 4 · 26B',rate:9091,outRate:27273,path:'@cf/google/gemma-4-26b-a4b-it'},
  {id:'gemma-sea-lion-v4-27b-it',name:'SEA-LION · 27B',rate:31876,outRate:50488,path:'@cf/aisingapore/gemma-sea-lion-v4-27b-it'}
];
export const today=now=>Math.floor(now/DAY);
const MAX_AGE=300000;
const ledger="(SELECT day,model,tokens,0 AS output,tokens*rate AS cost,held*rate AS held,kind,created,created AS settled FROM ai_usage UNION ALL "+
 "SELECT day,model,tokens,output,cost,held,kind,created,settled FROM ai_calls)";
export const canRun="EXISTS(SELECT 1 FROM ai_settings c JOIN ai_models m ON m.model=c.active JOIN ai_policy p ON p.id=c.id "+
  "WHERE c.id=1 AND c.paused=0 AND c.checked_at>unixepoch()*1000-604800000 AND m.blocked='' AND m.pricing='' "+
  "AND p.halt_day<>unixepoch()/86400 AND c.analytics_at/86400000=unixepoch()/86400 AND c.analytics_at>unixepoch()*1000-300000)";
export function priceCheck(markdown){
  const rows=markdown.split('\n').filter(l=>l.startsWith('|'));
  const paid=markdown.split('\n').find(l=>/some models require a paid billing method/i.test(l));
  if(!paid||!rows.some(l=>/Workers Free/i.test(l)&&/10,000 Neurons per day/i.test(l))||
    !rows.some(l=>l.includes('@cf/')&&l.includes('neurons per M input tokens')))return null;
  return models.map(({id,rate,outRate=0,path})=>{
    const full=path||'@cf/cloudflare/'+id;
    const row=rows.find(l=>l.split('|')[1]?.trim().replaceAll('\x60','')===full);
    if(paid.includes('\x60'+full+'\x60'))return '官方已列为需要付费方式的模型。';
    if(!row)return '官方定价表未列出此模型。';
    const value=row.replaceAll(',','').match(/\b(\d+) neurons per M input tokens/i);
    const output=row.replaceAll(',','').match(/\b(\d+) neurons per M output tokens/i);
    return Number(value?.[1])===rate&&Number(output?.[1]||0)===outRate?'':'官方计费标准已变化，请先核实。';
  });
}
export async function refreshPrices(db,age=DAY){
  const now=Date.now(),last=(await db.prepare('SELECT checked_at FROM ai_settings WHERE id=1').first()).checked_at;
  if(last>now-age)return;
  try{
    const response=await fetch('https://developers.cloudflare.com/workers-ai/platform/pricing/index.md',{
      headers:{Accept:'text/markdown'},signal:AbortSignal.timeout(5000),redirect:'error'});
    if(!response.ok)return;
    const issues=priceCheck(await response.text());
    if(!issues)return;
    await db.batch([...models.map((m,i)=>db.prepare("UPDATE ai_models SET pricing=?1,valid_until=CASE WHEN ?1='' THEN valid_until ELSE 0 END WHERE model=?2").bind(issues[i],m.id)),
      db.prepare('UPDATE ai_settings SET checked_at=? WHERE id=1').bind(now)]);
  }catch{/* An outage preserves the last check. Prices expire after seven days. */}
}

export async function refreshAnalytics(env,age=60000){
  if(!env.ANALYTICS_SQL)return;
  const db=env.MAIL_DB,now=Date.now();
  const {analytics_at:stamp}=await db.prepare('SELECT analytics_at FROM ai_settings WHERE id=1').first();
  if(stamp>now-age&&today(stamp)===today(now))return;
  try{
    const start=new Date((today(now)-29)*DAY).toISOString();
    const r=await env.ANALYTICS_SQL.query({
      query:'SELECT toDate(timestamp) AS dt, SUM(neurons) AS used FROM events.aiInference WHERE timestamp >= $start GROUP BY dt ORDER BY dt DESC LIMIT 31',
      params:{start}
    });
    if(!Array.isArray(r.data)||r.data.some(x=>!/^\d{4}-\d\d-\d\d$/.test(x.dt)||x.used==null||!Number.isFinite(+x.used)||+x.used<0))return;
    const rows=r.data.map(x=>[today(Date.parse(x.dt)),Number(x.used)]);
    const used=new Map(rows).get(today(now))||0;
    await db.batch([
      db.prepare('UPDATE ai_settings SET analytics_at=?1,analytics=?2 WHERE id=1 AND analytics_at<?1')
        .bind(now,JSON.stringify(rows)),
      db.prepare('UPDATE ai_policy SET halt_day=? WHERE id=1 AND ?>=? AND halt_day<?')
        .bind(today(now),used,CAP,today(now))
    ]);
  }catch{/* If the cached report expires, no model can reserve more quota. */}
}
export async function refreshModels(env){
  if(!env.AI)return;
  const now=Date.now();
  await Promise.all([refreshAnalytics(env,180000),refreshPrices(env.MAIL_DB)]);
  if(Math.floor(now/60000)%1440===6)await env.MAIL_DB.batch(['ai_usage','ai_calls'].map(t=>env.MAIL_DB.prepare('DELETE FROM '+t+' WHERE day<?').bind(today(now)-30)));
}

export async function snapshot(env,message=''){
  const now=Date.now(),day=today(now);
  const [settings,catalog,records,queue]=await env.MAIL_DB.batch([
    env.MAIL_DB.prepare('SELECT c.*,p.chat,p.chat_paused,p.halt_day FROM ai_settings c JOIN ai_policy p ON p.id=c.id WHERE c.id=1'),
    env.MAIL_DB.prepare('SELECT * FROM ai_models'),
    env.MAIL_DB.prepare("SELECT day,model,SUM(cost+held) AS used,SUM(held) reserved,SUM(tokens) tokens,SUM(output) output,"+
      "SUM(kind<>'legacy') calls,SUM(kind='test') tests,MAX(kind='legacy') legacy,MAX(created) last "+
      "FROM "+ledger+" WHERE day BETWEEN ? AND ? GROUP BY day,model ORDER BY day DESC").bind(day-29,day),
    env.MAIL_DB.prepare('SELECT resume FROM mail_ocr_meter WHERE id=1')
  ]);
  const c=settings.results[0],account=new Map(JSON.parse(c.analytics)),accountAt=c.analytics_at||null;
  const history=Array.from({length:30},(_,i)=>{
    const d=day-i,rows=records.results.filter(r=>r.day===d);
    const items=rows.map(r=>({model:r.model,tokens:r.tokens,output:r.output,calls:r.calls,tests:r.tests,used:r.used/1e6,held:r.reserved/1e6}));
    const available=accountAt&&d<=today(accountAt)&&d>today(accountAt)-30&&(i||now-accountAt<MAX_AGE);
    return {day:new Date(d*DAY).toISOString().slice(0,10),tracked:d>=c.since_day||!!rows.length,
      legacy:rows.some(r=>r.legacy),items,used:rows.reduce((n,r)=>n+r.used,0)/1e6,held:rows.reduce((n,r)=>n+r.reserved,0)/1e6,
      accountUsed:available?(account.get(d)??0):null};
  });
  const hit=c.halt_day===day||Math.max(history[0].used-history[0].held,history[0].accountUsed||0)>=CAP;
  const stale=history[0].accountUsed===null;
  const unavailable=!env.AI?'缺少云端 AI 绑定。':c.checked_at<=now-7*DAY?'免费政策已超过 7 天未能核实。':
    hit?'已达 95% 保护线，所有 AI 调用已停止，北京时间 08:00 重置。':stale?'账号额度暂不可核实，已停止新调用，稍后自动重试。':'';
  const list=models.map(m=>{
    const state=catalog.results.find(x=>x.model===m.id);
    const reason=unavailable||state.pricing;
    return {...m,enabled:!reason&&state.checking<=now,issue:state.pricing||state.blocked||state.issue,
      testedAt:state.tested,validUntil:state.valid_until,lastUsed:records.results.find(r=>r.model===m.id)?.last||0};
  });
  const block=id=>{
    const active=catalog.results.find(m=>m.model===id);
    return unavailable||active?.pricing||active?.blocked||(active?'':'当前模型已停用。');
  };
  return {now,resetAt:(day+1)*DAY,active:c.active,revision:c.revision,paused:!!c.paused,
    chat:c.chat,chatPaused:!!c.chat_paused,chatBlocked:block(c.chat),blocked:block(c.active),hit,stale,
    resumeAt:queue.results[0].resume,limit:LIMIT,cap:CAP,models:list,history,accountAt,priceAt:c.checked_at,message};
}

// Hold the maximum charge before calling any binding. Use integer micro-Neurons;
// a single atomic INSERT covers concurrent tabs, tests and background jobs.
export async function infer(env,input,{lease='',model='',checking=0,manual=false,text=false,expected,triage=false}={}){
  const db=env.MAIL_DB,test=!!model;
  if(!env.AI||!env.ANALYTICS_SQL)return {stopped:true,offline:true};
  await refreshAnalytics(env);
  const now=Date.now(),day=today(now);
  const c=await db.prepare('SELECT c.active,p.chat,c.analytics_at,c.analytics,p.halt_day FROM ai_settings c JOIN ai_policy p ON p.id=c.id WHERE c.id=1').first();
  if(c.halt_day===day)return {limit:true};
  if(c.analytics_at<=now-MAX_AGE||today(c.analytics_at)!==day)return {stopped:true,offline:true};
  const m=models.find(x=>x.id===(test?model:text?c.chat:c.active));
  if(!m||!!m.outRate!==text||expected&&expected!==m.id)return {stopped:true};
  const account=Math.ceil((new Map(JSON.parse(c.analytics)).get(day)||0)*1e6);
  const id=(triage?'triage:':'')+crypto.randomUUID();
  const maxIn=text?new TextEncoder().encode(JSON.stringify(input.messages)).length+2048:65536;
  const planned=maxIn*m.rate+(text?input.max_tokens*m.outRate:0);
  if(!Number.isSafeInteger(planned)||planned<=0)return {stopped:true};
  const allowed=test?'m.checking=?10 AND m.checking>?8':
    text?"p.chat=m.model AND p.chat_paused=0 AND m.blocked='' AND ?10=''":
    "c.active=m.model AND c.paused=0 AND m.blocked='' AND "+(manual?"?10=''":"b.lease=?10 AND b.expires>?8 AND b.resume<=?8");
  // Account totals include older desk calls. Add reservations and charges settled
  // since the snapshot, and never use less than the full local daily counter.
  const sql="INSERT INTO ai_calls(id,day,model,held,kind,created) SELECT ?1,?2,?3,?4,?5,?8 "+
    "FROM ai_settings c JOIN ai_models m ON m.model=?3 JOIN ai_policy p ON p.id=c.id JOIN mail_ocr_meter b ON b.id=1 "+
    "WHERE c.id=1 AND m.pricing='' AND c.checked_at>?8-604800000 AND p.halt_day<>?2 AND "+allowed+
    " AND c.analytics_at=?6 AND ?4+(SELECT coalesce(SUM(held),0)+max(coalesce(SUM(cost),0),"+
    "?9+coalesce(SUM(CASE WHEN settled>=?6 THEN cost ELSE 0 END),0)) FROM "+ledger+" WHERE day=?2)<=?7"+
    (triage?" AND ?4+(SELECT coalesce(SUM(cost+held),0) FROM ai_calls WHERE day=?2 AND id LIKE 'triage:%')<=3500*1000000":"");
  const reservation=await db.prepare(sql).bind(id,day,m.id,planned,test?'test':text?'chat':manual?'upload':'ocr',
    c.analytics_at,CAP*1e6,now,account,test?checking:lease).run();
  if(!reservation.meta.changes){
    const s=await snapshot(env);
    if(s.hit)return {limit:true};
    if(s.accountAt!==c.analytics_at||s.stale||!test&&(text?s.chat!==m.id||s.chatPaused||s.chatBlocked:s.active!==m.id||s.paused||s.blocked))
      return {stopped:true};
    return {limit:true};
  }
  try{
    const result=await env.AI.run(m.path||'@cf/cloudflare/'+m.id,text?input:{...input,model:m.id});
    const u=result?.usage,tokens=u?.input_tokens??u?.prompt_tokens,output=text?(u?.output_tokens??u?.completion_tokens):0;
    if(Number.isSafeInteger(tokens)&&tokens>0&&Number.isSafeInteger(output)&&output>=0){
      const cost=Math.max(tokens*m.rate+output*(m.outRate||0),Number.isFinite(u.neurons)?Math.ceil(u.neurons*1e6):0);
      await db.batch([
        db.prepare('UPDATE ai_calls SET tokens=?,output=?,cost=?,held=0,settled=? WHERE id=?').bind(tokens,output,cost,Date.now(),id),
        db.prepare('UPDATE ai_policy SET halt_day=?1 WHERE halt_day<?1 AND (SELECT SUM(cost) FROM '+ledger+' WHERE day=?1)>=?2').bind(day,CAP*1e6)
      ]);
    }
    return {result,model:m.id};
  }catch(e){
    const reason=String(e?.message||'')+' '+String(e?.code||'')+' '+String(e?.status||'');
    const release=db.prepare('UPDATE ai_calls SET held=0 WHERE id=?').bind(id);
    if(/\b(?:429|3036)\b|neuron|daily limit/i.test(reason)){
      await db.batch([release,db.prepare('UPDATE mail_ocr_meter SET resume=? WHERE id=1').bind((day+1)*DAY+60000),
        db.prepare('UPDATE ai_policy SET halt_day=? WHERE halt_day<?').bind(day,day)]);
      return {limit:true};
    }
    if(/\b(?:403|404|410|5035|7003)\b|model.{0,90}(?:not found|not available|deprecat|decommission|retired)|paid plan|billing method/i.test(reason)){
      const detail='模型不可用或需要付费权限。';
      await db.batch([db.prepare("UPDATE ai_models SET blocked=?,valid_until=0 WHERE model=?").bind(detail,m.id),release]);
      return {stopped:true};
    }
    if(/encrypted|too large|too many pages|exceed.*context|unsupported (?:document|image)/i.test(reason))return {unsupported:true};
    throw Error('模型调用暂时失败。');
  }
}
