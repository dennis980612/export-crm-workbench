import test from 'node:test';
import assert from 'node:assert/strict';
import {extractCandidates as extract,sheetOffers} from './extract.mjs';
import {attachmentText} from './documents.mjs';

test('only one card identity, with unlabeled text left for review',()=>{
  const values=['ALEX LEE','ACME TEST COMPONENTS','Procurement Manager','alex@example.invalid','Tel: +1 202 555 0144','IBAN: 000000000000000','<script>unsafe()</script>'];
  const r=extract({answers:{card:{value:values}}},'card');
  assert.deepEqual(r.card,{email:'alex@example.invalid',phone:'+1 202 555 0144'});
  assert.deepEqual(r.unlabelled,values.slice(0,3));
  assert.deepEqual(extract({answers:{card:{value:[...values,'Email: someone@different.invalid']}}}),{});
  assert.deepEqual(extract({answers:{card:{value:['Name: Sales','Email: sales@orbit.example.invalid']}}}),{});
});
test('drawing keeps callout units and unique revision, never interprets financial instructions',()=>{
  const a=extract({answers:{drawing:{value:['Rev B','Material: Brass','Material: Brass','Tolerance: +/-0.15 mm','Finish: Nickel plated','Rev B','model: account number 1234']},code:{value:['M12-X']},sizes:{value:['20.50 mm']}}},'drawing');
  assert.deepEqual(a.drawing,[['revision','B'],['material','Brass'],['tolerance','+/-0.15 mm'],['finish','Nickel plated'],['model','M12-X'],['dimensions','20.50 mm']]);
});
test('cost candidates require a complete aligned row with currency, quantity, unit and price',()=>{
  const r=extract({answers:{offers:{value:['M12-X | 350 pcs | USD | 30.85','M12-X | 700 pcs | USD | 27.90/pc','M12-X | 350 pcs | USD | 30.85','M12-X | 300 pcs | USD | 10/kg','M12-X | 150 | EUR | 8','M12-X | 20 pcs | $ | 9','M12-X | 200 pcs | USD | 12/100pcs']}}});
  assert.deepEqual(r.offers.map(o=>[o.model,o.qty,o.unit,o.currency,o.unit_cost]),[['M12-X','350','pcs','USD','30.85'],['M12-X','700','pcs','USD','27.90']]);
});
test('use the existing literal sheet parser with explicit headers and totals',async()=>{
  const file={name:'cost.csv',bytes:new TextEncoder().encode('型号,数量,单位,单价(CNY),金额\nM12-X,350,件,20.00,7000\nM12-X,700,件,18,999\nM12-X,150,件,=PI(),900')};
  const cost=sheetOffers(await attachmentText(file));
  assert.equal(cost.length,1);assert.equal(cost[0].currency,'CNY');
  for(const s of ['M12-X\t350 pcs\tUSD 2','model\tquantity\tunit price\nM12-X\t350 pcs\t2.33','Model\tQty\tUnit Price (USD)\nM12-X\t3 pcs\t2.00\nM12-X\t8 pcs\tEUR 4'])assert.deepEqual(sheetOffers(s),[]);
  assert.equal(sheetOffers('Model\tQty\tUnit Price (USD)\nM12-X\t3\t2.00')[0].unit,'未标单位');
});
