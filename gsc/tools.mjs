import brands from '../core/brands.json' with {type:'json'};
import {belongs,liveSites,queryURL} from './sites.mjs';
const markets={
  us:[2840,'en',1000],gb:[2826,'en',1000],de:[2276,'de',1001],au:[2036,'en',1000],
  ca:[2124,'en',1000],jp:[2392,'ja',1005],in:[2356,'en',1000],fr:[2250,'fr',1002]
};
const bad='Google 返回的指标或格式异常，请稍后重试。';
function check(ok,message=bad){
  if(!ok)throw Object.assign(new Error(message),{gscSafe:true});
}
const text=v=>typeof v==='string'&&v.trim()&&!/[\x00-\x1f]/.test(v);
const tokenText=v=>typeof v==='string'&&/^[!-~]+$/.test(v);
function count(v){
  if(typeof v==='string'&&/^\d+$/.test(v))v=Number(v);
  check(Number.isSafeInteger(v)&&v>=0);
  return v;
}
function records(rows,empty=false){
  if(rows===undefined&&empty)return [];
  check(Array.isArray(rows)&&rows.every(r=>r&&typeof r==='object'&&!Array.isArray(r)));
  return rows;
}
function customerId(raw){
  check(typeof raw==='string'&&/^(?:\d{10}|\d{3}-\d{3}-\d{4})$/.test(raw),'请核对 Google Ads 客户 ID。');
  return raw.replaceAll('-','');
}
function shift(date,n){
  return new Date(Date.parse(date)+n*86400000).toISOString().slice(0,10);
}
async function searchReport(post,site,tool,days){
  const url=queryURL(site);
  const today=new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Los_Angeles'}).format(new Date());
  const startDate=shift(today,-69),base={type:'web',dataState:'final'};
  const calendar=await post(url,{...base,startDate,endDate:today,dimensions:['date'],rowLimit:70});
  let end='';
  for(const r of records(calendar.rows,calendar.responseAggregationType==='byProperty')){
    const d=r.keys?.[0];
    check(Array.isArray(r.keys)&&r.keys.length===1&&typeof d==='string'&&/^\d{4}-\d\d-\d\d$/.test(d)&&
      d>=startDate&&d<=today&&Number.isFinite(Date.parse(d))&&shift(d,0)===d);
    if(count(r.impressions)>0&&d>end)end=d;
  }
  check(end,'GSC 近 70 天没有可用的最终数据，请核对站点。');
  const page=tool==='pages',start=shift(end,1-days);
  const data=await post(url,{...base,startDate:start,endDate:end,dimensions:[page?'page':'query'],rowLimit:100});
  const rows=[];
  for(const r of records(data.rows,data.responseAggregationType===(page?'byPage':'byProperty')).slice(0,100)){
    check(Array.isArray(r.keys)&&r.keys.length===1&&text(r.keys[0]));
    const value=r.keys[0],clicks=count(r.clicks),impressions=count(r.impressions);
    if(page){
      check(belongs(value,site),'网页地址不属于当前站点，已停止更新。');
      if(/[?#]/.test(value))continue;
    }
    const {ctr,position}=r;
    check(clicks<=impressions&&(ctr==null||Number.isFinite(ctr)&&ctr>=0&&ctr<=1)&&
      (position==null||Number.isFinite(position)&&position>=0));
    rows.push([value,clicks,impressions,ctr==null?'—':(ctr*100).toFixed(2)+'%',position==null?'—':Number(position.toFixed(1))]);
  }
  return {title:'GSC · '+(page?'热门页':'搜索词'),columns:[page?'页面':'搜索词','点击','曝光','点击率','平均位置'],rows,
    note:start+' 至 '+end+' · 网页搜索前 100 行。'+(page?'已排除含参数或锚点的页面。':'')+'明细与全站总数可能不同。'};
}

async function adsReport(post,credential,tool,market,seeds){
  const customer=customerId(credential?.customer_id),history=tool==='metrics';
  const headers={};
  if(credential.login_customer_id)headers['login-customer-id']=customerId(credential.login_customer_id);
  const [geo,language,langId]=markets[market];
  const action=history?'generateKeywordHistoricalMetrics':'generateKeywordIdeas';
  const url='https://googleads.googleapis.com/v26/customers/'+customer+':'+action;
  const data=await post(url,{geoTargetConstants:['geoTargetConstants/'+geo],language:'languageConstants/'+langId,
    keywordPlanNetwork:'GOOGLE_SEARCH',...(history?{keywords:seeds}:{keywordSeed:{keywords:seeds},pageSize:100})},headers);
  const rows=records(data.results,data.totalSize==='0'||data.totalSize===0).slice(0,100).map(item=>{
    const m=item[history?'keywordMetrics':'keywordIdeaMetrics']??{};
    check(text(item.text)&&typeof m==='object'&&!Array.isArray(m));
    const months=records(m.monthlySearchVolumes,true).map(v=>{
      check(/^\d{4}$/.test(v.year)&&text(v.month));
      return v.year+' '+v.month.slice(0,3)+' '+(v.monthlySearches==null?'—':count(v.monthlySearches));
    });
    check(m.competition==null||text(m.competition));
    return [item.text,m.avgMonthlySearches==null?'—':count(m.avgMonthlySearches),m.competition??'—',
      m.competitionIndex==null?'—':count(m.competitionIndex),months.join(' · ')||'—'];
  });
  return {title:'GKP · '+(history?'历史指标':'相关词'),columns:['关键词','月均搜索量','广告竞争','竞争指数','历史月度搜索量'],rows,
    note:market.toUpperCase()+' / '+language+' · Google 搜索 · '+seeds.join(', ')+'。无返回的指标显示横线，相关词最多 100 行。'};
}

async function analyticsReport(post,credential,site,days){
  const property=credential?.properties?.[site];
  check(typeof property==='string'&&/^[1-9]\d{0,14}$/.test(property),'请先为当前站点关联 GA4 数字属性 ID。');
  const metrics=['sessions','engagedSessions','screenPageViews','keyEvents'];
  const data=await post('https://analyticsdata.googleapis.com/v1beta/properties/'+property+':runReport',{
    dateRanges:[{startDate:days+'daysAgo',endDate:'yesterday'}],dimensions:[{name:'sessionDefaultChannelGroup'}],
    metrics:metrics.map(name=>({name})),dimensionFilter:{filter:{fieldName:'hostName',
      stringFilter:{matchType:'FULL_REGEXP',value:'(?i)(www\\.)?'+brands[site].host.replaceAll('.','\\.')}}}});
  const rows=records(data.rows,data.rowCount===0).map(r=>{
    const names=records(r.dimensionValues),values=records(r.metricValues);
    check(names.length===1&&values.length===metrics.length&&text(names[0].value));
    return [names[0].value,...values.map(({value})=>{
      if(value==null||value==='')return '—';
      check(typeof value==='string'&&/^\d+(?:\.\d+)?$/.test(value));
      return value;
    })];
  });
  return {title:'GA4 · 流量渠道',columns:['渠道','会话','互动会话','浏览量','关键事件'],rows,
    note:'截至属性时区昨天的 '+days+' 天 · 仅限 '+brands[site].host+' 及 www 主机。关键事件需要另行核验，不能当作实际询盘。'};
}

export async function googleReport(data,credential,token,fetcher=fetch){
  const {site,tool,days=28,market='us',seeds=[]}=data||{};
  check(liveSites.includes(site)&&['queries','pages','metrics','ideas','ga4'].includes(tool),'请核对站点和查询工具。');
  check([7,28,90].includes(days)&&typeof market==='string'&&Object.hasOwn(markets,market),'请核对统计天数和市场。');
  check(tokenText(token),'请核对 Google 授权。');
  const secrets=[token,credential?.developer_token,credential?.client_secret,credential?.refresh_token].filter(v=>typeof v==='string'&&v.length>=8);
  function inspect(value){
    const raw=JSON.stringify(value);
    check(!secrets.some(v=>raw.includes(v))&&!/(?:AIza[\w-]{35}|\b[0-9a-f]{64}\b|Bearer\s+[\w.-]{12,}|(?:api[_-]?key|access_token|refresh_token)=|https?:\/\/[^\s/]+@)/i.test(raw),
      '内容可能含有敏感信息，已停止查询或保存。');
  }
  async function post(url,body,headers={}){
    let response,result;
    try{
      response=await fetcher(url,{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token,...headers},
        body:JSON.stringify(body),redirect:'manual',signal:AbortSignal.timeout(16000)});
    }catch{check(false,'Google 连接失败或超时，请稍后重试。');}
    check(response?.status!==429,'Google 配额或请求频率受限，请稍后重试。');
    check(![401,403].includes(response?.status),'Google 拒绝访问，请核对授权和站点权限。');
    check(response?.status===200&&!response.redirected,'Google 未能返回结果，请核对账户及查询参数。');
    try{result=await response.json();}catch{check(false);}
    check(result&&typeof result==='object'&&!Array.isArray(result)&&!('error' in result));
    return result;
  }
  let report;
  if(tool==='metrics'||tool==='ideas'){
    check(Array.isArray(seeds)&&seeds.length>=1&&seeds.length<=10&&seeds.every(v=>text(v)&&v.length<=150),'请输入 1 至 10 个有效关键词，每个不超过 150 字。');
    inspect(seeds);
    report=await adsReport(post,credential,tool,market,seeds.map(v=>v.trim()));
  }else if(tool==='ga4')report=await analyticsReport(post,credential,site,days);
  else report=await searchReport(post,site,tool,days);
  inspect(report);
  return {site,tool,...report,created:new Date().toISOString()};
}
