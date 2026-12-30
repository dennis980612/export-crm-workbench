import test from 'node:test';
import assert from 'node:assert/strict';
import {deflateSync} from 'node:zlib';
import {attachmentText} from './documents.mjs';
import {analyze} from '../cloudmail/signals.mjs';
const box={site:'orbit',account:'sales@orbit.example.invalid',from:'sales@orbit.example.invalid',to:'buyer@example.org',folder:'sent'};
function mockPdf(data){
  const bytes=deflateSync(Buffer.from(data));
  return {name:'Quotation.pdf',bytes:Buffer.concat([Buffer.from('%PDF-1.7\n1 0 obj\n<< /Length '+bytes.length+' /Filter /FlateDecode >>\nstream\n'),bytes,Buffer.from('\nendstream\nendobj\n%%EOF')])};
}
test('read only a bounded text PDF stream, keep table columns and direction',async()=>{
  let content='';
  for(const [n,row] of [['Model','Qty','Unit Price USD','Amount'],['M12-A','500','2.50','1250.00']].entries())
    for(const [i,value] of row.entries())content+='BT /F1 10 Tf 1 0 0 1 '+(40+100*i)+' '+(790-n*24)+' Tm ('+value+') Tj ET\n';
  const file=mockPdf(content),text=await attachmentText(file);
  assert.ok(text.includes('M12-A\t500\t2.50\t1250.00'));
  const data={...box,subject:'Quotation',text:'Please see our quotation attached.',attachments:[{name:file.name,text}]};
  const result=analyze(data);
  assert.equal(result.price,'USD 2.50');
  assert.equal(result.quantity,'500');
  assert.equal(analyze({...data,folder:'inbox',from:data.to,to:data.from}).price,'');
});
test('ignore PDFs without text and refuse unrelated binary attachments',async()=>{
  const warnings=[];
  assert.equal(await attachmentText(mockPdf('q /Img Do Q'),warnings),'');
  assert.match(warnings.join(''),/OCR/);
  await assert.rejects(attachmentText({bytes:new Uint8Array([0,1]),name:'data.exe'}));
  await assert.rejects(attachmentText({bytes:new Uint8Array(2*1024*1024),name:'file.pdf'}));
});

function pdfFile(pages,extra=[],name='ORBIT_PI_20300101.pdf'){
  const objects=[];
  const add=(id,dictionary,bytes)=>{
    const data=bytes?Buffer.concat([Buffer.from(' /Length '+bytes.length+' >>\nstream\n'),bytes,Buffer.from('\nendstream')]):Buffer.from(' >>');
    objects.push(Buffer.concat([Buffer.from(id+' 0 obj\n<< '+dictionary),data,Buffer.from('\nendobj\n')]));
  };
  add(1,'/Type /Catalog /Pages 2 0 R');
  add(2,'/Type /Pages /Count '+pages.length+' /Kids ['+pages.map((_,i)=>3+i*2+' 0 R').join(' ')+']');
  for(const [i,content] of pages.entries()){
    add(3+i*2,'/Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 20 0 R >> >> /Contents '+(4+i*2)+' 0 R');
    add(4+i*2,'/Filter /FlateDecode',deflateSync(Buffer.from(content)));
  }
  if(!extra.length)add(20,'/Type /Font /Subtype /Type1 /BaseFont /Helvetica');
  for(const obj of extra)add(...obj);
  const header=Buffer.from('%PDF-1.6\n');
  let pos=header.length;
  const entries=Array(25).fill('0000000000 65535 f \n');
  for(const obj of objects){
    entries[Number.parseInt(obj.toString('ascii',0,5))]=String(pos).padStart(10,'0')+' 00000 n \n';
    pos+=obj.length;
  }
  const ending=Buffer.from('xref\n0 25\n'+entries.join('')+'trailer\n<< /Size 25 /Root 1 0 R >>\nstartxref\n'+pos+'\n%%EOF');
  return {name,bytes:Buffer.concat([header,...objects,ending])};
}
const quote=text=>analyze({...box,subject:'Quotation',text:'Here is the quotation.',attachments:[{name:'PI_01.pdf',text}]});
test('multiple compressed pages, relative columns, TJ word spacing, typed PI and an image over 1 MiB',async()=>{
  const page=(model,qty,unit,total)=>'BT /F1 10 Tf 30 700 Td (Part No) Tj 130 0 Td (Qty) Tj 90 0 Td [(Unit) -300 (Price USD)] TJ 125 0 Td (Amount) Tj ET\n'+
    'BT /F1 10 Tf 30 675 Td ('+model+') Tj 130 0 Td ('+qty+') Tj 90 0 Td ('+unit+') Tj 125 0 Td ('+total+') Tj ET';
  const file=pdfFile([page('M12',10,'2.50','25.00'),page('M16',24,'3.15','75.60')],
    [[20,'/Type /Font /Subtype /Type1 /BaseFont /Helvetica'],[21,'/Subtype /Image /Width 1200 /Height 1000 /BitsPerComponent 8 /ColorSpace /DeviceGray',Buffer.alloc(1200000)]]);
  const warnings=[],text=await attachmentText(file,warnings);
  assert.match(text,/M12\t10\t2\.50\t25\.00/);
  assert.match(text,/M16\t24\t3\.15\t75\.60/);
  assert.equal(quote(text).price,'USD 2.50 | USD 3.15');
  assert.deepEqual(warnings,[]);
  await assert.rejects(attachmentText({...file,bytes:new Uint8Array(4*1024*1024+1)}));
});
test('embedded ToUnicode bfchar and bfrange map CID glyphs, missing mapping never invents prices',async()=>{
  const cmap='begincmap\n2 beginbfchar\n<0001> <4E2D>\n<0002> <6587>\nendbfchar\n1 beginbfrange\n<0003> <000C> <0030>\nendbfrange\nendcmap';
  const font=[20,'/Type /Font /Subtype /Type0 /Encoding /Identity-H /ToUnicode 21 0 R'];
  const pages=['BT /F1 10 Tf 1 0 0 1 32 600 Tm <00010002000400050006> Tj ET'];
  const result=await attachmentText(pdfFile(pages,[font,[21,'/Filter /FlateDecode',deflateSync(cmap)]]));
  assert.equal(result,'中文123');
  const ranged=cmap.replace('<0003> <000C> <0030>','<0004> <0006> [<0031><0032><0033>]');
  assert.equal(await attachmentText(pdfFile(pages,[font,[21,'',Buffer.from(ranged)]])),'中文123');
  const warnings=[];
  assert.equal(await attachmentText(pdfFile(pages,[font]),warnings),'');
  assert.match(warnings.join(''),/字体|编码/);
});
test('skip encrypted PDFs and flag partially legible files for manual review',async()=>{
  const file=pdfFile(['BT /F1 12 Tf (Quotation) Tj ET','q /Image1 Do Q']);
  const warnings=[];
  assert.match(await attachmentText(file,warnings),/Quotation/);
  assert.match(warnings.join(''),/部分|OCR/);
  const encrypted={...file,bytes:Buffer.concat([file.bytes,Buffer.from('\n/Encrypt 17 0 R')])};
  await assert.rejects(attachmentText(encrypted,warnings));
  assert.match(warnings.join(''),/加密/);
});

test('page-local font names and divided content preserve distinct order numbers',async()=>{
  const font=ref=>'/Type /Font /Subtype /Type0 /Encoding /Identity-H /ToUnicode '+ref+' 0 R';
  const mapping=digit=>Buffer.from('1 beginbfchar\n<0001> <003'+digit+'>\nendbfchar');
  const page='BT /F1 12 Tf <0001> Tj ET';
  const file=pdfFile([page,page],[[20,font(21)],[21,'',mapping(2)],[22,font(23)],[23,'',mapping(8)],[24,'',Buffer.from('q')]]);
  file.bytes=Buffer.from(file.bytes.toString('latin1')
    .replace('/F1 20 0 R >> >> /Contents 6 0 R','/F1 22 0 R >> >> /Contents [24 0 R 6 0 R]'),'latin1');
  const warnings=[];
  assert.equal(await attachmentText(file,warnings),'2\n8');
  assert.deepEqual(warnings,[]);
  const corrupt=pdfFile([page],[[20,font(21)],[21,'',Buffer.concat([mapping(1),mapping(9)])]]);
  assert.equal(await attachmentText(corrupt,warnings),'');
  assert.match(warnings.join(''),/字体/);
});

test('compressed page and font resources keep only the referenced content',async()=>{
  const page='<< /Type/Page /Resources 19 0 R /Contents 4 0 R >>';
  const resource='<< /Font << /F1 20 0 R >> >>';
  const font='<< /Type/Font /Subtype/Type0 /ToUnicode 21 0 R >>';
  const header='3 0 19 '+page.length+' 20 '+(page.length+resource.length)+' ';
  const data=Buffer.from(header+page+resource+font);
  const file=pdfFile([],[
    [4,'',Buffer.from('BT /F1 10 Tf <000100020003> Tj ET')],
    [18,'/Type /ObjStm /N 3 /First '+header.length+' /Filter /FlateDecode',deflateSync(data)],
    [21,'',Buffer.from('1 beginbfrange\n<0001> <0003> <0037>\nendbfrange')],
    [22,'',Buffer.from('BT (Old Purchase Order 1002) Tj ET')]
  ]);
  const warnings=[];
  assert.equal(await attachmentText(file,warnings),'789');
  assert.deepEqual(warnings,[]);
});

test('CSV with UTF-16BE signature retains literals and still rejects formula cells',async()=>{
  const bytes=Buffer.from('\ufeff产品\t数量\t备注\r\nM12\t20\t=HYPERLINK(fake)','utf16le').swap16();
  assert.equal(await attachmentText({name:'报价.csv',bytes}),'产品\t数量\t备注\nM12\t20');
});

test('ASCII85 zero blocks cannot truncate a following PO number',async()=>{
  const stream=Buffer.from("zzzzzz6<#'U:er2m3&rE1<,*OE;u~>");
  const file=pdfFile([],[[4,'/Filter /ASCII85Decode',stream]]);
  const head=file.bytes.indexOf('4 0 obj');
  file.bytes=Buffer.concat([file.bytes.subarray(0,head),Buffer.from('3 0 obj << /Type/Page /Contents 4 0 R >> endobj\n'),file.bytes.subarray(head)]);
  assert.equal(await attachmentText(file),'PO 789');
});

test('purchase orders and bank records provide review evidence without recording an automatic sale',async()=>{
  for(const [label,lines,signal] of [
    ['PO',['Purchase Order','PO No. SMP910','Customer unit cost USD 1.72'],'po'],
    ['Bank',['Bank remittance advice','Status: Completed','IBAN 123456789012345678'],'payment'],
    ['Proforma',['Proforma Invoice','PO No. SMP910','Payment terms: Advance payment'],undefined],
    ['Quote',['Quotation','Lead time 10 days from Purchase Order'],undefined],
  ]){
    const file=pdfFile([lines.map((s,i)=>'BT /F1 12 Tf 33 '+(770-20*i)+' Td ('+s+') Tj ET').join('\n')],[],label+'.pdf');
    const text=await attachmentText(file);
    const result=analyze({...box,from:box.to,to:box.from,folder:'inbox',text:'As discussed.',
      attachments:[{name:file.name,text}]});
    assert.equal(result.orderSignal,signal,label);
    assert.notEqual(result.stage,'won');
    assert.equal(result.price,'');
    assert.doesNotMatch(JSON.stringify(result),/123456789012345678/);
  }
});
