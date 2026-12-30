import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import template from './config.example.json' with {type:'json'};
import { check, newKeys, provision, unused, validate } from './setup.mjs';
import { recovery } from '../core/archives.mjs';

test('离线模板、占位符与冲突保护',async()=>{
  check();
  assert.throws(()=>validate(template,true));
  assert.throws(()=>validate({...template,issuer:'https://team.cloudflareaccess.com/other'}));
  assert.throws(()=>validate({...template,ai:true}));
  assert.throws(()=>validate({...template,enabled:['orbit']}));
  assert.throws(()=>validate({...template,content:true,enabled:['unknown']}));
  await assert.rejects(unused(async()=>[{id:template.project}],[template.project]),/同名/);
  assert.equal(new Set(Object.values(newKeys())).size,4);
});

test('完整首装演练，仅使用内存账本、模拟 API 和随机临时密钥',async()=>{
  const c={...template,content:true,analytics:true,ai:true},keys=newKeys();
  const id=()=>randomBytes(16).toString('hex'),workers={},dbs={},records={},configs={};
  let uploaded=false,scheduled=false,consuming=false;
  const api=async(method,path,data)=>{
    if(path==='/workers/workers'&&method==='POST'){
      assert.deepEqual(data.subdomain,{enabled:false,previews_enabled:false});
      return workers[data.name]={name:data.name,id:id()};
    }
    if(path==='/d1/database'&&method==='POST'){
      const uuid=randomUUID();dbs[uuid]=new DatabaseSync(':memory:');
      return {uuid,name:data.name};
    }
    if(path.endsWith('/query')&&method==='POST'){
      const db=dbs[path.split('/')[3]];
      if(data.params||data.sql.startsWith('SELECT'))return [{success:true,results:db.prepare(data.sql).all(...(data.params||[]))}];
      db.exec(data.sql);return [{success:true,results:[]}];
    }
    if(path==='/queues'&&method==='POST')return {queue_name:data.queue_name,queue_id:id()};
    if(path.endsWith('/versions?deploy=true')&&method==='POST'){
      const name=Object.values(workers).find(w=>w.id===path.split('/')[3]).name;
      assert.equal(data.main_module,data.modules[0].name);
      assert.equal(Buffer.from(data.modules[0].content_base64,'base64').toString(),name);
      configs[name]=data.bindings;
      return {};
    }
    if(method==='GET'&&path.endsWith('/settings'))return {bindings:configs[path.split('/')[3]]};
    if(method==='POST'&&path.endsWith('/consumers')){consuming=data.script_name===c.project;return {};}
    if(method==='PUT'&&path.endsWith('/schedules')){scheduled=data[0].cron==='* * * * *';return {};}
    throw Error('unexpected operation');
  };
  const names=[c.project,c.project+'-content'];
  const script=Object.fromEntries(names.map(n=>[n,n]));
  try{
    await provision(c,keys,script,api,async()=>{uploaded=true},(key,row)=>{
      assert.ok(!records[key]);records[key]=row;
    });
    assert.ok(uploaded&&scheduled&&consuming);
    const ids=records['complete.json'].ids;
    assert.equal(Object.keys(ids).length,4);
    const dir=configs[c.project];
    assert.equal(dir.length,18);
    assert.equal(dir.find(b=>b.name==='ENABLED').text,'');
    assert.deepEqual(configs[names[1]],[{name:'CMS',type:'d1',database_id:ids.CMS}]);
    for(const value of Object.values(keys))assert.ok(!JSON.stringify(records).includes(value));
    const DB={prepare:sql=>({bind:k=>({first:async()=>dbs[ids.DB].prepare(sql).get(k)})})};
    assert.ok(Buffer.from(await recovery({...keys,DB})).equals(Buffer.from(keys.recovery,'base64')));
    await assert.rejects(recovery({...newKeys(),DB}));
  }finally{for(const db of Object.values(dbs))db.close();}
});
