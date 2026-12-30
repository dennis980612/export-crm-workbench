// Synthetic MIME only. The reader and automated analysis must not share quoted history.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {parseMime} from './mime.mjs';

const part=(kind,body,extra='')=>'Content-Type: '+kind+'\r\n'+extra+'\r\n'+body;
const multi=(kind,b,items)=>part('multipart/'+kind+'; boundary="'+b+'"',
  items.map(item=>'--'+b+'\r\n'+item+'\r\n').join('')+'--'+b+'--\r\n');
const plain=text=>part('text/plain',text);
const html=text=>part('text/html',text);
const b64=(kind,text)=>part(kind,Buffer.from(text).toString('base64'),'Content-Transfer-Encoding: base64\r\n');
const raw=m=>Buffer.from('Message-ID: <reader@example.invalid>\r\n'+m);
const read=(m,truncated=false,detail=true)=>parseMime(raw(m),'<reader@example.invalid>',v=>v,truncated,false,true,detail,12);
const auto=(m,truncated=false)=>parseMime(raw(m),'<reader@example.invalid>',v=>v,truncated,false,false,false,6);
const pdf=name=>b64('application/pdf; name='+name,'%PDF-1.5');
const ocr=(m,truncated=false)=>parseMime(raw(m),'<reader@example.invalid>',v=>v,truncated,false,true,false,12,true);
// Container fixtures exercise signatures, dimensions, chunk bounds and image type checks.
function png(w=800,h=600){
  const data=Buffer.from('89504e470d0a1a0a0000000d4948445200000000000000000802000000000000000000000349444154010203000000000000000049454e44ae426082','hex');
  data.writeUInt32BE(w,16);data.writeUInt32BE(h,20);
  return data;
}
const jpeg=Buffer.from('ffd8ffe000044a46ffc0000b080258032001011100ffda0008010100003f0001ffd9','hex');
const webp=Buffer.from('5249464612000000574542505650384c050000002f1fc3950000','hex');
test('OCR considers inline scans and safe document containers, never signatures or unrelated files',()=>{
  const invoice=Buffer.from('%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF\n');
  const {attachments,warning,skipped}=ocr(multi('related','ocr',[
    html('<p>Request</p><img src="https://tracking.invalid/image"><img src="cid:doc">'),
    b64('image/png',png()),b64('application/octet-stream; name=receipt.jpg',jpeg),
    b64('image/webp; name=scan.webp',webp),b64('application/pdf; name=pi.pdf',invoice),
    b64('image/png; name=Company-Logo.png',png()),b64('image/png; name=signature001.png',png()),
    b64('image/png; name=tracker.png',png(1,1)),b64('image/jpeg; name=icon.jpg',jpeg),
    b64('application/octet-stream; name=shape.dxf',jpeg),b64('text/csv; name=lines.csv','hello'),
    part('message/rfc822',b64('image/jpeg; name=forwarded.jpg',jpeg))
  ]));
  assert.deepEqual(attachments.map(f=>f.type),['image/png','image/jpeg','image/webp','application/pdf']);
  assert.ok(attachments[0].name.endsWith('.png'));
  assert.deepEqual(attachments.slice(0,3).map(f=>[f.width,f.height]),[[800,600],[800,600],[800,600]]);
  assert.deepEqual(skipped,{decorative:4,unsupported:2,invalid:0});
  assert.ok(warning);
});
test('OCR never trusts a filename, truncated attachment, mismatched container or unsafe dimensions',()=>{
  const animated=Buffer.from(webp);animated[15]=88;
  const huge=Buffer.alloc(4*1024*1024+1);png().copy(huge);
  for(const [format,data] of [
    ['image/png; name=order.png',jpeg],['application/pdf; name=order.pdf','%PDF-1.5\nmissing trailer'],
    ['image/jpeg; name=order.png',jpeg],['image/jpeg; name=order.jpeg',jpeg.subarray(0,-2)],
    ['image/webp',animated],['image/png',png(50000,50000)],
    ['image/png; name=order.png',png().subarray(0,36)],['image/png; name=../unsafe.png',png()],
    ['image/png; name=large.png',huge],['image/png; name=scan.png.exe',png()]
  ]){
    const row=ocr(b64(format,data));
    assert.equal(row.attachments.length,0,format);
    assert.ok(row.warning,format);
  }
  const m=multi('mixed','docs',Array.from({length:9},(_,i)=>b64('image/jpeg; name=scan'+i+'.jpg',jpeg)));
  const result=ocr(m);
  assert.equal(result.attachments.length,8);
  assert.ok(result.warning);
  assert.deepEqual(ocr(m,true).attachments,[]);
});
test('only substantial inline documents wake OCR; attachments keep the original image unlike decorative parts',()=>{
  const doc=b64('image/png; name=scan',png());
  const tiny=b64('image/png; name=image001.png',png(32,32));
  const footer=b64('image/png; name=logo-company.png',png());
  const artwork=multi('related','art',[plain('Hello'),tiny,footer]);
  assert.equal(auto(artwork).warning,'');
  assert.equal(ocr(artwork).skipped.decorative,2);
  const source=multi('related','doc',[plain('See the attached invoice.'),doc,artwork]);
  assert.match(auto(source).warning,/OCR/);
  const files=ocr(source).attachments;
  assert.equal(files.length,1);assert.equal(files[0].name,'scan.png');
  assert.deepEqual(Buffer.from(files[0].bytes),png());
  assert.equal(ocr(b64('image/png; name=pi.png.exe',png())).attachments.length,0);
});

test('mixed message keeps all text sections and named PDFs without rendering text attachments',()=>{
  const m=multi('mixed','M',[plain('Hello'),pdf('PI.pdf'),html('<div>Please confirm.</div>'),
    part('text/plain','attachment text','Content-Disposition: attachment; filename="terms.txt"\r\n'),
    pdf('PO.pdf'),plain('Regards')]);
  const {detail,attachments}=read(m);
  assert.match(detail.text,/Hello[\s\S]+Please confirm\.[\s\S]+Regards/);
  assert.doesNotMatch(detail.text,/attachment text|%PDF/);
  assert.deepEqual(attachments.map(f=>f.name),['PI.pdf','terms.txt','PO.pdf']);
  assert.equal(auto(m).text,'Hello');
});

test('HTML alternatives preserve table rows, URLs, entities and quoted history for display only',()=>{
  const rich=html('<style>hidden</style><p>Current &amp; valid</p>'+
    '<table><tr><th>Part</th><th>Qty</th></tr><tr><td>M12</td><td>30</td></tr></table>'+
    '<a href="https://example.invalid/files?a=1&amp;b=2">Drawing</a>'+
    '<img alt="Detail" src="https://example.invalid/track"><a href="javascript:evil()">Link</a>'+
    '<blockquote>Old quote: USD 197</blockquote><script>bad()</script>');
  const m=multi('alternative','A',[plain('View in browser'),rich]);
  const {text}=read(m).detail;
  assert.match(text,/Current & valid/);
  assert.match(text,/Part\tQty[\r\n]+M12\t30/);
  assert.match(text,/Drawing.*https:\/\/example.invalid\/files\?a=1&b=2/);
  assert.match(text,/Detail/);
  assert.match(text,/Old quote: USD 197/);
  assert.doesNotMatch(text,/View in browser|track|javascript|bad\(\)|hidden/);
  assert.doesNotMatch(auto(rich).text,/Old quote|197/);
  assert.equal(read(multi('alternative','B',[plain('Hello'),html('<p>Hello</p>')])).detail.text,'Hello');
  assert.equal(read(multi('alternative','C',[plain('This email is only available in HTML format.'),html('<p>USD 12.50</p>')])).detail.text,'USD 12.50');
});

test('inline forwarded messages do not change current reply metadata, attachments or lead analysis',()=>{
  const nested='From: old@example.invalid\r\nCc: secret@example.invalid\r\n'+multi('mixed','R',[plain('Old price 345'),pdf('old.pdf')]);
  const m=multi('mixed','M',[plain('Please review the earlier correspondence.'),b64('message/rfc822',nested)]);
  const r=read(m);
  assert.match(r.detail.text,/Old price 345/);
  assert.deepEqual(r.detail.cc,[]);
  assert.deepEqual(r.attachments,[]);
  assert.doesNotMatch(auto(m).text,/345/);
});

test('decodes before applying display bounds, including base64 and quoted-printable',()=>{
  const source='报价'.repeat(45000)+' END';
  const m=b64('text/plain; charset=UTF-8',source);
  assert.equal(read(m).detail.text,source);
  assert.equal(auto(m).text.length,24000);
  assert.ok(auto(m).warning);
  const qp=part('text/plain; charset=GBK','=D6=D0=CE=C4=\r\n'.repeat(16000)+' END','Content-Transfer-Encoding: quoted-printable\r\n');
  assert.equal(read(qp).detail.text,'中文'.repeat(16000)+' END');
  const huge=read(plain('X'.repeat(1050000)));
  assert.ok(huge.detail.text.length<=1048576);
  assert.match(huge.warning,/正文/);
});

test('charset fallback preserves text and reports uncertain decoding',()=>{
  const unsupported=read(part('text/plain; charset=invalid-fixture','中文样品'));
  assert.equal(unsupported.detail.text,'中文样品');
  assert.ok(unsupported.warning);
  const m=b64('text/html',Buffer.concat([Buffer.from('<meta charset=gbk><p>'),Buffer.from([214,208,206,196]),Buffer.from('</p>')]));
  assert.equal(read(m).detail.text,'中文');
  assert.equal(read(part('text/plain; charset=us-ascii','客户')).detail.text,'客户');
});

test('PDF type with missing extension requires a PDF signature, never rename executable or unsafe paths',()=>{
  const m=multi('mixed','PDF',[b64('application/pdf','%PDF-1.6'),b64('application/pdf; name="报价单"','%PDF-1.4'),
    b64('application/pdf; name=setup.exe','%PDF-1.7'),b64('application/pdf; name="../test"','%PDF-1.5'),
    b64('application/pdf; name="report"','a fake PDF'),b64('application/pdf','invalid')]);
  for(const r of [read(m),auto(m)]){
    assert.deepEqual(r.attachments.map(f=>f.name),['未命名附件.pdf','报价单.pdf']);
    assert.ok(r.warning);
  }
});

test('incomplete trailing PDF cannot erase previously complete body or become a download',()=>{
  const short=multi('mixed','m',[plain('Keep this body'),pdf('valid.pdf'),pdf('partial.pdf')]).slice(0,-12);
  const r=read(short,true);
  assert.match(r.warning,/12 MiB/);
  assert.match(r.warning,/附件/);
  assert.equal(r.detail.text,'Keep this body');
  assert.deepEqual(r.attachments.map(f=>f.name),['valid.pdf']);
  assert.deepEqual(read(short,true,false).attachments,[]);
  assert.match(auto(short,true).warning,/6 MiB/);
  assert.equal(auto(short,true).text,'Keep this body');
});

test('automatic reading skips an HTML placeholder, preserves a real plain reply and ignores quoted messages',()=>{
  const rich=html('<p>RFQ for M12</p><blockquote>Old order 1234</blockquote>');
  const hint=plain('This email is only available in HTML format.');
  for(const sections of [[hint,rich],[rich,hint]]){
    const r=auto(multi('alternative','ALT',sections));
    assert.equal(r.text,'RFQ for M12');
    assert.equal(r.warning,'');
  }
  assert.equal(auto(multi('alternative','ALT',[plain('Confirmed'),rich])).text,'Confirmed');
  const coded=part('text/plain; charset=UTF-8',Buffer.from('客户询盘').toString('base64'),
    'Content-Transfer-Encoding: base64 (MIME)\r\n');
  assert.equal(auto(coded).text,'客户询盘');
});

test('skip embedded signature files without suppressing actual attachment warnings',()=>{
  const inline=part('application/octet-stream; name=image001.png','image',
    'Content-Disposition: inline; filename=image001.png\r\nContent-ID: <image001@example.invalid>\r\n');
  const f=auto(multi('related','IMG',[html('<p>Hi</p><img src="cid:image001@example.invalid">'),inline,pdf('po.pdf')]));
  assert.equal(f.warning,'');
  assert.equal(f.text,'Hi');
  assert.deepEqual(f.attachments.map(a=>a.name),['po.pdf']);
  const logo=part('application/octet-stream; name=logo.png','img','Content-ID: <logo@example.invalid>\r\n');
  const signature=part('application/pkcs7-signature; name=smime.p7s','signature');
  assert.equal(auto(multi('mixed','IMG',[plain('Hi'),logo,signature])).warning,'');
  const named=part('application/octet-stream; name=image001.png','img','Content-Disposition: attachment\r\nContent-ID: <p@example.invalid>\r\n');
  assert.match(auto(multi('mixed','IMG',[plain('Hi'),named])).warning,/图片/);
  const other=part('application/octet-stream; name=private-buyer.xltest','abc');
  const notice=auto(multi('mixed','IMG',[plain('Hi'),other])).warning;
  assert.match(notice,/XLTEST/);
  assert.doesNotMatch(notice,/private-buyer/);
  const scan=part('image/png; name=order.png','img','Content-Disposition: attachment; filename=order.png\r\n');
  const r=auto(multi('mixed','IMG',[plain('Please check.'),scan,pdf('other.pdf')]));
  assert.match(r.warning,/图片/);
  assert.deepEqual(r.attachments.map(a=>a.name),['other.pdf']);
  for(const [name,notice] of [['part.step',/图纸/],['pack.zip',/压缩/],['brief.docx',/文档/],['other.exe',/不支持/]]){
    const extra=part('application/octet-stream; name='+name,'foo');
    const result=auto(multi('mixed','IMG',[plain('Hi'),extra,pdf('valid.pdf')]));
    assert.match(result.warning,notice);
    assert.deepEqual(result.attachments.map(a=>a.name),['valid.pdf']);
  }
});

test('split PDF filenames retain the real extension and may never discard a continuation',()=>{
  const file=s=>part('application/pdf','%PDF-1.4','Content-Disposition: attachment; '+s+'\r\n');
  const m=multi('mixed','P',[
    file("filename*0*=utf-8''%E5%8D%95; filename*1=.pdf"),
    file('filename*0="quote"; filename*1=".pdf"'),
    file("filename*0*=utf-8''unsafe.pdf; filename*1=.exe"),
    file("filename*0*=utf-8''unsafe.pdf; filename*2*=.exe")
  ]);
  for(const r of [auto(m),read(m)]){
    assert.deepEqual(r.attachments.map(f=>f.name),['单.pdf','quote.pdf']);
    assert.ok(r.warning);
  }
});
