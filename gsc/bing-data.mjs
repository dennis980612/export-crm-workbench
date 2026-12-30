import {defaults,settings,compare} from './rules.mjs';
import sites from '../core/brands.json' with {type:'json'};
import {liveSites} from './sites.mjs';

export const bingDefaults={...defaults,crawlDrop:20,errorRise:5};
export function bingSettings(input){
  const {crawlDrop,errorRise,...ranking}=input;
  if(!Number.isInteger(crawlDrop)||crawlDrop<1||crawlDrop>100||!Number.isInteger(errorRise)||errorRise<1||errorRise>100000)
    throw Error('invalid crawl rules');
  return {...settings(ranking),crawlDrop,errorRise};
}
function belongs(url,site){
  const host=sites[site].host;
  return ['https:','http:'].includes(url.protocol)&&!url.username&&!url.password&&!url.port&&
    (url.hostname===host||url.hostname==='www.'+host);
}
export function verifiedSites(rows){
  const result={};
  for(const site of liveSites){
    const host=sites[site].host;
    const accepted=new Map();
    for(const row of rows){
      if(row?.IsVerified!==true||typeof row.Url!=='string')continue;
      try{
        const u=new URL(row.Url);
        if(belongs(u,site)&&u.pathname==='/'&&!u.search&&!u.hash&&/^https?:\/\/[\w.-]+\/?$/i.test(row.Url))
          accepted.set(u.origin,row.Url);
      }catch{}
    }
    const preferred=['https://'+host,'https://www.'+host,'http://'+host,'http://www.'+host].find(s=>accepted.has(s));
    if(preferred)result[site]=accepted.get(preferred);
  }
  return result;
}

const day=86400000;
const iso=ms=>new Date(ms).toISOString().slice(0,10);
const shift=(date,n)=>iso(Date.parse(date)+n*day);
// Microsoft JSON dates can carry a numeric offset. Keep the provider's reporting day.
export function reportDate(value){
  if(typeof value!=='string')return null;
  const m=value.match(/^\/Date\((\d{10,13})(?:([+-])(\d\d)(\d\d))?\)\/$/);
  if(m){
    if(+m[3]>14||+m[4]>59)return null;
    const offset=m[2]?(m[2]==='-'?-1:1)*(+m[3]*60+ +m[4]):0;
    return iso(Number(m[1])+offset*60000);
  }
  const d=value.slice(0,10);
  return /^\d{4}-\d\d-\d\d(?:T.*)?$/.test(value)&&Number.isFinite(Date.parse(value))&&iso(Date.parse(d))===d?d:null;
}
const number=n=>Number.isSafeInteger(n)&&n>=0;
const byDate=(a,b)=>b.date.localeCompare(a.date)||(b.impressions||0)-(a.impressions||0);
const crawlFields={inIndex:'InIndex',crawled:'CrawledPages',errors:'CrawlErrors',blocked:'BlockedByRobotsTxt',
  code4xx:'Code4xx',code5xx:'Code5xx',inLinks:'InLinks'};
export function normalize(site,type,rows,today){
  const ranked=type==='queries'||type==='pages';
  const used=new Map(),cutoff=shift(today,ranked?-91:-399);
  for(const r of rows){
    const date=reportDate(r?.Date);
    if(!date||date>today||date<cutoff)continue;
    const entry={date};
    if(type==='crawl'){
      for(const [key,field] of Object.entries(crawlFields))entry[key]=number(r[field])?r[field]:null;
      if(!Object.keys(crawlFields).some(key=>entry[key]!==null))continue;
    }else{
      if(!number(r.Clicks)||!number(r.Impressions))continue;
      entry.clicks=r.Clicks;entry.impressions=r.Impressions;
    }
    if(ranked){
      const key=type==='pages'?r.Query??r.Page??r.Url:r.Query;
      if(typeof key!=='string'||!key.trim()||key.length>512||/[\u0000-\u001f]/.test(key))continue;
      entry.key=key.trim();
      if(type==='pages'){
        let url;
        try{url=new URL(entry.key,'https://'+sites[site].host);}catch{continue;}
        if(!belongs(url,site)||!/^https?:\/\/|^\//i.test(entry.key))continue;
        entry.key=url.href;
      }
      entry.position=Number.isFinite(r.AvgImpressionPosition)&&r.AvgImpressionPosition>0?r.AvgImpressionPosition:null;
    }
    const id=date+'\n'+(entry.key||'');
    if(used.has(id)&&JSON.stringify(used.get(id))!==JSON.stringify(entry))used.set(id,null);
    else used.set(id,entry);
  }
  const clean=Array.from(used.values()).filter(Boolean).sort(byDate);
  if(rows.length&&!clean.length)throw Error('unusable records');
  return clean;
}

// Retain the latest eight dated top lists. A missing term is not a zero measurement.
export function mergeReport(type,rows,previous){
  if(!rows.length)return previous;
  const changed=new Set(rows.map(r=>r.date));
  const merged=[...rows,...previous.filter(r=>!changed.has(r.date))].sort(byDate);
  if(type==='crawl')return merged.slice(0,180);
  const byWeek=new Map();
  for(const r of merged){
    if(!byWeek.has(r.date)){
      if(byWeek.size===8)break;
      byWeek.set(r.date,[]);
    }
    const list=byWeek.get(r.date);
    if(list.length<100)list.push(r);
  }
  return [...byWeek.values()].flat();
}
function aggregate(rows,end,n){
  const first=shift(end,1-n);
  const subset=rows.filter(r=>r.date>=first&&r.date<=end);
  if(new Set(subset.map(r=>r.date)).size!==n)return null;
  return subset.reduce((out,r)=>({clicks:out.clicks+r.clicks,impressions:out.impressions+r.impressions,position:null}),
    {clicks:0,impressions:0,position:null});
}
function weeks(rows,end,n){
  const dates=new Set(Array.from({length:n},(_,i)=>shift(end,-7*i)));
  const totals=new Map();
  for(const r of rows){
    if(!dates.has(r.date))continue;
    const t=totals.get(r.key)||{keys:[r.key],clicks:0,impressions:0,weighted:0,count:0};
    t.clicks+=r.clicks;t.impressions+=r.impressions;t.count++;
    t.weighted+=r.impressions*(r.position??NaN);
    totals.set(r.key,t);
  }
  return [...totals.values()].filter(t=>t.count===n).map(t=>({...t,position:t.weighted/t.impressions}));
}
function latestPair(rows,count){
  const dates=new Set(rows.map(r=>r.date));
  const end=rows[0]?.date;
  return end&&Array.from({length:count},(_,i)=>shift(end,-7*i)).every(d=>dates.has(d))?end:null;
}
export function alertsFor(data,config){
  const {crawl,daily,pages,queries,google=[]}=data;
  const {crawlDrop,errorRise,...ranking}=config;
  const windows={};
  for(const n of [7,28]){
    const events=[],notes=[];
    const end=daily[0]?.date;
    const priorEnd=end?shift(end,-n):'';
    const w=windows[n]={end:end||'',start:end?shift(end,1-n):'',priorEnd,priorStart:end?shift(end,1-2*n):'',events};
    const before=end&&aggregate(daily,priorEnd,n),after=end&&aggregate(daily,end,n);
    if(before&&after){
      const siteEvents=compare('page',[{keys:['全站'],...before}],[{keys:['全站'],...after}],ranking);
      for(const event of siteEvents){
        const g1=aggregate(google,priorEnd,n),g2=aggregate(google,end,n);
        if(event.kind!=='rise'&&g1&&g2&&g1.impressions>=ranking.minImpressions&&
          g2.impressions*100>g1.impressions*(100-ranking.dropPct)&&
          (g1.clicks<ranking.minClicks||g2.clicks*100>g1.clicks*(100-ranking.dropPct)))
          event.reasons.push('同期 Google 未达到下降阈值，请单独核对 Bing');
        events.push({...event,dimension:'site'});
      }
    }else notes.push('全站对比需要连续 '+(n*2)+' 天的 Bing 数据。');
    const latest=crawl[0],old=latest&&crawl.find(r=>r.date===shift(latest.date,-n));
    if(old){
      const flag=(key,metric,reason)=>events.push({kind:'drop',level:'high',dimension:'crawl',key,
        before:{value:old[metric]},after:{value:latest[metric]},reasons:[reason+'（'+old.date+' → '+latest.date+'）']});
      if(old.inIndex>=10&&latest.inIndex!==null&&100*(old.inIndex-latest.inIndex)>=crawlDrop*old.inIndex)
        flag('已收录页面','inIndex','收录下降 '+((1-latest.inIndex/old.inIndex)*100).toFixed(1)+'%');
      if(old.errors!==null&&latest.errors!==null&&latest.errors-old.errors>=errorRise)
        flag('抓取错误','errors','抓取错误增加 '+(latest.errors-old.errors)+' 条');
    }
    for(const [dimension,list] of [['page',pages],['query',queries]]){
      const label=dimension==='page'?'热门页面':'热门搜索词';
      const count=n/7,weekEnd=latestPair(list,count*2);
      if(!weekEnd){notes.push(label+'缺少连续 '+count*2+' 期周报，暂不比较。');continue;}
      const prev=shift(weekEnd,-n);
      w.weekEnd=weekEnd;w.weekPriorEnd=prev;
      notes.push(label+'按周报 '+prev+' 与 '+weekEnd+' 各 '+count+' 期比较。');
      events.push(...compare(dimension,weeks(list,prev,count),weeks(list,weekEnd,count),ranking));
    }
    const rank={high:0,medium:1,opportunity:2};
    events.sort((a,b)=>rank[a.level]-rank[b.level]);
    if(events.length>60){events.length=60;notes.push('仅列出优先级最高的 60 项。');}
    w.note=notes.join(' ');
  }
  return windows;
}
