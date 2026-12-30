import test from 'node:test';
import assert from 'node:assert/strict';
import {defaults,settings,compare} from './rules.mjs';

const row=(impressions,clicks=5,position=8,key='example')=>({keys:[key],impressions,clicks,position,ctr:clicks/impressions});
const pages=(a,b,config)=>compare('page',[a],[b],config);
const words=(a,b,config)=>compare('query',[a],[b],config);

test('完整整数配置接受各项边界并拒绝多余、缺失、越界和隐式转换',()=>{
  assert.deepEqual(settings(defaults),{dropPct:30,risePct:50,minImpressions:50,minClicks:5,positionLoss:3});
  for(const [key,max] of Object.entries({dropPct:100,risePct:1000,minImpressions:100000,minClicks:100000,positionLoss:100})){
    for(const value of [1,max])assert.equal(settings({...defaults,[key]:value})[key],value);
    for(const value of [null,undefined,0,-1,1.5,'1',true,NaN,Infinity,max+1]){
      assert.throws(()=>settings({...defaults,[key]:value}),/整数/);
    }
    const partial={...defaults};delete partial[key];
    assert.throws(()=>settings(partial));
  }
  for(const bad of [null,[],{},{...defaults,unknown:1},Object.create(defaults)])assert.throws(()=>settings(bad));
  assert.throws(()=>compare('site',[],[]));assert.throws(()=>compare('page',[],null));
});

test('精确匹配单维度行，缺失、重复或异常数据都不当作零',()=>{
  const a=row(120,12);
  for(const bad of [null,{},row(120,4,8,'else'),row(1,0,1,''),row(2,4),row(10,-1),row(null,0),
    row(0,NaN),row('0',0),row(0.5,0),{keys:['example'],impressions:0},{...row(0,0),keys:['example','more']}]){
    assert.deepEqual(pages(a,bad),[]);assert.deepEqual(pages(bad,a),[]);
  }
  assert.deepEqual(compare('page',[a],[]),[]);assert.deepEqual(compare('page',[],[a]),[]);
  assert.deepEqual(compare('page',[a,a],[row(0,0)]),[]);
  assert.deepEqual(compare('page',[a],[row(0,0),row(1,1)]),[]);
});

test('页面归零与点击跌至零区分，两个下降原因合并，风险优先',()=>{
  const [zero]=pages(row(50),row(0,0,0));
  assert.equal(zero.kind,'zero');assert.equal(zero.level,'high');
  assert.deepEqual(zero.after,{impressions:0,clicks:0,position:null});
  assert.deepEqual(pages(row(49),row(0,0)),[]);
  assert.deepEqual(words(row(50),row(0,0)),[]);
  const combined=pages(row(100,10),row(70,7));
  assert.equal(combined.length,1);
  assert.deepEqual(combined[0].reasons,['曝光下降 30.0%','点击下降 30.0%']);
  assert.equal(combined[0].dimension,'page');assert.equal(combined[0].key,'example');
  assert.equal(combined[0].kind,'drop');
  assert.deepEqual(pages(row(100,5),row(180,0)).map(e=>e.kind),['drop']);
  assert.deepEqual(pages(row(100,4),row(100,0)),[]);
  assert.deepEqual(words(row(100,10),row(70,7)),[]);
});

test('百分比基于原值判断，舍入到阈值的变动不会触发',()=>{
  assert.deepEqual(pages(row(10000),row(7001)),[]);
  assert.deepEqual(pages(row(10000),row(14999)),[]);
  assert.equal(pages(row(10000),row(15000))[0].kind,'rise');
  assert.deepEqual(pages(row(100),row(2,0),{...defaults,dropPct:100,minClicks:10}),[]);
  assert.equal(pages(row(100),row(1100),{...defaults,risePct:1000})[0].kind,'rise');
});

test('增长需要真实基数，点击 0 到 1 不算暴涨，搜索词和网页均可增长',()=>{
  for(const run of [pages,words]){
    assert.deepEqual(run(row(0,0),row(500,10)),[]);
    assert.deepEqual(run(row(49,5),row(500,20)),[]);
    assert.deepEqual(run(row(50,0),row(50,1)),[]);
    assert.deepEqual(run(row(50,4),row(50,8)),[]);
    const [event]=run(row(50,6),row(75,9));
    assert.equal(event.kind,'rise');assert.equal(event.level,'opportunity');assert.equal(event.reasons.length,2);
  }
});

test('仅搜索词对比有效平均排名，处理前十边界、浮点误差、缺失排名及 11–20 机会',()=>{
  assert.deepEqual(pages(row(100,5,3),row(100,5,15)),[]);
  assert.deepEqual(words(row(100,5,9),row(49,5,15)),[]);
  for(const bad of [0,null,'5',NaN,Infinity,-1]){
    assert.deepEqual(words(row(100,5,bad),row(100,5,19)),[]);
    assert.deepEqual(words(row(100,5,6),row(100,5,bad)),[]);
  }
  assert.equal(words(row(50,5,10),row(50,5,10.1))[0].level,'high');
  assert.equal(words(row(50,5,1.1),row(50,5,4.1))[0].kind,'rank');
  assert.deepEqual(words(row(50,5,5),row(50,5,7.999)),[]);
  const rank=words(row(50,5,9),row(100,10,13));
  assert.equal(rank.length,1);assert.equal(rank[0].kind,'rank');assert.equal(rank[0].reasons.length,2);
  for(const end of [11,20])assert.equal(words(row(50,5,21),row(50,5,end))[0].kind,'rise');
  for(const end of [10,20.1])assert.deepEqual(words(row(50,5,21),row(50,5,end)),[]);
  assert.deepEqual(words(row(50,5,20),row(50,5,15)),[]);
  assert.deepEqual(words(row(50,5,25),row(49,5,15)),[]);
});

test('风险等级排序，保留原始大小写，并且不修改输入行',()=>{
  const before=['ABC','abc','third'].map(k=>Object.freeze(row(100,5,10,k)));
  const after=[row(200,5,10,'ABC'),row(70,5,10,'abc'),row(0,0,0,'third')];
  const events=compare('page',Object.freeze(before),after);
  assert.deepEqual(events.map(e=>[e.key,e.level]),[['third','high'],['abc','medium'],['ABC','opportunity']]);
});
