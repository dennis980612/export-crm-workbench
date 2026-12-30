// Cloud history uses existing read-only facts only. Never send a document, retrieve a password or open IMAP.
const columns=['email','product','quantity','price','evidence','summary','reason'];
export async function reader(req,url,env,safe,bounded,ctx){
 if(url.pathname!=='/api/quote-read')return null;
 const reply=(value,status=200)=>Response.json(value,{status,headers:{...safe,'Cache-Control':'private, no-store'}});
 const fail=(error,status=400)=>reply({error},status);
 if(req.method!=='POST')return fail('此入口仅支持查询。',405);
 if(req.headers.get('origin')!==url.origin||req.headers.get('x-exportcrm')!=='1'||
    !req.headers.get('content-type')?.startsWith('application/json'))return fail('请从工作台重新进入。',403);
 let params;
 try{params=JSON.parse(new TextDecoder().decode(await bounded(req,4096)));}
 catch{return fail('无法读取查询条件。');}
 const {site,mode,account,folder,days,filter='',page=0}=params||{};
 if(!['orbit','meadow'].includes(site))return fail('请核对业务站点。');
 const db=env.MAIL_DB;
 if(!db)return fail('云端邮箱尚未启用。',503);
 try{
  if(mode==='history-boxes'){
   const {results}=await db.prepare("SELECT account FROM mail_accounts WHERE site=? AND purpose='customer' AND enabled=1 AND started=1 ORDER BY account").bind(site).all();
   return reply({site,accounts:results});
  }
  if(mode!=='history-list'||typeof account!=='string'||!account||account.length>254||!['inbox','sent'].includes(folder)||
    ![7,30,90,180,365].includes(days)||typeof filter!=='string'||filter.length>120||!Number.isSafeInteger(page)||page<0||page>500)
   return fail('请核对邮箱、收发方向、日期和筛选条件。');
  const sql="SELECT h.box,h.uid,h.mid,h.date,h.subject,f.warning,"+
   columns.map(k=>"substr(json_extract(f.facts,'$."+k+"'),1,500) AS "+k).join(',')+
   " FROM mail_facts f JOIN mail_headers h ON h.box=f.box AND h.folder=f.folder AND h.uid=f.uid"+
   " JOIN mail_accounts a ON a.id=f.box AND a.site=f.site"+
   " WHERE f.site=? AND a.account=? AND a.purpose='customer' AND a.enabled=1 AND a.started=1"+
   " AND f.folder=? AND h.date>=? AND f.warning<>'邮件长度与原件不符，未识别。'"+
   " AND NOT EXISTS(SELECT 1 FROM mail_trash t WHERE t.site=f.site AND t.box=f.box AND t.folder=f.folder AND t.uid=f.uid)"+
   " AND json_extract(f.facts,'$.stage') NOT IN ('spam','editor','supplier','excluded')"+
   " AND (json_extract(f.facts,'$.price')<>'' OR json_extract(f.facts,'$.stage')='quoted'"+
   " OR lower(h.subject) LIKE '%quot%' OR lower(h.subject) LIKE '%price%' OR h.subject LIKE '%报价%'"+
   " OR instr(f.warning,'附件')>0 OR instr(f.warning,'PDF')>0 OR instr(f.warning,'MiB')>0)"+
   " AND instr(lower(h.subject||' '||coalesce(json_extract(f.facts,'$.email'),'')||' '||coalesce(json_extract(f.facts,'$.product'),'')),lower(?))>0"+
   " ORDER BY h.date DESC,h.uid DESC LIMIT 21 OFFSET ?";
  const {results}=await db.prepare(sql).bind(site,account,folder,new Date(Date.now()-days*86400000).toISOString(),filter.trim(),20*page).all();
  const rows=await Promise.all(results.slice(0,20).map(async({uid,mid,email,...facts})=>{
   const bytes=new TextEncoder().encode(JSON.stringify([site,account,folder,uid,mid,facts.date]));
   const id=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)).slice(0,12),b=>b.toString(16).padStart(2,'0')).join('');
   return {...facts,uid,mid,peer:email||'',site,folder,account,fingerprint:'qm-'+site+'-'+id};
  }));
  return reply({site,account,folder,rows,more:results.length>20});
 }catch{return fail('无法读取已识别线索，请检查云端客户登记表后重试。',503);}
}
