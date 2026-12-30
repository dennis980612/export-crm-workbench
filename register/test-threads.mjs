import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mailThreads} from './threads.mjs';
import {analyze} from '../cloudmail/signals.mjs';

const site='orbit',buyer='buyer@example.test',tech='engineer@example.test';
const customer={site,id:1,email:buyer,company:'Example'};
function run(input,customers=[customer],brand=site){
  const groups=new Map();
  for(const [i,m] of input.entries()){
    const e={email:buyer,folder:'inbox',account:'sales@orbit.example.invalid',subject:'RFQ M12',uid:i,
      mid:'<'+i+'>',stage:'pending_quote',date:new Date(1000*i).toISOString(),...m};
    if(!groups.has(e.email))groups.set(e.email,[]);
    groups.get(e.email).unshift(e);
  }
  return mailThreads(brand,[...groups.keys()].map(email=>({email,key:email})),groups,customers);
}

test('同一封询盘投递到两个邮箱只生成一条需求，保留两条来源和之后的独立需求',async()=>{
  const rows=await run([{mid:'<same>'},{mid:'<same>',account:'info@orbit.example.invalid'},{mid:'<next>'}]);
  assert.equal(rows.length,2);
  assert.deepEqual(rows.map(r=>r.count).sort(),[1,2]);
});

test('CC 回信沿用旧主题，新型号单独归属，后续跟进以最近引用为准',async()=>{
  const input=[{cc:[tech],price:'USD 5'},{email:tech,refs:['<0>'],subject:'Specs'},
    {email:tech,refs:['<0>','<1>'],subject:'RE: RFQ M12',product:'M12',bodyModel:'M16',quantity:'50'},
    {email:tech,refs:['<2>','<0>','<1>'],subject:'Re: RFQ M12',bodyModel:'',product:'M12'}];
  const [newer,older,...others]=await run(input);
  assert.equal(others.length,0);
  assert.deepEqual([newer.count,newer.customer_id,newer.company,newer.product,newer.quantity,newer.price],
    [2,1,'Example','M16','50','']);
  assert.equal(newer.title,'M16');
  assert.equal(older.count,2);
  assert.equal(older.price,'USD 5');
  assert.deepEqual(older.keys,[buyer,tech]);
  assert.notEqual(newer.id,older.id);
  assert.equal((await run(input.slice(0,1)))[0].id,older.id);
});

test('企业同域无公司名称时仍可标注，其他地址核对，自有及系统地址排除',async()=>{
  const [t]=await run([{cc:[tech,'outside@else.test','no-reply@example.test','sales@orbit.example.invalid']}],[{...customer,company:''}]);
  assert.deepEqual(t.people.map(p=>p.kind),['contact','cc','review']);
  assert.equal(t.people[1].customer_id,null);
  const [conflict]=await run([{cc:[tech]}],[customer,{...customer,id:2,company:'Other',email:'b@example.test'}]);
  assert.equal(conflict.people[1].kind,'review');
  const [privateHost]=await run([{email:'a@gmail.com',cc:['b@gmail.com']}],[{...customer,email:'a@gmail.com'}]);
  assert.equal(privateHost.people[1].kind,'review');
});

test('同公司同规范主题归组，未知同域不默认合并，已抄送人员新需求保留归属',async()=>{
  const [next,unknown,original]=await run([{cc:[tech]},{email:'other@example.test',subject:'回复： Re: RFQ M12'},
    {email:'stranger@example.test'},{email:tech,subject:'RFQ M16'}],[customer,{...customer,email:'other@example.test',id:2}]);
  assert.equal(original.count,2);
  assert.equal(unknown.customer_id,null);
  assert.equal(unknown.stage,'review');
  assert.equal(next.customer_id,1);
  assert.equal(next.product,'M16');
});

test('陌生人同引用也隔离，不同品牌哈希隔离，系统及非客户往来不入列',async()=>{
  const input=[{refs:['<missing>']},{refs:['<missing>'],email:tech},{stage:'spam'},{stage:'supplier'},
    {email:'postmaster@example.test'},{site:'other'},{stage:'editor'},{stage:'excluded'}];
  const threads=await run(input,[]);
  assert.equal(threads.length,2);
  assert.notEqual(threads[0].id,threads[1].id);
  assert.match(threads[0].id,/^[0-9a-f]{64}$/);
  assert.notEqual(threads[0].id,(await run(input,[customer],'meadow'))[0].id);
});

test('相同主题的两次独立询价不并单，回复更改标题的型号也能拆分',async()=>{
  const input=[{price:'USD 5'},{quantity:'300'},{subject:'Re: RFQ M16',bodyModel:'',refs:['<1>']}];
  const rows=await run(input);
  assert.equal(rows.length,3);
  assert.equal(rows[0].product,'M16');
  assert.equal(rows[1].quantity,'300');
  assert.equal(rows[1].price,'');
  assert.equal(rows[2].price,'USD 5');
});

test('旧标题的型号和数量不会带入新需求摘要或下一封无型号的回复',async()=>{
  const events=['Please quote M12 50 pcs.','Please quote M16 200 pcs.','Please confirm delivery.'].map((text,i)=>{
    const source={site,folder:'inbox',account:'sales@orbit.example.invalid',from:i?tech:buyer,subject:(i?'Re: ':'')+'RFQ M12 50 pcs'};
    return {...source,...analyze({...source,text}),refs:i?['<'+(i-1)+'>']:[],cc:i?[]:[tech]};
  });
  const [latest,original]=await run(events);
  assert.equal(latest.product,'M16');
  assert.equal(latest.quantity,'200 pcs');
  assert.equal(latest.customer_id,1);
  assert.doesNotMatch([latest.summary,...latest.events.map(e=>e.summary)].join(' '),/M12|50 pcs/);
  assert.equal(original.quantity,'50 pcs');
});

test('铝材牌号变化和时间线限制',async()=>{
  const [next,original]=await run([{subject:'6061'},...Array.from({length:24},(_,i)=>({
    subject:'Re: 6061',refs:['<0>','<'+i+'>'],bodyModel:i?'':'6063'}))]);
  assert.equal(next.count,24);
  assert.equal(next.events.length,20);
  assert.equal(next.product,'6063');
  assert.equal(next.events[0].date,next.last);
  assert.equal(original.product,'6061');
});
