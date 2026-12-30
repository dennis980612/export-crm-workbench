import test from 'node:test';
import assert from 'node:assert/strict';
import {analyze,mailModels} from './signals.mjs';

const box={site:'orbit',account:'business@orbit.example.invalid',date:'2026-09-11',subject:'Re: M12 RFQ'};
const peer='"Ana Fox" <ANA@buyer.example>';
const inbox=(text,more={})=>analyze({...box,folder:'inbox',text,from:peer,to:box.account,...more});
const sent=(text,more={})=>analyze({...box,folder:'sent',text,from:box.account,to:peer,...more});

test('signature and product fields come from the current inbound message',()=>{
  const a=inbox('Please quote 1,250 pcs of M12-X-4P.\nBest regards,\nAna Fox\nRobot AG\nCountry: Austria\nTel: +43 111 222 333\nWhatsApp: +43 444 555 000\nwww.buyer.example\nOn Tuesday, Joe wrote:\n500 pieces, USD 50/pc');
  assert.equal(a.stage,'pending_quote');
  assert.equal(a.email,'ana@buyer.example');
  assert.equal(a.name,'Ana Fox');
  assert.equal(a.company,'Robot AG');
  assert.equal(a.country,'Austria');
  assert.equal(a.website,'https://www.buyer.example');
  assert.equal(a.phone,'+43 111 222 333');
  assert.equal(a.whatsapp,'+43 444 555 000');
  assert.equal(a.product,'M12-X-4P');
  assert.equal(a.quantity,'1,250 pcs');
  assert.equal(a.price,'');
  assert.ok(!JSON.stringify(a).includes('USD 50'));
  assert.ok(Object.values(a).every(v=>typeof v==='string'));
});

test('new requirements and identifiers use only fresh text, never the reply subject, quote or signature',()=>{
  const reply=sent('Thanks.\n---------- 原邮件 ----------\n发件人　Ana\nNew request M16 PO AB1234 QA-261228-0001',
    {subject:'Re: New RFQ M12 PO XY1234 QB-261228-1234'});
  assert.equal(reply.bodyModel,'');
  for(const key of ['bodyOrders','bodyQuotes','newRequest'])assert.equal(reply[key],undefined);
  const a=inbox('New RFQ for M12x1, PO NO. AB1234, qa-261228-0001 QA-261228-0001 QB-261229-00002\nRegards,\nAna\nM16 PO XY1234');
  assert.equal(a.bodyModel,'M12');
  assert.deepEqual(a.bodyOrders,['AB1234']);
  assert.deepEqual(a.bodyQuotes,['QA-261228-0001','QB-261229-00002']);
  assert.equal(a.newRequest,true);
  for(const text of ['另一个新需求','新的订单','复购','repeat order','another project','re-order','separate enquiry']){
    assert.equal(inbox(text).newRequest,true,text);
  }
  assert.deepEqual(mailModels('M12x1 M12 M16 AL6061-T6 6063-T5 6082 7075 6060 5052 6005 3003 1050'),
    ['M12','M16','6061','6063','6082','7075','6060','5052','6005','3003','1050']);
});

test('localized signature cards keep work contacts separate from sender identity and history',()=>{
  const x=inbox('Please send a quote for M12.\nMit freundlichen Grüßen\nAna Fox | Buyer | Techno GmbH\nT: +49 30 1234 5678 | WhatsApp: +49 173 1234567 | E: other@buyer.example\nW: www.buyer.example\nOn 15 July someone wrote:\nCompany: Wrong Inc.\nPhone: 9999999999',{from:'ana@buyer.example'});
  assert.equal(x.email,'ana@buyer.example');
  assert.equal(x.name,'Ana Fox');
  assert.equal(x.company,'Techno GmbH');
  assert.equal(x.phone,'+49 30 1234 5678');
  assert.equal(x.whatsapp,'+49 173 1234567');
  assert.equal(x.website,'https://www.buyer.example');
  assert.equal(x.signatureEmail,'other@buyer.example');
  const y=inbox('Please quote 100 pcs.\n--\nAna Fox\nDémo S.A.S.\nDirect: +33 1 23456789\nhttps://wa.me/33601234567');
  assert.equal(y.company,'Démo S.A.S.');
  assert.equal(y.whatsapp,'+33601234567');
  const z=inbox('Please quote.\nRegards,\nAna Fox\nE: first@test.com | E: other@test.com\nWhatsApp: +1 212 222 0123 | WhatsApp: +1 212 222 0124');
  assert.equal(z.whatsapp,'');
  assert.ok(!z.signatureEmail);
  assert.ok(!sent('Thanks.\nKind regards,\nE: other@buyer.example').signatureEmail);
});

test('website forms use a unique labelled visitor address, never the notifier',()=>{
  const header={from:'Web <no-reply@orbit.example.invalid>',subject:'New Connector Inquiry from Orbit Website'};
  const a=inbox('Name: Lee\nEmail: hello@a.example\nCompany Name: Test Ltd\nCountry: Brazil\nPhone: +55 000 1111\nMessage: Please quote 200 pcs M8.',header);
  assert.equal(a.email,'hello@a.example');assert.equal(a.name,'Lee');assert.equal(a.company,'Test Ltd');
  assert.equal(a.stage,'pending_quote');assert.equal(a.quantity,'200 pcs');
  const b=inbox('联系人：陈某\n公司：测试有限公司\n邮箱：sales@cn.example\n数量：200 件\n需求：请给 6063-T5 报价。',{from:'web@meadow.example.invalid',site:'meadow',account:'sales@meadow.example.invalid',subject:'网站询盘'});
  assert.equal(b.email,'sales@cn.example');assert.equal(b.name,'陈某');assert.equal(b.product,'6063-T5');
  assert.equal(b.company,'测试有限公司');assert.equal(b.quantity,'200 件');
  assert.equal(inbox('Email: a@x.example\nEmail: b@y.example',header).email,'');
  assert.equal(inbox('Please quote',header).email,'');
  const c=inbox('Name:\nAlex\nEmail:\ncustomer@buyer.example\nProduct: Special cable',header);
  assert.equal(c.email,'customer@buyer.example');assert.equal(c.name,'Alex');assert.equal(c.product,'Special cable');
});

test('website relay requires a matching brand and one direct visitor, never the notification address',()=>{
  const from='Notifications <notify+example@web3forms.com>',subject='M12 Marine Network Inquiry | Orbit';
  const fields='Name : Ana\nBusiness Email : ana@buyer.example\nMessage : Please quote 24 pcs M12.';
  const lead=inbox(fields,{from,subject});
  assert.equal(lead.formSite,'orbit');
  assert.equal(lead.email,'ana@buyer.example');
  assert.equal(lead.stage,'pending_quote');
  assert.equal(inbox(fields,{from,subject:'New Connector Inquiry from Meadow Website'}).email,'');
  assert.equal(inbox('Connector request',{from,subject}).email,'');
  assert.equal(inbox(fields+'\nEmail: b@other.example',{from,subject}).email,'');
  assert.equal(inbox(fields,{from,subject:'Unknown form'}).email,'');
  assert.equal(inbox(fields,{from:'buyer@buyer.example',subject}).email,'buyer@buyer.example');
});
test('buyer pricing requests survive references to their own factory',()=>{
  for(const body of ['Our factory uses 5000 pieces. Could you provide pricing?',
    'Our factory is expanding. Can you please send us a quote for M12?',
    '我司生产电机，请提供价格和交期。']){
    const row=inbox(body,{subject:'M12 connectors'});
    assert.equal(row.stage,'pending_quote',body);
    assert.equal(row.email,'ana@buyer.example');
  }
  assert.equal(inbox('Our factory can provide pricing on demand.').stage,'supplier');
});
test('advertising and automated mail stay outside sales without suppressing real RFQs',()=>{
  for(const [subject,body] of [
    ['Re: First Search Page !!!','Can I send you our packages and price list?'],
    ['Re: Proposal for web development','Happy to share our website design packages and pricing.'],
    ['French-speaking sales desk for your overseas buyers — from €49/month','You decide discounts.'],
    ['Re: Google Rankings','Would you like to see our SEO proposal?']
  ])assert.equal(inbox(body,{subject}).stage,'spam');
  assert.equal(inbox('Please quote 200 M12 connectors',{subject:'Re: Google Rankings'}).stage,'pending_quote');
  assert.equal(inbox('Price: 125.000 euro FCA TRUCKS LOADED',{subject:'Heavy duty lathe 2500 mm'}).stage,'supplier');
  assert.equal(inbox('To place orders or request quotes',{subject:'We’ve got you - Case#:1234 - Support'}).stage,'excluded');
  assert.equal(inbox('We are not requesting services, discounts or samples.',{subject:'Support inquiry'}).stage,'inquiry');
  assert.equal(inbox('Please quote M12',{subject:'Réponse automatique : Connectors'}).stage,'excluded');
  assert.equal(inbox('We can share our website design packages for whatever you need.',{subject:'Follow up'}).stage,'spam');
  assert.equal(inbox('Email : xyz@buyer.example\nMessage : 某平台提供创新的成人娱乐内容',{from:'notify+id@web3forms.com',subject:'M12 Connector Inquiry | Orbit'}).stage,'spam');
  assert.equal(sent('Payment has been received.',{subject:'RE: AWB: 12345678',to:'ship@dhl.com'}).stage,'excluded');
  assert.equal(sent('感谢贵司的预审。可以安排样品吗？',{subject:'回复：连接器供应商能力预审'}).stage,'review');
});

test('a direct buyer keeps From and a different brand notification cannot claim this customer',()=>{
  const a=inbox('Please quote M12.\nRegards,\nAna\nEmail: backup@second.invalid',{subject:'New inquiry'});
  assert.equal(a.email,'ana@buyer.example');
  assert.equal(inbox('Please quote M12.\nRegards,\nAna\nEmail: backup@second.invalid',{subject:'Re: New Connector Inquiry from Orbit Website'}).email,'ana@buyer.example');
  const form='Name: Jo\nEmail: buyer@example.org\nMessage: Please quote M12';
  for(const [from,subject] of [['no-reply@meadow.example.invalid','New Connector Inquiry from Meadow Website'],
      ['web@orbit.example.invalid','New Connector Inquiry from Meadow Website'],['web@meadow.example.invalid','网站询盘']]){
    const r=inbox(form,{from,subject});
    assert.equal(r.stage,'review');assert.equal(r.email,'');
  }
});

test('addresses never mix internal contacts, forwarded recipients or sender signatures',()=>{
  assert.equal(inbox('Please quote.',{from:'staff@meadow.example.invalid'}).email,'');
  assert.equal(sent('Our quotation is attached.',{to:'a@a.example,b@b.example'}).stage,'review');
  const a=sent('Our unit price is USD 2.50/pc.\nRegards,\nSeller\nCompany: Supplier\nPhone: +86 000 555 888\nWebsite: https://orbit.example.invalid');
  assert.equal(a.name,'Ana Fox');assert.equal(a.email,'ana@buyer.example');assert.equal(a.company,'');
  assert.equal(a.phone,'');assert.equal(a.website,'');assert.equal(a.price,'USD 2.50/pc');
  assert.equal(a.stage,'quoted');
  const b=sent('Thanks.\n-----Original Message-----\nWe sent samples.\nOur quotation is USD 45/pc.');
  assert.equal(b.stage,'review');assert.equal(b.price,'');
  assert.ok(!JSON.stringify(b).includes('USD 45'));
});

test('prices and progress respect direction, denial, questions and sample status',()=>{
  for(const [fn,text,expected] of [
    [inbox,'Could you send two samples?','pending_sample'],
    [sent,'Samples have been shipped by DHL.','sampled'],
    [sent,'我们已寄出样品。','sampled'],
    [sent,'We are preparing your quotation.','pending_quote'],
    [sent,'请查收我方报价。','quoted'],
    [sent,'单价为 25.3 元/件。','quoted'],
    [inbox,'The price is too high. Please reduce your price to USD 2.00/pc.','negotiating'],
    [inbox,'目标价 3.50 元/个，可以吗？','negotiating'],
    [inbox,'Please find our purchase order attached.','order'],
    [inbox,'We have selected another supplier.','lost'],
    [sent,'We received full payment.','order']
  ]){
    const a=fn(text);assert.equal(a.stage,expected,text);
    if(fn===inbox)assert.equal(a.price,'');
    assert.ok(a.evidence.length>0);assert.match(a.summary,/[一-龥]/);
  }
  for(const text of ['Grand total USD 3000.00','We will send samples tomorrow.','We sent the sample drawing.',
    'Our supplier quoted USD 2 per piece.','The quotation is not attached.','未收到全款。','Draft: Unit price USD 30 each',
    'Our unit price is USD 20 / 100 pcs.','Have you sent the samples?','We did not ship the samples.']){
    const a=sent(text);
    assert.equal(a.price,'',text);
    assert.ok(!['sampled','won','quoted'].includes(a.stage),text);
  }
});

test('real order events remain reviewable, distinguish payment proof, seller receipt and shipment',()=>{
  for(const [fn,text,signal,subject='PO SMP910'] of [
    [inbox,'Attached you find our PO with the requested shipment date.','po','Order 99001001'],
    [inbox,'Please find the attachment of our PO SMP910.','po'],
    [inbox,'We have paid the invoice. See attached SWIFT copy.','payment'],
    [inbox,'Please find attached our payment slip.','payment'],
    [sent,'We received your payment.','receipt'],
    [sent,'Payment received.','receipt'],
    [sent,'We confirm receipt of your deposit.','receipt'],
    [sent,'我司已收到贵司的全额货款。','receipt'],
    [sent,'Your order has been dispatched by DHL.','shipment','Shipment update – Order P44501'],
    [sent,'The order P44501 has been shipped.','shipment','Shipment update – Order P44501'],
    [sent,'我们已发货，运单见附件。','shipment'],
    [inbox,'We have received the goods in good condition.','delivery'],
    [inbox,'订单已签收，谢谢。','delivery']
  ]){
    const row=fn(text,{subject});
    assert.equal(row.stage,'order',text);assert.equal(row.orderSignal,signal,text);
    assert.equal(row.orderRef,subject.split(' ').at(-1),subject);
    assert.match(row.reason,/核对|核实/);assert.ok(row.evidence);
    if(signal==='receipt')assert.match(row.reason,/我方.*收款/);
    if(signal==='payment')assert.match(row.reason,/客户.*付款/);
  }
});

test('quote tiers stay paired even when a mail table joins units to the currency',()=>{
  const r=sent('Our prices:\n350 pcsUSD 53.90/pc\n700 pcsUSD 51.94/pc\n1,000 pcsUSD 50.72/pc\n1 pc sample');
  assert.equal(r.stage,'quoted');
  assert.equal(r.quantity,'350 pcs、700 pcs、1,000 pcs');
  assert.equal(r.price,'USD 53.90/pc | USD 51.94/pc | USD 50.72/pc');
  assert.match(r.evidence,/700 pcs × USD 51.94/);
  assert.ok(!sent('350 pcsUSD 53.90/pc + USD 2/pc\n700 pcsUSD 51.94/pc').evidence.includes('×'));
  const x=inbox('Attached you find our PO.',{subject:'Order 77000001',incomplete:true});
  assert.equal(x.orderConflict,true);
  assert.equal(x.orderRef,'');
});
test('order terms, quotes, unsupported assertions and historical messages cannot confirm a transaction',()=>{
  for(const [fn,text,extra] of [
    [inbox,'Please quote the lead time from purchase order until delivery.'],
    [inbox,'We wish to place an order for your products.'],
    [inbox,'Can you confirm that you received payment?'],
    [inbox,'Please share your bank information so we can pay the invoice.'],
    [sent,'We have not received full payment.'],
    [sent,'After we receive payment, we ship the goods.'],
    [sent,'Our bank will notify us when we receive the payment.'],
    [sent,'If you check your bank, we received your payment receipt yesterday.'],
    [sent,'Once we have received your payment, production starts.'],
    [sent,'We received your payment confirmation email.'],
    [sent,'Your payment is pending.'],
    [sent,'We received full payment?'],
    [sent,'Payment terms: full payment before shipping.'],
    [sent,'我们尚未收到货款。'],
    [sent,'我方已收到您的付款凭证，请等财务核实。'],
    [sent,'我们已收到您的付款通知。'],
    [sent,'我们已收到订单资料，会安排发货。'],
    [sent,'We received your payment.',{subject:'FW: old payment details'}],
    [sent,'Please find our PI attached. Payment terms: Advance payment.'],
    [sent,'收到货款后安排发货。'],
    [sent,'We received your payment.',{subject:'Draft payment confirmation'}],
    [sent,'Please confirm the quantity.\nOn Monday, somebody wrote:\nWe received full payment.'],
    [sent,'Happy new year!',{subject:'Re: Payment received — order 99001001'}],
    [sent,'We received full payment.',{from:'supplier@external.example'}],
    [inbox,'Please find our PO attached.',{subject:'Automatic reply: purchase order'}],
    [inbox,'We received full payment.'],
    [sent,'We shipped a sample.']
  ]){
    const row=fn(text,extra);
    assert.ok(!['won','order'].includes(row.stage),text);
    assert.ok(!row.orderSignal,text);
  }
});

test('typed attachments supply independent PO or remittance evidence, never by filename alone',()=>{
  const paper=(text,name='document.pdf')=>({subject:'Documents',attachments:[{name,text}]});
  const po=inbox('As discussed.',paper('PURCHASE ORDER\nPO No: SMP910\nMaterial\tQty\nM12 cable\t40'));
  assert.equal(po.orderSignal,'po');assert.equal(po.orderRef,'SMP910');assert.match(po.evidence,/附件/);assert.equal(po.price,'');
  const paid=inbox('As discussed.',paper('Bank remittance advice\nStatus: Completed\nIBAN: 123456789012345678'));
  assert.equal(paid.orderSignal,'payment');assert.doesNotMatch(JSON.stringify(paid),/123456789012345678/);
  const cn=inbox('附件。',paper('银行回单\n交易状态：交易成功\n收款账号：123456789012345678'));
  assert.equal(cn.orderSignal,'payment');assert.doesNotMatch(JSON.stringify(cn),/123456789012345678/);
  const conflict=inbox('Attached you find our PO SMP910.',{subject:'Order 99001001'});
  assert.equal(conflict.orderRef,'');
  assert.equal(conflict.orderConflict,true);
  const repeat=inbox('We are ready to place the next batch. Attached you find our PO.',{
    subject:'Re: Order 77000001',attachments:[{name:'order.pdf',text:'Order 77000002\nPart A 300 piece'}]});
  assert.equal(repeat.orderConflict,true);
  assert.equal(repeat.orderRef,'');
  assert.match(repeat.evidence,/77000001.*77000002/);
  for(const text of ['Please find our PO attached.','Please quote the next batch of M12 cables.','需要新订单，请报价。']){
    const unclear=inbox(text,{subject:'Re: Order 77000001',attachments:[{name:'scan.pdf',text:'PO 77000001',partial:true}]});
    assert.equal(unclear.orderConflict,true,text);
    assert.ok(!unclear.orderRef);
    assert.match(unclear.reason,/核对/);
  }
  assert.equal(inbox('Please find our PO 77000001 attached.',{subject:'Re: Order 77000001'}).orderRef,'77000001');
  assert.equal(inbox('Attached.',{subject:'Purchase Order',attachments:[{name:'p.pdf',text:'PURCHASE ORDER\nPO No. SMP910',partial:true}]}).orderSignal,undefined);
  const both=sent('We received your deposit.',paper('M12 cable 40 pcs USD 2.92 USD 116.80','PI_0123.pdf'));
  assert.equal(both.orderSignal,'receipt');
  assert.equal(both.price,'USD 2.92');
  const damaged=paper('M12 cable 40 pcs USD 2.92 USD 116.80','PI_0123.pdf');
  damaged.attachments[0].partial=true;
  assert.equal(sent('We received your deposit.',damaged).price,'');
  for(const data of [
    paper('GENERAL TERMS\nLead time after purchase order and payment'),
    paper('Terms: Payment before shipment','PO_SMP910.pdf'),
    paper('PROFORMA INVOICE\nPO No. SMP910\nPayment terms: full payment in advance'),
    paper('PURCHASE ORDER\nPO No. SMP910\nAmount: 200','PO_Draft.pdf'),
    paper('Bank remittance advice\nStatus: Pending'),
    paper('Bank remittance advice\nStatus: Cancelled'),
    paper('PURCHASE ORDER\nTerms and conditions'),
  ])assert.ok(!inbox('Attached.',data).orderSignal);
});

test('no customer data from automatic, editorial, supplier or verification notices',()=>{
  for(const [subject,text,stage] of [
    ['Re: RFQ','We are a manufacturer of M12 connectors. Our price list is attached.','supplier'],
    ['Guest post for M8','Please confirm your price.','editor'],
    ['Automatic reply: inquiry','Hi','excluded'],
    ['Newsletter','Join today!','spam'],
    ['验证码','Your login code is 123456','excluded'],
    ['Hello','Your verification code is 123456','excluded']
  ]){
    const a=inbox(text,{subject});assert.equal(a.stage,stage);assert.equal(a.email,'');
    assert.equal(a.evidence,'');assert.ok(!JSON.stringify(a).includes('123456'));
  }
});

test('outgoing attachments use explicit table columns, never slide totals or guess currency',()=>{
  const table='Part No\tQty\tUnit Price USD\tAmount\nM8\t10\t1.50\t15\nM12\t50\t2.20\t110\nTotal\t\t\t125';
  const attachment=(text,name='quotation.xlsx')=>({attachments:[{name,text}]});
  const a=sent('Please see the attached quotation.',attachment(table));
  assert.equal(a.stage,'quoted');assert.equal(a.price,'USD 1.50 | USD 2.20');
  assert.equal(a.quantity,'10 | 50');assert.equal(a.product,'M8 | M12');
  assert.match(a.evidence,/quotation\.xlsx/);assert.match(a.reason,/2 项/);
  assert.equal(inbox('Our target price is 3 USD.',attachment(table)).price,'');
  assert.equal(sent('See attachment.',attachment('Part No\tQty\tUnit Price USD\tAmount\nM8\t100\t\t500')).price,'');
  assert.equal(sent('See attachment.',attachment('Part No\tQty\tUnit Price\tAmount\nM8\t100\t5\t500')).price,'');
  assert.equal(sent('See attachment.',attachment(table,'draft_quote.xlsx')).price,'');
  assert.equal(sent('See attachment.',attachment(table,'supplier_quotation.xlsx')).price,'');
  assert.equal(sent('Please check.',attachment(table.replace('1.50','EUR 1.50'))).price,'');
  assert.equal(sent('Please check.',attachment('Model\tQty\tUnit Price USD\tUnit Price USD\nA\t1\t2\t3')).price,'');
  const multi=sent('Please see attachment.',attachment(table+'\nM5\t2\t10.50\t21\nM16\t1\t25.00\t25'));
  assert.match(multi.reason,/4 项/);assert.match(multi.reason,/前 3 项/);
  assert.ok(!multi.price.includes('25.00'));
});
test('PDF statements require a quoted outgoing unit price, even on later pages',()=>{
  const attachment=(text,name='PI_0123.pdf')=>({attachments:[{name,text}]});
  const detail='Description\tQty (pcs)\tUnit Price (USD)\tAmount\nM12-A\t40\t2.92\t116.80';
  const later=attachment('Unrelated notes and a new paragraph.\n'.repeat(320)+detail);
  const result=sent('Please check our invoice.',later);
  assert.equal(result.price,'USD 2.92');
  assert.equal(result.product,'M12-A');
  assert.equal(result.quantitySource,'attachment');
  assert.equal(sent('See attachment.',attachment('1 M12-T 4-pin connector 40 pcs USD 2.92 USD 116.80')).price,'USD 2.92');
  for(const data of [attachment(detail.replace('116.80','116.00')),attachment(detail.replace('2.92','2,92')),
    attachment(detail.replace('116.80','-116.80')),attachment(detail.replace('116.80','116.80 tax')),
    attachment(detail.replace('Unit Price','Target Price')),attachment(detail.replace('USD','')),
    attachment(detail,'PO_0123.pdf'),attachment(detail,'RFQ_PI_0123.pdf'),attachment(detail,'PI_draft.pdf'),
    attachment('1 M12-T 4-pin connector 40 pcs USD 2.92 USD 115.00'),attachment('1 M12-T 40 pcs USD 116.80')]){
    assert.equal(sent('See attachment.',data).price,'',data.attachments[0].name+' '+data.attachments[0].text);
  }
  assert.equal(inbox('Please quote your price.',later).price,'');
});
