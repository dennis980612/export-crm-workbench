import {belongs,properties} from './sites.mjs';
import {compare,settings} from './rules.mjs';

const day=86400000,limit=3000;
const shift=(date,n)=>new Date(Date.parse(date)+day*n).toISOString().slice(0,10);
function check(ok,message='GSC 返回的数据不完整或格式异常，请稍后重试。'){
  if(!ok)throw Object.assign(new Error(message),{gscSafe:true});
}
function pacific(now){
  const parts=new Intl.DateTimeFormat('en-US',{timeZone:'America/Los_Angeles',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(now);
  const {year,month,day}=Object.fromEntries(parts.map(p=>[p.type,p.value]));
  return year+'-'+month+'-'+day;
}
function suspected(row){
  const {impressions,clicks,position}=row;
  return {kind:'zero',level:'medium',dimension:'page',key:row.keys[0],
    before:{impressions,clicks,position:position||null},after:{impressions:null,clicks:null,position:null},
    reasons:['疑似归零。按完整网址复查仍未返回记录，无法确认曝光或点击为零。']};
}

export async function collect(site,config,query,now=Date.now()){
  check(properties.includes(site),'请选择支持的站点。');
  const rules=settings(config);
  async function fetchRows(dimension,startDate,endDate,exact){
    const aggregationType=dimension==='page'?'byPage':'byProperty';
    const request={startDate,endDate,dimensions:[dimension],type:'web',dataState:'final',aggregationType,rowLimit:exact?1:limit};
    if(exact)request.dimensionFilterGroups=[{groupType:'and',filters:[{dimension:'page',operator:'equals',expression:exact}]}];
    const response=await query(site,request);
    check(response&&typeof response==='object'&&!Array.isArray(response)&&!('error' in response));
    const {rows,responseAggregationType:aggregation}=response;
    check(aggregation===undefined||aggregation===aggregationType);
    // Google may omit an empty repeated field. An untyped empty object is not evidence.
    if(!Object.hasOwn(response,'rows')&&aggregation===aggregationType)return [];
    check(Array.isArray(rows)&&rows.length<=request.rowLimit);
    const seen=new Set();
    for(const r of rows){
      check(Array.isArray(r?.keys)&&r.keys.length===1);
      const [key]=r.keys;
      check(typeof key==='string'&&key.trim()&&!seen.has(key)&&(!exact||key===exact));
      seen.add(key);
      check(Number.isSafeInteger(r.impressions)&&Number.isSafeInteger(r.clicks)&&r.clicks>=0&&r.clicks<=r.impressions);
      check(r.position==null||Number.isFinite(r.position)&&r.position>=0);
      check(r.ctr==null||Number.isFinite(r.ctr)&&r.ctr>=0&&r.ctr<=1);
      if(dimension==='page')check(belongs(key,site),'GSC 页面与当前站点不匹配，已停止更新。');
      if(dimension==='date')check(/^\d{4}-\d\d-\d\d$/.test(key)&&key>=startDate&&key<=endDate&&
        Number.isFinite(Date.parse(key))&&shift(key,0)===key);
    }
    return rows;
  }
  const today=pacific(now),dates=await fetchRows('date',shift(today,-69),today);
  const days=new Map(dates.map(r=>[r.keys[0],r.impressions]));
  const end=[...days.keys()].sort().at(-1);
  check(end&&end>=shift(today,-5),'GSC 最近 5 天没有可用的最终数据，请核对站点和同步状态。');
  const windows={};
  const priority={high:0,medium:1,opportunity:2};
  for(const n of [7,28]){
    const start=shift(end,1-n),priorStart=shift(start,-n),priorEnd=shift(start,-1);
    const report=windows[n]={start,end,priorStart,priorEnd,events:[],note:''};
    const values=Array.from({length:n*2},(_,i)=>days.get(shift(priorStart,i)));
    const missing=values.filter(v=>v===undefined).length;
    if(missing){
      report.note='对比需要连续 '+n*2+' 天的最终数据，目前缺少 '+missing+' 天，暂不生成预警。';
      continue;
    }
    if(!values.slice(0,n).some(Boolean)||!values.slice(n).some(Boolean)){
      report.note='上期或本期缺少全站曝光，暂不生成预警。';
      continue;
    }
    const notes=[],events=[];
    for(const dimension of ['page','query']){
      const [before,after]=await Promise.all([fetchRows(dimension,priorStart,priorEnd),fetchRows(dimension,start,end)]);
      if(before.length===limit||after.length===limit)notes.push((dimension==='page'?'页面':'搜索词')+'已达每期 3,000 行上限。');
      const verified=[];
      if(dimension==='page'){
        const present=new Set(after.map(r=>r.keys[0]));
        const absent=before.filter(r=>r.impressions>=rules.minImpressions&&!present.has(r.keys[0]))
          .sort((a,b)=>b.impressions-a.impressions||b.clicks-a.clicks);
        if(absent.length>4)notes.push('有 '+absent.length+' 个达标页面未返回，仅复核上期曝光最高的 4 个。');
        const checks=await Promise.all(absent.slice(0,4).map(r=>fetchRows('page',start,end,r.keys[0])));
        for(const [i,rows] of checks.entries()){
          if(rows.length)verified.push(rows[0]);
          else events.push(suspected(absent[i]));
        }
      }
      events.push(...compare(dimension,before,after.concat(verified),rules));
    }
    events.sort((a,b)=>priority[a.level]-priority[b.level]||b.before.clicks-a.before.clicks||b.before.impressions-a.before.impressions);
    if(events.length>80)notes.push('共 '+events.length+' 条变化，仅显示优先级最高的 80 条。');
    report.events=events.slice(0,80);
    report.note=notes.join(' ');
  }
  return windows;
}
