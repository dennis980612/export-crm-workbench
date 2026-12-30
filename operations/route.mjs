import html from './index.html';
import js from './app.js';
import base from '../navigation/base.css';
import css from './style.css';
import forms from './forms.css';
import review from './review.css';
import {reviewOrder} from './evidence.mjs';
import {readOperations,saveOperations} from './model.mjs';

const assets=new Map([
  ['/operations',[html,'text/html']],
  ['/operations-assets/app.js',[js,'text/javascript']],
  ['/operations-assets/style.css',[[base,css,forms,review].join('\n'),'text/css']]
]);
export async function operations(req,url,env,safe,bounded){
  const json=(data,status=200)=>Response.json(data,{headers:safe,status});
  const fail=(error,status=400)=>json({error},status);
  const site=url.searchParams.get('site'),file=assets.get(url.pathname);
  if((site!==null||!file)&&(!['orbit','meadow'].includes(site)||url.searchParams.getAll('site').length!==1))
    return fail('请选择 Orbit 或 Meadow。');
  if(file){
    if(!['GET','HEAD'].includes(req.method))return fail('请使用 GET。',405);
    return new Response(req.method==='HEAD'?null:file[0],{headers:{...safe,'Content-Type':file[1]+'; charset=utf-8'}});
  }
  if(url.pathname==='/api/operations/evidence'){
    if(!['GET','POST'].includes(req.method))return fail('不支持的操作。',405);
    const start=req.method==='POST',ids=url.searchParams.getAll('deal');
    if(start&&(req.headers.get('Origin')!==url.origin||req.headers.get('X-ExportCRM')!=='1'))return fail('请从工作台操作。',403);
    if(ids.length!==1||!/^\d+$/.test(ids[0]))return fail('请核对询盘编号。');
    const revision=req.headers.get('X-CRM-Revision');
    if(start&&!/^\d+$/.test(revision))return fail('请刷新订单。',409);
    try{return json(await reviewOrder(env,site,Number(ids[0]),start,Number(revision)));}
    catch(e){if(e.publicStatus===409)return fail(e.message,409);throw e;}
  }
  if(url.pathname!=='/api/operations')return fail('未找到组件。',404);
  if(req.method==='GET'){
    const summary=url.searchParams.get('summary')==='1';
    const data=await readOperations(env.CRM,site,summary);
    if(summary||!data.deals.some(d=>d.order))return json(data);
    // The order and its CRM inquiry share the same brand-scoped ID.
    const orders=new Map(data.deals.filter(d=>d.order).map(d=>[d.id,d]));
    try{
      const {results}=await env.DB.prepare("SELECT i.target,i.file_id AS id,i.name,f.source FROM desk_quote_images i "+
        "JOIN desk_files f ON f.site=i.site AND f.id=i.file_id WHERE i.site=? AND i.kind='deal' "+
        "AND f.source IN ('采购合同','采购报价') AND f.state='ready' ORDER BY i.created DESC").bind(site).all();
      for(const {target,id,name,source} of results){
        const deal=orders.get(target);
        if(deal)(deal.contracts??=[]).push({id,name,source});
      }
    }catch{data.contractsUnavailable=true;}
    return json(data);
  }
  if(req.method!=='POST')return fail('不支持的操作。',405);
  if(req.headers.get('Origin')!==url.origin||req.headers.get('X-ExportCRM')!=='1')return fail('请从工作台操作。',403);
  if(url.searchParams.has('summary')||!req.headers.get('Content-Type')?.startsWith('application/json'))return fail('提交格式不正确。');
  const rev=req.headers.get('X-CRM-Revision');
  if(!/^\d+$/.test(rev)||!Number.isSafeInteger(+rev))return fail('请先刷新订单。',409);
  const bytes=await bounded(req,8192);
  let data;
  try{data=JSON.parse(new TextDecoder().decode(bytes));}catch{return fail('无法读取提交内容。');}
  if(!data||typeof data!=='object'||Array.isArray(data))return fail('请核对订单。');
  try{return json(await saveOperations(env.CRM,site,data,+rev));}
  catch(e){
    if([400,409].includes(e.publicStatus))return fail(e.message,e.publicStatus);
    return fail('暂时无法核实保存结果，请先刷新核对，避免重复录入。',503);
  }
}
