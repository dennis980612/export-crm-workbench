'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const context={};
vm.runInNewContext(readFileSync(path.join(__dirname,'ui/export-data.js'),'utf8'),context);
const {exportQuoteData:build,exportQuantities:quantity}=context;
const site='orbit',draft={draft:true};
const client={site,name:'Anna',company:'Demo Ltd',country:'Germany',email:'buyer@example.invalid',phone:'555',
  note:'private-customer',grade:'private-grade',bank:'private-bank'};
const line={name:'Widget',qty:'3',unit_price:'.335',discount:'10',tax:'5',total:'0.96',
  description:'private-spec',unit_cost:'private-cost',supplier_name:'private-vendor',fx_rate:'private-rate'};
const saved={site,id:12,number:'Q-SAMPLE',revision:3,status:'sent',is_latest:true,expired:false,
  currency:'USD',created:'2026-05-07 10:00:00',valid_until:'2026-06-10',terms:'Standard packaging',
  net:'0.91',tax_amount:'0.05',total:'0.96',items:[line],note:'private-note',quoteImages:['private-file']};
const fresh=(currency='USD',qty='1',unit_price='1')=>({site,currency,items:[{name:'Módulo',qty,unit_price}]});

test('saved revision: three rounds, no private fields or object references',()=>{
  const snapshot=JSON.stringify(saved);
  const out=build(saved,client,site);
  assert.equal(out.flags,'ISSUED');
  assert.equal(out.brand,'ORBIT');
  assert.equal(out.issued_on,'2026-05-07');
  assert.equal(out.total,'0.96');
  assert.equal(out.items[0].unit_price,'0.335');
  assert.equal(out.words,'Zero US Dollars and Ninety-Six Cents Only.');
  assert.equal(out.buyerAddress,'Germany');
  assert.doesNotMatch(JSON.stringify(out),/private/);
  out.items[0].name='Changed';
  assert.equal(JSON.stringify(saved),snapshot);
  const other=build({...saved,is_latest:false,expired:true,status:'draft'},client,site);
  assert.equal(other.flags,'SUPERSEDED / EXPIRED / DRAFT');
});
test('unsaved quote preserves precision, quantities and singular / plural currency words',()=>{
  const q=fresh('EUR','001.5','1.010000');
  const result=build(q,client,site,draft);
  assert.equal(result.flags,'DRAFT');assert.equal(result.number,'');assert.equal(result.revision,0);
  assert.equal(result.total,'1.52');assert.equal(result.words,'One Euro and Fifty-Two Cents Only.');
  assert.equal(result.items[0].unit_price,'1.01');
  const words=(currency,amount)=>build(fresh(currency,'1',amount),client,site,draft).words;
  assert.equal(words('USD','1234.01'),'One Thousand Two Hundred Thirty-Four US Dollars and One Cent Only.');
  assert.equal(words('CNY','0'),'Zero Chinese Yuan Only.');
  assert.equal(words('CNY','5.50'),'Five Chinese Yuan and Fifty Fen Only.');
  assert.equal(words('CAD','10.10'),'Ten Canadian Dollars and Ten Cents Only.');
  assert.equal(words('AUD','1.00'),'One Australian Dollar Only.');
  assert.equal(words('GBP','1.01'),'One Pound Sterling and One Penny Only.');
  assert.equal(words('GBP','2.40'),'Two Pounds Sterling and Forty Pence Only.');
  assert.equal(words('JPY','90.00'),'Ninety Japanese Yen Only.');
  assert.equal(words('USD','.995'),'One US Dollar Only.');
  const huge=build(fresh('USD','999999999999','999999999999'),client,site,draft);
  assert.equal(huge.total,'999999999998000000000001.00');
  assert.match(huge.words,/Sextillion.*One US Dollars Only\.$/);
  assert.doesNotMatch(huge.words,/undefined/);
});
test('customer labels, no cross-site fallback, invalid inputs and stored discrepancies',()=>{
  const ta='meadow';
  const out=build({...saved,site:ta},{...client,site:ta,company:''},ta);
  assert.equal(out.buyerName,'Anna');assert.equal(out.brand,'Meadow');
  assert.throws(()=>build(saved,client,ta),/品牌/);
  assert.throws(()=>build(saved,{...client,site:ta},site),/品牌/);
  assert.throws(()=>build({...saved,site:'beacon'},{...client,site:'beacon'},'beacon'),/品牌/);
  for(const key of ['net','tax_amount','total']){
    assert.throws(()=>build({...saved,[key]:'0.01'},client,site),/不一致/);
    assert.throws(()=>build({...saved,[key]:undefined},client,site),/不一致/);
  }
  for(const patch of [{total:'1.02'},{total:undefined},{qty:'0'},{tax:'100.000001'},{discount:'101'},
    {name:''},{qty:'1e2'},{unit_price:'-1'},{unit_price:'0.9999999'},{unit_price:''}])
    assert.throws(()=>build({...saved,items:[{...line,...patch}]},client,site));
  assert.throws(()=>build({...saved,items:[]},client,site));
  assert.throws(()=>build({...saved,currency:'RMB'},client,site));
  assert.throws(()=>build({...fresh(),total:'2.00'},client,site,draft),/不一致/);
});
test('mixed units stay separate, decimal quantities retain six places, multiple lines add their rounded totals',()=>{
  const q=fresh();
  q.items=[{name:'Part',qty:'1.5',unit_price:'.5',tax:'10'},
    {name:'Material',qty:'.000001',unit_price:'100000'},
    {name:'Part 2',qty:'2.5',unit_price:'15',discount:'100'}];
  const out=build(q,client,site,draft);
  assert.equal(out.net,'0.85');assert.equal(out.tax_amount,'0.08');assert.equal(out.total,'0.93');
  assert.equal(quantity(out.items),'4.000001 pcs');
  out.items[1].unit='kg';
  assert.equal(quantity(out.items),'4 pcs / 0.000001 kg');
  assert.equal(quantity([{qty:'0.1',unit:'m'},{qty:'0.2',unit:'m'},{qty:'1',unit:'set'},{qty:'8',unit:'kg'}]),'0.3 m / 1 set / 8 kg');
});
