import test from 'node:test';
import assert from 'node:assert/strict';
import {parseCRMCSV,exportCRMCSV} from './csv.mjs';

const site='meadow',bytes=s=>new TextEncoder().encode(s);
const parse=(s,brand=site)=>parseCRMCSV(brand,bytes(s));
const bad=fn=>assert.throws(fn,e=>e.publicStatus===400&&/[\u4e00-\u9fff]/.test(e.message));
const header='品牌,联系人,邮箱';
const c={site,id:1,name:'Anne "A", 张',email:'a@example.org',phone:'+86 123',company:'@工厂',country:'中国',
  note:'=1+1\r\n多行 "备注"',grade:'B',created:'2026-01-01 09:00:00'};
const d={site,id:2,customer_id:1,title:"'-M12",stage:'review',source:'web',next_step:'确认',due:'2026-12-31',
  note:'-1',specs:{drawing:'图 1',alloy:'6063',finish:'',first_qty:'20',annual_qty:'2,000 kg'},aging:'warning',
  stage_since:'2026-01-01',created:c.created};
const log={site,id:3,deal_id:2,channel:'phone',text:'  =Call',next_step:'@核对',due:d.due,created:c.created};
const item={name:'=1+2',qty:'2',unit_price:'2.15',discount:'0',tax:'0',total:'4.30'};
const quote={site,id:4,deal_id:2,number:'QB-202601-0001',revision:1,is_latest:false,status:'sent',expired:true,
  valid_until:d.due,currency:'USD',items:[item,item],net:'8.60',tax_amount:'0.00',total:'8.60',terms:'ok',note:'-1',created:c.created};
const records={customers:[c],deals:[d],logs:[log],quotes:[{...quote,id:5,is_latest:true,revision:2,items:[item]},quote]};

test('templates, old headers, aliases, multiline fields, blanks and duplicate input rows',()=>{
  assert.equal(exportCRMCSV('orbit','template'),'\ufeff品牌,联系人,公司,邮箱,电话,国家,客户备注,客户等级,询盘标题,阶段,来源,下一步,跟进日期,询盘备注,规格,型号,材质,尺寸,数量\r\n');
  assert.match(exportCRMCSV(site,'template'),/图纸,材料,表面处理,首单数量,年用量\r\n$/);
  const line=' ORBIT.example.invalid , Alice , A@EXAMPLE.ORG , "quote",M12,"1,200"';
  const rows=parse('\ufeffSite, 联系人,邮箱,客户备注,询盘标题,数量\r\n'+line+'\n\n'+line,'orbit');
  assert.equal(rows.length,2);
  assert.equal(rows[0].customer.email,'a@example.org');
  assert.equal(rows[0].customer.grade,'');
  assert.equal(rows[0].deal.specs.qty,'1,200');
  assert.equal(rows[0].deal.source,'manual');
  assert.equal(rows[0].deal.stage,'new');
  assert.equal(parse("brand,联系人,邮箱,公司\rmeadow,A,a@example.org,'+literal")[0].customer.company,"'+literal");
  const old=exportCRMCSV(site,'customers',records).replace('客户等级,','').replace(',B,1,',',1,');
  assert.equal(parse(old)[0].customer.phone,c.phone);
});

test('reversible escaping, site isolation and detailed labels on customer / deal exports',()=>{
  for(const resource of ['customers','deals']){
    const raw=exportCRMCSV(site,resource,records);
    assert.ok(raw.startsWith('\ufeff'));
    assert.ok(raw.endsWith('\r\n'));
    assert.ok(raw.includes("'+86 123")&&raw.includes("'@工厂")&&raw.includes("'=1+1"));
    const [{customer,deal}]=parse(raw);
    const {site:_,id,created,...fields}=c;
    assert.deepEqual(customer,fields);
    if(resource==='customers')assert.equal(deal,null);
    else{
      assert.equal(deal.title,d.title);
      assert.equal(deal.stage,'review');
      assert.equal(deal.source,'web');
      assert.equal(deal.note,'-1');
      assert.deepEqual(deal.specs,d.specs);
    }
  }
  for(const resource of ['customers','deals','due','logs','quotes']){
    assert.equal(exportCRMCSV('orbit',resource,records).split('\r\n').length,2);
  }
});

test('due excludes closed and future records, orders by date using Beijing calendar',()=>{
  const today=new Date(Date.now()+8*3600000).toISOString().slice(0,10);
  const deals=[['新',today,'new'],['未到','9999-12-31','waiting'],['旧','2000-01-01','review'],
    ['完','2000-01-02','won'],['关',today,'lost']].map(([title,due,stage],i)=>({...d,id:i+1,title,due,stage}));
  assert.deepEqual(parse(exportCRMCSV(site,'due',{customers:[c],deals})).map(r=>r.deal.title),['旧','新']);
});

test('one row per deal participant without duplicating deals or quotes',()=>{
  const member={...c,id:7,name:'=Q',email:'q@example.org'};
  const deal={...d,contacts:[{customer_id:c.id,role:'procurement'},{customer_id:member.id,role:'finance'}]};
  const shared={...records,customers:[c,member],deals:[deal]};
  const rows=exportCRMCSV(site,'contacts',shared).trimEnd().split('\r\n');
  assert.equal(rows.length,3);
  assert.match(rows[1],/采购,是$/);
  assert.match(rows[2],/7,'=Q,.*q@example.org,.*财务,否$/);
  for(const key of ['deals','quotes'])assert.equal(exportCRMCSV(site,key,shared),exportCRMCSV(site,key,records));
  assert.match(exportCRMCSV(site,'contacts',records),/其他,是\r\n$/);
  assert.equal(exportCRMCSV('orbit','contacts',shared).split('\r\n').length,2);
  bad(()=>exportCRMCSV(site,'contacts',{...shared,customers:[c,{...member,site:'orbit'}]}));
});

test('logs and every quote revision with exact line amounts and formula protection',()=>{
  const logs=exportCRMCSV(site,'logs',records);
  assert.ok(logs.includes("电话,'  =Call,'@核对"));
  const quotes=exportCRMCSV(site,'quotes',records);
  assert.equal(quotes.split('\r\n').length,5);
  assert.ok(quotes.includes('QB-202601-0001,2,是'));
  assert.ok(quotes.includes('QB-202601-0001,1,否'));
  assert.ok(quotes.includes("已发出,2026-12-31,是,USD,2,'=1+2,2,2.15,0,0,4.30,8.60,0.00,8.60,ok,'-1"));
});

test('invalid brand, aliases, malformed fields, UTF-8 and import limits reject the entire input',()=>{
  const row='meadow,A,a@example.org';
  for(const input of ['',header,header+'\n'+row+'\norbit,B,b@example.org',header+'\n'+row+',',
    header+'\nMEADOW,A',header+'\nMEADOW,,a@example.org',header+'\n'+row+'\0',header+'\nMEADOW,A,"open',
    header+'\nMEADOW,A,"x"y',header+',针数\n'+row+',1',header+',SITE\n'+row+',meadow',header+',邮箱\n'+row+',a@example.org']){
    bad(()=>parse(input));
  }
  bad(()=>parseCRMCSV(site,new Uint8Array([255])));
  bad(()=>parseCRMCSV(site,new Uint8Array(3*1024*1024+1)));
  bad(()=>exportCRMCSV(site,'letters',records));
  bad(()=>exportCRMCSV('__proto__','template'));
  bad(()=>exportCRMCSV(site,'deals',{customers:[],deals:[d]}));
  assert.equal(parse(header+('\n'+row).repeat(1000)).length,1000);
  bad(()=>parse(header+('\n'+row).repeat(1001)));
  bad(()=>parse(header+'\n'+row+'\n'.repeat(1001)));
});
