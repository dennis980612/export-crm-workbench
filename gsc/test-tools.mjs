import './test-config.cjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {googleReport} from './tools.mjs';
import {belongs} from './sites.mjs';
test('GSC URL 前缀限定域名与协议，域名资源允许同站子域',()=>{
  assert.equal(belongs('https://beacon.example.org/a','beacon'),true);
  assert.equal(belongs('http://beacon.example.org/a','beacon'),false);
  assert.equal(belongs('https://beacon.example.org.evil.invalid/','beacon'),false);
  assert.equal(belongs('https://www.meadow.example.org/a','meadow'),true);
});

const token='test-bearer-private',site='orbit',ads={customer_id:'123-456-7890',login_customer_id:'098-765-4321',developer_token:'test-ads-private'};
const ga={properties:{meadow:'222222',orbit:'111111'}};
const input={site,days:28,market:'us',seeds:[' M12 cable ','M16 cable']};
const safe=e=>e.gscSafe===true&&/[\u4e00-\u9fff]/.test(e.message)&&!/private|provider-debug/.test(e.message);
const shift=(d,i)=>new Date(Date.parse(d)+i*86400000).toISOString().slice(0,10);
const row=(k,n=50)=>({keys:[k],impressions:n,clicks:n?5:0,ctr:n?.1:0,position:3.24});
function mock(){
  const calls=[];
  const run=(data,credential,reply)=>googleReport({...input,...data},credential,token,async(url,opts)=>{
    const call={url,body:JSON.parse(opts.body),headers:opts.headers,method:opts.method,redirect:opts.redirect};
    calls.push(call);
    return Response.json(reply(call));
  });
  return {calls,run};
}

test('GSC 根据最终日期而非机器今天确定起止，排除带查询或锚点的路径并按站隔离',async()=>{
  for(const [tool,site,days] of [['pages','meadow',7],['queries','beacon',90]]){
    const {calls,run}=mock();
    let end;
    const report=await run({tool,site,days},null,({body})=>{
      if(body.dimensions[0]==='date'){
        end=shift(body.endDate,-3);
        return {rows:[row(end),row(shift(end,-2)),row(body.endDate,0)]};
      }
      return {rows:tool==='pages'?[row('https://meadow.example.org/resources/test/'),row('https://meadow.example.org/?private=1'),row('https://meadow.example.org/#x')]:
        Array.from({length:103},(_,i)=>row('keyword '+i))};
    });
    assert.equal(calls.length,2);
    for(const c of calls){
      assert.equal(c.url,'https://searchconsole.googleapis.com/webmasters/v3/sites/'+encodeURIComponent(site==='beacon'?'https://beacon.example.org/':'sc-domain:meadow.example.org')+'/searchAnalytics/query');
      assert.equal(c.method,'POST');assert.equal(c.redirect,'manual');assert.equal(c.headers.Authorization,'Bearer '+token);
      assert.equal(c.body.dataState,'final');assert.equal(c.body.type,'web');
    }
    assert.deepEqual(calls[1].body.dimensions,[tool==='pages'?'page':'query']);
    assert.equal(calls[1].body.startDate,shift(end,1-days));assert.equal(calls[1].body.endDate,end);
    assert.equal(calls[1].body.rowLimit,100);
    assert.equal(report.rows.length,tool==='pages'?1:100);
    assert.deepEqual(report.rows[0].slice(1),[5,50,'10.00%',3.2]);
    assert.equal(report.site,site);assert.equal(report.tool,tool);
    assert.ok(report.note.includes(end)&&Number.isFinite(Date.parse(report.created)));
    assert.doesNotMatch(JSON.stringify(report),/private/);
  }
});

test('GKP 历史指标与相关词使用指定市场、语言和 Google Ads v26 只读查询',async()=>{
  for(const [market,geo,lang] of [['us',2840,1000],['gb',2826,1000],['ca',2124,1000],['de',2276,1001],['in',2356,1000],['au',2036,1000],['jp',2392,1005]]){
    for(const tool of ['metrics','ideas']){
      const history=tool==='metrics',field=history?'keywordMetrics':'keywordIdeaMetrics';
      const {run,calls}=mock();
      const reply={results:[{text:'M12 cable',[field]:{avgMonthlySearches:'200',competition:'HIGH',competitionIndex:'77',monthlySearchVolumes:[
        {year:'2025',month:'MARCH',monthlySearches:'0'},{year:'2025',month:'APRIL'}]}},{text:'M16 cable'}]};
      const report=await run({tool,market},ads,()=>reply);
      assert.equal(calls.length,1);
      const {url,headers,body}=calls[0];
      assert.equal(url,'https://googleads.googleapis.com/v26/customers/1234567890:'+(history?'generateKeywordHistoricalMetrics':'generateKeywordIdeas'));
      assert.equal(headers['developer-token'],undefined);
      assert.equal(headers['login-customer-id'],'0987654321');
      assert.deepEqual(body.geoTargetConstants,['geoTargetConstants/'+geo]);
      assert.equal(body.language,'languageConstants/'+lang);
      assert.equal(body.keywordPlanNetwork,'GOOGLE_SEARCH');
      assert.deepEqual(history?body.keywords:body.keywordSeed.keywords,['M12 cable','M16 cable']);
      assert.equal(body.pageSize,history?undefined:100);
      assert.deepEqual(report.rows,[['M12 cable',200,'HIGH',77,'2025 MAR 0 · 2025 APR —'],['M16 cable','—','—','—','—']]);
      assert.doesNotMatch(JSON.stringify(report),/private/);
    }
  }
});

test('GA4 使用本站属性及精确主机过滤，支持无数据和小数关键事件',async()=>{
  const {run,calls}=mock();
  const report=await run({site:'meadow',tool:'ga4'},ga,()=>({rows:[{dimensionValues:[{value:'Organic Search'}],
    metricValues:['123','87','500','3.5'].map(value=>({value}))}]}));
  const {url,body,headers}=calls[0];
  assert.equal(url,'https://analyticsdata.googleapis.com/v1beta/properties/222222:runReport');
  assert.equal(headers['developer-token'],undefined);
  assert.deepEqual(body.dateRanges,[{startDate:'28daysAgo',endDate:'yesterday'}]);
  assert.deepEqual(body.dimensionFilter.filter,{fieldName:'hostName',stringFilter:{matchType:'FULL_REGEXP',value:'(?i)(www\\.)?meadow\\.example\\.org'}});
  assert.deepEqual(body.metrics.map(m=>m.name),['sessions','engagedSessions','screenPageViews','keyEvents']);
  assert.deepEqual(report.rows,[['Organic Search','123','87','500','3.5']]);
  assert.deepEqual((await run({site,tool:'ga4'},ga,()=>({rowCount:0}))).rows,[]);
  assert.equal(calls[1].url,'https://analyticsdata.googleapis.com/v1beta/properties/111111:runReport');
});

test('站点、ID、天数、市场和关键词校验失败时不发出请求',async()=>{
  const {run,calls}=mock();
  for(const invalid of [{site:'evil'},{tool:'unknown'},{days:'7'},{market:'unknown'},{seeds:[]},{seeds:Array(11).fill('seed')},
    {seeds:['']},{seeds:[token]},{seeds:[ads.developer_token]},{seeds:['refresh_token=fake']}]){
    await assert.rejects(run({tool:'ideas',...invalid},ads),safe);
  }
  await assert.rejects(run({tool:'metrics'},{...ads,customer_id:'1/other'}),safe);
  await assert.rejects(run({tool:'ga4',site:'beacon'},ga),safe);
  await assert.rejects(run({tool:'ga4'},{properties:{orbit:'1111:runReport'}}),safe);
  assert.equal(calls.length,0);
});

test('拒绝外站、异常接口和敏感回显，永不透传服务端错误',async()=>{
  const {run}=mock();
  for(const url of ['https://meadow.example.org/','https://orbit.example.org.attacker.invalid/','https://user@orbit.example.org/']){
    await assert.rejects(run({tool:'pages'},null,({body})=>({rows:[row(body.dimensions[0]==='date'?body.endDate:url)]})),safe);
  }
  for(const invalid of [{},null,{error:'provider-debug'},{results:[{text:token}]},{results:[{text:ads.developer_token}]},
    {results:[{text:'x',keywordMetrics:{avgMonthlySearches:-1}}]}]){
    await assert.rejects(run({tool:'metrics'},ads,()=>invalid),safe);
  }
  for(const code of [301,400,401,403,429,500]){
    await assert.rejects(googleReport({...input,tool:'ga4'},ga,token,async()=>new Response('provider-debug '+token,{status:code})),safe);
  }
  await assert.rejects(googleReport({...input,tool:'ga4'},ga,token,async()=>{throw Error('provider-debug '+token)}),safe);
});
