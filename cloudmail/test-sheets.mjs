import assert from 'node:assert/strict';
import {test} from 'node:test';
import {crc32,deflateRawSync} from 'node:zlib';
import {sheetText} from './sheets.mjs';

const read=(ext,bytes)=>sheetText({name:'test.'+ext,bytes:Buffer.from(bytes)});
const bad=(ext,bytes)=>assert.rejects(read(ext,bytes),/^Error: SHEET$/);

function zip(object,method=8,short=false){
  const files=[],index=[];
  let offset=0;
  for(const [path,xml] of Object.entries(object)){
    const data=Buffer.from(xml),name=Buffer.from(path),packed=method?deflateRawSync(data):data;
    const head=Buffer.alloc(30);
    head.writeUInt32LE(0x04034b50);head.writeUInt16LE(20,4);head.writeUInt16LE(method,8);
    head.writeUInt32LE(crc32(data),14);head.writeUInt32LE(packed.length,18);
    head.writeUInt32LE(data.length-(short?1:0),22);head.writeUInt16LE(name.length,26);
    const rec=Buffer.alloc(46);
    rec.writeUInt32LE(0x02014b50);head.copy(rec,6,4,30);rec.writeUInt32LE(offset,42);
    files.push(head,name,packed);index.push(rec,name);offset+=head.length+name.length+packed.length;
  }
  const end=Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50);end.writeUInt16LE(index.length/2,8);end.writeUInt16LE(index.length/2,10);
  const central=Buffer.concat(index);
  end.writeUInt32LE(central.length,12);end.writeUInt32LE(offset,16);
  return Buffer.concat([...files,central,end]);
}

const workbook={
  'xl/workbook.xml':'<workbook><sheets><sheet r:id="A"/><sheet state="hidden" r:id="B"/></sheets></workbook>',
  'xl/_rels/workbook.xml.rels':'<Relationships><Relationship Id="A" Type="test/worksheet" Target="/xl/worksheets/sheet1.xml"/>'+
    '<Relationship Id="B" Type="test/worksheet" Target="worksheets/sheet2.xml"/></Relationships>',
  'xl/worksheets/sheet1.xml':'<worksheet><cols><col min="2" max="2" hidden="1"/></cols><sheetData>'+
    '<row><c r="A1" t="s"><v>0</v></c><c r="B1" t="inlineStr"><is><t>hidden</t></is></c>'+
    '<c r="C1" t="inlineStr"><is><t>数量</t></is></c><c r="D1" t="s"><v>1</v></c></row>'+
    '<row hidden="true"><c r="A2" t="str"><v>hidden</v></c></row>'+
    '<row><c r="A3" t="s"><v>2</v></c><c r="C3"><v>125</v></c><c r="D3" s="1"><v>2.50</v></c>'+
    '<c r="E3"><f>SUM(A3:D3)</f><v>99999</v></c></row></sheetData></worksheet>',
  'xl/sharedStrings.xml':'<sst><si><t>Part &amp; model</t></si><si><t>Unit Price</t></si><si><r><t>M</t></r><r><t>12</t></r></si></sst>',
  'xl/styles.xml':'<styleSheet><numFmts><numFmt numFmtId="164" formatCode="&quot;USD&quot;0.00"/></numFmts><cellXfs><xf numFmtId="0"/><xf numFmtId="164"/></cellXfs></styleSheet>',
  'xl/worksheets/sheet2.xml':'<worksheet><sheetData><row><c t="str"><v>secret</v></c></row></sheetData></worksheet>'
};

const u16=n=>{const b=Buffer.alloc(2);b.writeUInt16LE(n);return b;};
const u32=n=>{const b=Buffer.alloc(4);b.writeUInt32LE(n);return b;};
const rec=(id,...parts)=>Buffer.concat([u16(id),u16(Buffer.concat(parts).length),...parts]);
const bof=type=>rec(0x809,u16(0x600),u16(type),Buffer.alloc(12));
const eof=rec(0x0a);
const str=text=>Buffer.concat([u16(text.length),Buffer.from([1]),Buffer.from(text,'utf16le')]);
function biff(mini=false){
  const all=Buffer.alloc(512*11),header=all.subarray(0,512),fat=all.subarray(512,1024),dir=all.subarray(1024,1536);
  Buffer.from('d0cf11e0a1b11ae1','hex').copy(header);
  header.writeUInt16LE(3,26);header.writeUInt16LE(0xfffe,28);
  header.writeUInt16LE(9,30);header.writeUInt16LE(6,32);
  header.writeUInt32LE(1,44);header.writeUInt32LE(1,48);header.writeUInt32LE(4096,56);
  header.writeUInt32LE(mini?2:0xfffffffe,60);header.writeUInt32LE(mini?1:0,64);
  header.fill(255,80);fat.fill(255);fat.writeUInt32LE(0xfffffffd,0);fat.writeUInt32LE(0xfffffffe,4);
  function entry(p,name,type,start,size){
    dir.write(name,p,'utf16le');dir.writeUInt16LE(name.length*2+2,p+64);dir[p+66]=type;
    dir.writeUInt32LE(start,p+116);dir.writeUInt32LE(size,p+120);
  }
  entry(0,'Root Entry',5,mini?3:0xfffffffe,mini?512:0);
  entry(128,'Workbook',2,mini?0:2,mini?256:4096);
  const global=offset=>Buffer.concat([bof(5),rec(0x85,u32(offset),u16(0),Buffer.from([1,0,65])),
    rec(0xfc,u32(2),u32(2),str('型号'),str('M12')),eof]);
  const price=Buffer.alloc(8);price.writeDoubleLE(1.25);
  const doc=Buffer.concat([global(global(0).length),bof(0x10),
    rec(0xfd,u16(0),u16(0),u16(0),u32(0)),rec(0x204,u16(0),u16(1),u16(0),str('Qty')),
    rec(0xfd,u16(1),u16(0),u16(0),u32(1)),rec(0x27e,u16(1),u16(1),u16(0),u32((100<<2)|2)),
    rec(0x203,u16(1),u16(2),u16(0),price),eof]);
  if(mini){
    fat.writeUInt32LE(0xfffffffe,8);fat.writeUInt32LE(0xfffffffe,12);
    for(let n=0;n<4;n++)all.writeUInt32LE(n===3?0xfffffffe:n+1,1536+4*n);
    doc.copy(all,2048);
  }else{
    for(let n=2;n<10;n++)fat.writeUInt32LE(n===9?0xfffffffe:n+1,4*n);
    doc.copy(all,1536);
  }
  return all;
}
test('CSV quotes, delimiter, GBK, literal formula protection and limits',async()=>{
  assert.equal(await read('csv','Model;Qty;Price\r\n"M12, panel";200;2.25\r\n=HYPERLINK(test);;4'), 'Model\tQty\tPrice\nM12, panel\t200\t2.25\n\t\t4');
  assert.equal(await read('csv',Buffer.from([0xd6,0xd0,0xce,0xc4])), '中文');
  await bad('csv','"missing');
  await bad('csv','a,'.repeat(70));
  assert.equal((await read('csv','A,1\n'.repeat(650))).split('\n').length,500);
});
test('OOXML stored/deflated, format hints, visible literals only',async()=>{
  for(const method of [0,8])assert.equal(await read('xlsx',zip(workbook,method)),'Part & model\t\t数量\tUnit Price\nM12\t\t125\tUSD 2.5');
});
test('malformed and unsafe workbook parts',async()=>{
  for(const props of [{'../test':'bad'},{'xl/vbaProject.bin':'bad'},{'xl/styles.xml':'<!DOCTYPE x>'},
      {'xl/_rels/workbook.xml.rels':'<Relationship Id="A" Type="test/worksheet" Target="https://bad.invalid"/>'},
      {'xl/worksheets/sheet1.xml':'x'.repeat(1024*1024+1)}])await bad('xlsx',zip({...workbook,...props}));
  await bad('xlsx',zip(workbook,8,true));await bad('xlsx','not a valid book');
});
test('BIFF8 compressed integer, IEEE number, SST, normal and mini streams',async()=>{
  for(const mini of [true,false])assert.equal(await read('xls',biff(mini)),'型号\tQty\nM12\t100\t1.25');
  const cycle=biff();cycle.writeUInt32LE(2,520);await bad('xls',cycle);
});
