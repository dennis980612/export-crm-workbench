import './test-config.cjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {collect} from './collect.mjs';
import {defaults} from './rules.mjs';

const site='orbit',origin='https://orbit.example.org/',now=Date.parse('2026-03-10T06:30:00Z');
const date=n=>new Date(Date.parse('2026-03-07')-n*86400000).toISOString().slice(0,10);
const row=(key,impressions=100,clicks=10,position=8)=>({keys:[key],impressions,clicks,position,ctr:impressions?clicks/impressions:0});
const days=Array.from({length:65},(_,i)=>row(date(i)));
const response=rows=>({rows});
const safe=e=>e.gscSafe===true&&/[\u4e00-\u9fff]/.test(e.message);
function fixture(replies,calendar=days){
  const calls=[];
  async function query(brand,body){
    assert.equal(brand,site);assert.equal(body.type,'web');assert.equal(body.dataState,'final');
    calls.push(body);
    const dim=body.dimensions[0],filter=body.dimensionFilterGroups?.[0].filters[0];
    if(filter){
      assert.equal(dim,'page');assert.equal(filter.dimension,'page');assert.equal(filter.operator,'equals');
    }
    assert.equal(body.rowLimit,filter?1:3000);
    if(dim==='date')return response(calendar);
    return replies(dim,body.endDate===date(0),filter?.expression,body);
  }
  return {calls,run:()=>collect(site,defaults,query,now)};
}

test('以太平洋日历跨夏令时取最终日期，两个等长区间分别计算页面和搜索词',async()=>{
  const {run,calls}=fixture((dim,current)=>{
    if(dim==='page')return response([row(origin,current?200:100,current?20:10)]);
    return response(current?[row('M12',100,10,12)]:[row('M12'),row('missing')]);
  });
  const reports=await run();
  assert.equal(calls.length,9);
  assert.deepEqual([calls[0].startDate,calls[0].endDate],['2025-12-30','2026-03-09']);
  for(const n of [7,28]){
    const r=reports[n];
    assert.deepEqual([r.priorStart,r.priorEnd,r.start,r.end],[date(2*n-1),date(n),date(n-1),date(0)]);
    assert.deepEqual(r.events.map(e=>[e.kind,e.key]),[['rank','M12'],['rise',origin]]);
    assert.equal(r.events[1].reasons.length,2);
    assert.equal(r.note,'');
  }
});

test('GSC 域名资源可包含同站历史 HTTP 记录，与 HTTPS 地址分开比较',async()=>{
  const legacy='http://www.orbit.example.org/guide';
  const reports=await fixture((dim,current)=>dim==='page'?response([row(legacy,current?10:100,1),row(origin)]):response([])).run();
  assert.deepEqual(reports[7].events.map(e=>[e.kind,e.key]),[['drop',legacy]]);
});

test('仅缺日所在周期跳过，无全站曝光不报归零，五天边界可用，超出则抛安全错误',async()=>{
  const blank=()=>response([]);
  const {run,calls}=fixture(blank,days.filter((_,i)=>i!==14));
  const r=await run();
  assert.equal(calls.length,5);assert.equal(r[7].note,'');assert.match(r[28].note,/缺少 1 天/);
  assert.deepEqual(r[28].events,[]);
  const empty=fixture(blank,days.map((v,i)=>i<28?row(date(i),0,0,0):v));
  assert.match((await empty.run())[7].note,/全站曝光/);assert.equal(empty.calls.length,1);
  const just=await fixture(blank,days.slice(3)).run();assert.equal(just[7].end,date(3));
  await assert.rejects(fixture(blank,days.slice(4)).run(),safe);
  await assert.rejects(fixture(blank,[]).run(),safe);
});

test('仅精确复查四个上期高曝光页面，缺失词不报，复查有数据时重新比较，无记录用 null',async()=>{
  const rows=[100,40,500,300,200,400].map(n=>row(origin+n,n));
  const {run,calls}=fixture((dim,current,exact)=>{
    if(dim==='query')return response(current?[]:[row('absent query')]);
    if(!exact)return response(current?[row(origin)]:rows);
    if(exact===origin+'500')return {responseAggregationType:'byPage'};
    if(exact===origin+'400')return response([]);
    if(exact===origin+'300')return response([row(exact,30,1)]);
    return response([row(exact,200)]);
  });
  const results=await run();
  assert.equal(calls.length,17);
  const checked=calls.flatMap(r=>r.dimensionFilterGroups?.[0].filters.map(f=>f.expression)||[]);
  assert.deepEqual(checked,[500,400,300,200,500,400,300,200].map(n=>origin+n));
  for(const r of Object.values(results)){
    assert.match(r.note,/最高的 4/);assert.equal(r.events.length,3);
    assert.equal(r.events[0].key,origin+'300');assert.equal(r.events[0].kind,'drop');
    for(const e of r.events.slice(1)){
      assert.equal(e.kind,'zero');assert.match(e.reasons[0],/疑似.*未返回/);
      assert.deepEqual(e.after,{impressions:null,clicks:null,position:null});
    }
  }
});

test('拒绝跨站、重复行、残缺计数、错日期和有歧义的精确复查，错误不转成空数据',async()=>{
  await assert.rejects(collect('other',defaults,()=>assert.fail(),now),safe);
  for(const calendar of [[...days,days[0]],[row('2026-02-30')],[row('2026-03-10')]]){
    await assert.rejects(fixture(()=>assert.fail(),calendar).run(),safe);
  }
  for(const key of ['https://meadow.example.org/','https://orbit.example.org.example/','https://user@orbit.example.org/','/relative']){
    await assert.rejects(fixture(()=>response([row(key)])).run(),safe);
  }
  for(const result of [null,{},response(null),{error:{message:'external'},rows:[]},{responseAggregationType:'byProperty'},
    response([row(origin+'wrong')]),response([row(origin,-1,0)]),response([row(origin,null,0)]),response([row(origin,0,1)]),
    response([{keys:[origin],clicks:0}]),response([row(origin),row(origin)])]){
    const {run}=fixture((dim,current,exact)=>exact?result:response(current?[]:[row(origin)]));
    await assert.rejects(run(),safe);
  }
  const apiError=Error('provider error');
  const {run}=fixture((dim,current,exact)=>{
    if(exact)throw apiError;
    return response(current?[]:[row(origin)]);
  });
  await assert.rejects(run(),e=>e===apiError&&!e.gscSafe);
});

test('按风险排序并限制 80 条，源表满 3,000 行有提示，真实零曝光保留数值',async()=>{
  const {run}=fixture((dim,current)=>{
    if(dim==='page')return response([current?row(origin,0,0,0):row(origin)]);
    return response(Array.from({length:3000},(_,i)=>row('term '+i,current&&i<81?200:100)));
  });
  const r=(await run())[7];
  assert.equal(r.events.length,80);assert.match(r.note,/3,000/);assert.match(r.note,/82.*80/);
  assert.equal(r.events[0].kind,'zero');assert.equal(r.events[0].after.impressions,0);
});
