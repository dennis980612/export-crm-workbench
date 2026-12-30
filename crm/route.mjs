import {loadAppearance} from '../settings/store.mjs';
import html from './ui/index.html';
import css from './ui/style.css';
import crmCSS from '../navigation/crm.css';
import js from './ui/app.js';
import reader from '../reader/local.js';
import exportData from './ui/export-data.js';
import exportPDF from './ui/quote-pdf.js';
import exportDialog from './ui/export.js';
import exportBridge from './ui/export-bridge.js';
import {readCRM,saveCRM,importCRM,recycleDeal,recycleRecord} from './model.mjs';
import {parseCRMCSV,exportCRMCSV} from './csv.mjs';
import {mailAnchor} from '../cloudmail/anchor.mjs';

const assets=new Map([
 ['/crm',[html,'text/html']],
 ['/crm-assets/app.js',[js,'text/javascript']],
 ['/crm-assets/reader.js',[reader,'text/javascript']],
 ['/crm-assets/quote-export.js',[[exportData,exportPDF,exportDialog,exportBridge].join(';\n'),'text/javascript']],
 ['/crm-assets/style.css',[crmCSS+'\n'+css,'text/css']]
]);
const validSite=site=>site==='orbit'||site==='meadow';
function invalid(message,status=400){
 throw Object.assign(new Error(message),{publicStatus:status});
}
function siteOf(url){
 const site=url.searchParams.get('site');
 if(!validSite(site)||url.searchParams.getAll('site').length!==1)invalid('请核对品牌。');
 return site;
}
const beijingDate=()=>new Date(Date.now()+8*3600000).toISOString().slice(0,10);
// Return only the labels needed by the switcher. Never send the full CRM snapshot.
async function searchCRM(db,site,query){
 const q=typeof query==='string'?query.trim():'';
 if(!q||q.length>120||q.includes('\0'))invalid('请输入客户、询盘或报价信息，最多 120 个字符。');
 const contact="instr(lower(c.name||' '||c.company||' '||c.email||' '||c.phone),lower(?2))";
 const rows=await db.batch([
   db.prepare(`SELECT c.id,c.name,c.company,c.email,c.phone FROM crm_active_customers c
     WHERE c.site=?1 AND ${contact} ORDER BY c.email=?2 COLLATE NOCASE DESC,c.id DESC LIMIT 7`).bind(site,q),
   db.prepare(`SELECT d.id,d.title,c.name,c.company,
     CASE WHEN instr(lower(o.number),lower(?2)) THEN o.number ELSE
       (SELECT min(r.order_ref) FROM crm_deal_mail_refs r WHERE r.site=d.site AND r.deal_id=d.id
        AND instr(lower(r.order_ref),lower(?2))) END AS ref
     FROM crm_active_deals d JOIN crm_customers c ON c.site=d.site AND c.id=d.customer_id
     LEFT JOIN crm_orders o ON o.site=d.site AND o.deal_id=d.id
     WHERE d.site=?1 AND ('#'||d.id=?2 OR CAST(d.id AS TEXT)=?2 OR instr(lower(d.title),lower(?2)) OR ref IS NOT NULL OR ${contact} OR
       EXISTS(SELECT 1 FROM crm_deal_contacts l JOIN crm_customers c ON c.site=l.site AND c.id=l.customer_id
         WHERE l.site=d.site AND l.deal_id=d.id AND ${contact}))
     ORDER BY lower(ref)=lower(?2) DESC,ref IS NOT NULL DESC,d.id DESC LIMIT 7`).bind(site,q),
   db.prepare(`SELECT q.id,q.number,q.revision,d.title,c.company,c.name FROM crm_visible_quotes q
     JOIN crm_active_deals d ON d.site=q.site AND d.id=q.deal_id
     JOIN crm_customers c ON c.site=d.site AND c.id=d.customer_id
     WHERE q.site=?1 AND (instr(lower(q.number),lower(?2)) OR instr(lower(d.title),lower(?2)) OR ${contact})
     ORDER BY q.number=?2 COLLATE NOCASE DESC,q.id DESC LIMIT 7`).bind(site,q)
 ]);
 return {site,customers:rows[0].results,deals:rows[1].results,quotes:rows[2].results};
}
async function followups(db,site){
 const {results}=await db.prepare(
   "SELECT 'customer' AS target,c.id AS id,c.id AS customer_id,c.name,c.company,'' AS title,r.due,r.next_step "+
   "FROM crm_customer_reminders r JOIN crm_active_customers c ON c.site=r.site AND c.id=r.customer_id WHERE r.site=? AND r.due<>'' "+
   "UNION ALL SELECT 'deal',d.id,d.customer_id,c.name,c.company,d.title,d.due,d.next_step "+
   "FROM crm_active_deals d JOIN crm_customers c ON c.site=d.site AND c.id=d.customer_id "+
   "WHERE d.site=? AND d.due<>'' AND d.stage NOT IN ('won','lost') ORDER BY due,target,id")
   .bind(site,site).all();
 return {site,today:beijingDate(),items:results};
}
function revision(req){
 const raw=req.headers.get('X-CRM-Revision');
 if(!/^(0|[1-9]\d*)$/.test(raw)||!Number.isSafeInteger(+raw))invalid('请刷新客户记录再保存。',409);
 return +raw;
}
// Fetch headers only when the user expands the linked mail section of an inquiry.
async function linkedMail(env,site,id){
 if(!Number.isSafeInteger(id)||id<=0)invalid('请选择有效的询盘。');
 const {results:refs}=await env.CRM.prepare(
   'SELECT r.email,r.mid FROM crm_deal_mail_refs r JOIN crm_active_deals d ON d.site=r.site AND d.id=r.deal_id WHERE r.site=? AND r.deal_id=?')
   .bind(site,id).all();
 if(!refs.length)return {site,id,items:[]};
 const {results}=await env.MAIL_DB.prepare(
   "SELECT h.box,h.folder,h.date,h.subject,a.account,coalesce(nullif(h.mid,''),json_array(h.box,h.folder,h.uid,h.date)) AS ref,h.uid,h.mid,NULL AS record "+
   "FROM mail_headers h JOIN mail_accounts a ON a.id=h.box WHERE a.site=?1 AND ref IN (SELECT value FROM json_each(?2)) "+
   "UNION ALL SELECT o.box,'sent',strftime('%Y-%m-%dT%H:%M:%fZ',o.changed/1000.0,'unixepoch'),json_extract(o.content,'$.subject'),a.account,o.mid,NULL,NULL,o.id "+
   "FROM mail_outbox o JOIN mail_accounts a ON a.id=o.box AND a.site=o.site WHERE o.site=?1 AND o.status='accepted' AND o.mid IN (SELECT value FROM json_each(?2)) ORDER BY date DESC")
   .bind(site,JSON.stringify(refs.map(r=>r.mid))).all();
 const unique=new Map();
 for(const row of results){
   if(!unique.has(row.ref)||unique.get(row.ref).record)unique.set(row.ref,row);
 }
 const items=await Promise.all([...unique.values()].map(async({ref,uid,mid,record,...header})=>
   record?{...header,record}:{...header,open:await mailAnchor(site,header.box,header.folder,uid,mid,header.date)}));
 return {site,id,items};
}
export async function crmRoute(req,url,env,safe,bounded,associatedMail,threadOwner,dealMessages){
 const path=url.pathname,db=env.CRM;
 const route=path.slice('/api/crm'.length);
 const json=(data,status=200)=>Response.json(data,{headers:safe,status});
 try{
   if(assets.has(path)){
     if(!['GET','HEAD'].includes(req.method))invalid('不支持的方式。',405);
     const [text,type]=assets.get(path);
     return new Response(req.method==='HEAD'?null:text,{headers:{...safe,'Content-Type':type+'; charset=utf-8'}});
   }
   if(!db)invalid('云端客户库未配置。',503);
   if(req.method==='GET'){
     const site=siteOf(url);
     if(route==='/linked-mail')return json(await linkedMail(env,site,Number(url.searchParams.get('deal'))));
     if(route==='/followups')return json(await followups(db,site));
     if(!route){
       const [state,mail]=await Promise.all([
         readCRM(db,site,true),
         Promise.resolve().then(()=>associatedMail(site,env)).catch(()=>null)
       ]);
       const ids=new Set(state.deals.map(d=>d.id));
       const mailAvailable=Array.isArray(mail);
       const emails=mailAvailable?mail.filter(e=>e.site===site&&ids.has(e.deal_id)):[];
       return json({...state,site,emails,mailAvailable});
     }
     if(/^\/export\/(customers|deals|contacts|due|logs|quotes|template)$/.test(route)){
       const kind=route.split('/').pop();
       const records=kind==='template'?{}:await readCRM(db,site);
       return new Response(exportCRMCSV(site,kind,records,(await loadAppearance(env.DB)).brands[site]),{headers:{...safe,
         'Content-Type':'text/csv; charset=utf-8','Content-Disposition':'attachment; filename="'+site+'-'+kind+'.csv"'}});
     }
     invalid('未找到客户接口。',404);
   }
   if(req.method!=='POST')invalid('不支持的方式。',405);
   if(req.headers.get('origin')!==url.origin||req.headers.get('x-exportcrm')!=='1')invalid('请从工作台提交。',403);
   const type=req.headers.get('content-type')||'';
   if(route==='/search'){
     const site=siteOf(url);
     if(!type.startsWith('application/json'))invalid('请使用工作台搜索。');
     const input=await bounded(req,1024);
     let q;
     try{q=JSON.parse(new TextDecoder().decode(input))?.query}catch{invalid('无效的搜索内容。')}
     return json(await searchCRM(db,site,q));
   }
   const expected=revision(req);
   if(route==='/import'){
     const site=siteOf(url);
     if(!type.startsWith('multipart/form-data;'))invalid('请选择 CSV 文件。');
     const input=await bounded(req,3*1024*1024+4096);
     let form;
     try{form=await new Response(input,{headers:{'Content-Type':type}}).formData()}catch{invalid('请选择 CSV 文件。')}
     const file=form.get('file');
     if(!file||typeof file.arrayBuffer!=='function'||form.getAll('file').length!==1)invalid('请选择一个 CSV 文件。');
     const bytes=new Uint8Array(await file.arrayBuffer());
     const result=await importCRM(db,site,parseCRMCSV(site,bytes,(await loadAppearance(env.DB)).brands[site]),expected);
     return json({...result,message:'已新增 '+result.customers+' 位客户、'+result.deals+' 个询盘，跳过 '+result.skipped+' 行重复数据。'});
   }
   if(!/^\/(customer|deal|deal-trash|record-trash|log|quote|cost|reminder|followup|supplier)$/.test(route)||!type.startsWith('application/json'))invalid('无效的客户操作。');
   const input=await bounded(req,1024*1024);
   let body;
   try{body=JSON.parse(new TextDecoder().decode(input))}catch{invalid('提交的内容格式不正确。')}
   if(!validSite(body?.site)||Object.hasOwn(body,'mail_id'))invalid('请核对品牌，并从客户登记表关联邮件需求。');
   if(url.searchParams.has('site')&&siteOf(url)!==body.site)invalid('请核对品牌。');
   if(route==='/deal-trash')return json(await recycleDeal(db,body,expected,id=>dealMessages(env,body.site,id)));
   if(route==='/record-trash')return json(await recycleRecord(db,body,expected,ids=>dealMessages(env,body.site,ids)));
   if(route==='/deal'&&body.thread_id!==undefined){
     if(typeof body.thread_id!=='string'||(body.thread_id&&!/^[a-f0-9]{64}$/.test(body.thread_id)))invalid('请在云端核对邮件需求。');
     if(body.thread_id){
       const owner=await threadOwner(env,body.site,body.thread_id);
       if(!owner||!(body.customer_id===owner||Array.isArray(body.contacts)&&body.contacts.some(c=>c?.customer_id===owner)))
         invalid('需求与本单联系人不符，请刷新后核对。',409);
     }
   }
   const result=await saveCRM(db,route.slice(1),body,expected);
   return json({...result,message:'已保存到云端客户库。'});
 }catch(e){
   if([400,404,405,409,403,413,503].includes(e.publicStatus))return json({error:e.message},e.publicStatus);
   if(e instanceof RangeError)return json({error:'提交的内容过大。'},413);
   return json({error:'云端客户库暂时不可用，请先刷新核对结果。'},503);
 }
}

export async function crmOverview(db){
 const data={};
 const today=beijingDate();
 const {results}=await db.prepare(
   "SELECT site,sum(deal) AS active,sum(deal AND due<>'' AND due<=?1) AS due,"+
   "sum(NOT deal AND due<=?1) AS customer_due,sum(due=?1) AS crm_today,sum(due<>'' AND due<?1) AS crm_late "+
   "FROM (SELECT site,due,1 AS deal FROM crm_active_deals WHERE stage NOT IN ('won','lost') "+
   "UNION ALL SELECT r.site,r.due,0 FROM crm_customer_reminders r JOIN crm_active_customers c ON c.site=r.site AND c.id=r.customer_id WHERE r.due<>'') GROUP BY site").bind(today).all();
 for(const site of ['orbit','meadow']){
   data[site]={};
   const row=results.find(r=>r.site===site);
   data[site].active=row?.active||0;
   data[site].due=row?.due||0;
   data[site].customer_due=row?.customer_due||0;
   data[site].crm_today=row?.crm_today||0;
   data[site].crm_late=row?.crm_late||0;
 }
 return data;
}
