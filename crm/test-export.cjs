'use strict';
// Generated CRM, synthetic records, local Chromium. No calls to sites or live accounts.
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict');
const {chromium}=require('playwright');
const origin='https://export.invalid',output=process.env.TD_PDF_TEST_DIR;
const assets={'/crm':'ui/index.html','/crm-assets/app.js':'ui/app.js','/crm-assets/style.css':'ui/style.css',
  '/cloud-mail-assets/compose.js':'../cloudmail/compose.js','/cloud-mail-assets/compose.css':'../cloudmail/compose.css',
  '/register-assets/style.css':'../register/style.css'};
const privacy=/INTERNAL-|SECRET-|COST-ONLY|supplier_id|fx_rate|unit_cost|extra_cost|1357\.365/i;
const rows=[
  ['M12 A-coded 4-pin female panel connector',60,'2.50','150.00'],
  ['M12 A-coded 4-pin male panel connector',40,'3.25','130.00'],
  ['M12 sensor connector, straight female',120,'2.40','288.00'],
  ['M12 to M12 cable assembly, 2 m',75,'13.20','990.00'],
  ['M12 to M12 cable assembly, 8 m',50,'24.50','1225.00'],
  ['M8 to M12 adapter cable, 0.5 m',100,'7.95','795.00'],
  ['M12 field connector with shield clamp',25,'11.41','285.25']
];
function fixture(site){
  const tc=site==='orbit';
  const person={id:1,site,company:tc?'Northstar Instruments (Sample)':'示例机电设备有限公司',name:tc?'Alex Lee':'陈工',
    email:'buyer@example.invalid',phone:'+1 202 555 0100',country:'',grade:'',note:'INTERNAL-CUSTOMER',created:'2026-12-01'};
  const deal={id:11,site,customer_id:1,title:'INTERNAL-DEAL',contacts:[{customer_id:1,role:'procurement'}],
    stage:'review',source:'manual',specs:{},note:'INTERNAL-INQUIRY',due:'2030-12-31',next_step:'INTERNAL-NEXT',created:'2026-12-01',stage_since:'2026-12-01'};
  const base={id:101,site,deal_id:11,number:'SAMPLE-2026-12',revision:2,currency:tc?'USD':'EUR',status:'sent',
    created:'2026-12-22',issued_on:'2026-12-22',sent_on:'2026-12-22',valid_until:'2030-12-31',expired:false,is_latest:true,
    terms:'Demo only. Freight and packing to be confirmed separately.',note:'SECRET-NOTE',tax_amount:'0.00',
    net:'3863.25',total:'3863.25',items:rows.map(([name,qty,unit_price,total])=>({name,qty:String(qty),unit_price,discount:'0',tax:'0',total}))};
  const older={...base,id:100,revision:1,is_latest:false,expired:true,valid_until:'2026-12-23'};
  const long={...base,id:102,number:'SAMPLE-LONG',net:'4392.00',total:'4392.00',
    items:Array.from({length:48},(_,i)=>({name:'AL-'+String(i+1).padStart(3,'0')+' 精密铝合金壳体 / CNC enclosure, clear anodized finish, deburred edges, custom length per drawing Rev. B',
      qty:'3',unit_price:'30.50',discount:'0',tax:'0',total:'91.50'}))};
  return {site,revision:4,customers:[person],deals:[deal],quotes:[base,older,long],logs:[],emails:[],
    suppliers:[{id:3,name:'SECRET-SUPPLIER',site,active:true}],costs:[{site,quote_id:101,line_index:0,unit_cost:'1357.365',extra_cost:'0',target_margin:'0',supplier_id:3,cost_currency:'CNY',fx_rate:'7.18'}]};
}
async function test(browser,width,site){
  const p=await browser.newPage({offline:true,serviceWorkers:'block',acceptDownloads:true,viewport:{width,height:850}});
  const data=fixture(site),errors=[],prefix=origin+'/crm?site='+site;
  let reads=0,downloads=0,stale=false,replaced=false,mailLoaded=0;
  const sender={site,id:'sample-inbox',account:site+'@example.invalid',enabled:true,purpose:'customer'};
  p.setDefaultTimeout(9000);
  p.on('pageerror',e=>errors.push(e.message));
  p.on('download',()=>downloads++);
  await p.route('**/*',async route=>{
    const request=route.request(),url=new URL(request.url());
    if(request.method()==='GET'&&url.origin===origin){
      if(url.pathname==='/cloud-mail-assets/compose.js')mailLoaded++;
      if(url.pathname==='/crm-assets/quote-export.js'){
        const body=['export-data.js','quote-pdf.js','export.js','export-bridge.js'].map(f=>fs.readFileSync(path.join(__dirname,'ui',f),'utf8')).join(';\n');
        return route.fulfill({body,contentType:'text/javascript'});
      }
      if(assets[url.pathname])return route.fulfill({path:path.join(__dirname,assets[url.pathname])});
      if(url.pathname==='/api/cloud-mail'&&url.search==='?site='+site)return route.fulfill({json:{accounts:[
        {...sender,site:'unrelated'}, {...sender,enabled:false},replaced?{...sender,account:'replacement@example.invalid'}:sender]}});
      if(url.pathname==='/api/correspondence'&&url.searchParams.get('site')===site&&url.searchParams.get('view')==='signature'&&
        url.searchParams.get('box')===sender.id)return route.fulfill({json:{signature:''}});
      if(url.pathname==='/api/register')return route.fulfill({json:{site,rows:[],threads:[],progress:{total:0,boxes:0,pending:0}}});
      if(url.pathname==='/api/crm'&&url.searchParams.get('site')===site){
        reads++;
        return route.fulfill({json:stale?{...data,customers:[{...data.customers[0],company:'Changed Buyer'}]}:data});
      }
    }
    errors.push(request.method()+' '+url.pathname);return route.abort();
  });
  const click=s=>p.locator(s).click(),wait=s=>p.locator(s).waitFor();
  const field=k=>p.locator('#exportFields [name="'+k+'"]').first();
  async function put(k,v){
    const input=field(k),details=input.locator('xpath=ancestor::details[not(@open)][1]');
    if(await details.count())await details.locator('summary').click();
    await input.fill(v);
  }
  async function open(link,button){
    await p.goto(prefix+link);await wait(button);
    // Observe exactly what the real renderer sees. Do not mock the PDF output.
    assert.equal(await p.evaluate(()=>typeof window.renderQuotePDF),'undefined');
    await p.evaluate(()=>document.addEventListener('load',e=>{
      if(!e.target.src?.endsWith('/crm-assets/quote-export.js'))return;
      const render=window.renderQuotePDF;
      window.renderQuotePDF=async doc=>{
        window.observedPDF=JSON.parse(JSON.stringify(doc));
        const result=await render(doc);
        window.previewBytes=result.blob.size;
        return result;
      };
    },true));
    await click(button);await wait(button==='#newQuote'?'#editor[open]':'#quoteExport[open]');
  }
  async function ready(){
    await p.locator('#downloadPDF:enabled').waitFor({state:'attached'});
    assert.ok(await p.locator('#quoteExport').evaluate(d=>d.scrollWidth<=d.clientWidth+1));
    const doc=await p.evaluate(()=>window.observedPDF);
    assert.equal(doc.site,site);assert.doesNotMatch(JSON.stringify(doc),privacy);
    assert.equal(await p.locator('#exportPages canvas').count()>0,true);
    return doc;
  }
  async function handoff(warning=false){
    const doc=await ready();
    await click('#emailPDF');await wait('#qeSender:enabled');
    const write=p.locator('#qeMail button.primary');
    assert.equal(await p.locator('#qeSender option').count(),2);
    assert.ok(await write.isDisabled());
    await p.selectOption('#qeSender',sender.id);
    assert.ok((await p.innerText('#qeMail [role=status]')).includes(sender.account));
    if(warning){
      assert.ok(await write.isDisabled());await p.check('#qeMail input');
    }
    if(output)await p.screenshot({path:path.join(output,'quote-sender-'+width+'.png')});
    await write.click();await wait('#mc-to');
    assert.equal(await p.inputValue('#mc-to'),doc.buyerEmail);
    assert.ok((await p.inputValue('#mc-subject')).includes(doc.number));
    if(warning)assert.match(await p.inputValue('#mc-subject'),/^\[(DRAFT|SUPERSEDED|EXPIRED)/);
    assert.equal(await p.inputValue('#mc-body'),'');
    assert.ok((await p.innerText('.mc-sender')).includes(sender.account));
    assert.ok((await p.innerText('.mc-files')).includes(doc.number));
    assert.doesNotMatch(await p.innerText('#tdCompose'),privacy);
    assert.ok(!p.url().includes(doc.number)&&!p.url().includes(doc.buyerEmail));
    assert.ok(!await p.isChecked('.mc-timing input[type=checkbox]'));
    assert.ok(await p.locator('#tdCompose').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
    if(output)await p.screenshot({path:path.join(output,'quote-compose-'+width+'.png')});
    p.once('dialog',d=>d.accept());
    await p.keyboard.press('Escape');await p.waitForSelector('#tdCompose',{state:'hidden'});
    assert.ok(await p.isVisible('#quoteExport[open]'));
  }
  async function download(stem,kind){
    const doc=await ready();assert.equal(doc.kind,kind);
    const [d]=await Promise.all([p.waitForEvent('download'),click('#downloadPDF')]);
    assert.match(d.suggestedFilename(),kind==='pi'?/PI.*\.pdf$/i:/quotation.*\.pdf$/i);
    const file=fs.readFileSync(await d.path()),raw=file.toString('latin1');
    assert.ok(raw.startsWith('%PDF-')&&raw.trimEnd().endsWith('%%EOF'));
    assert.equal(file.length,await p.evaluate(()=>window.previewBytes));
    assert.equal(raw.match(/\/Type\s*\/Page\b/g)?.length,await p.locator('#exportPages canvas').count());
    const text=Array.from(raw.matchAll(/<([0-9a-f]+)> Tj/gi),m=>Buffer.from(m[1],'hex').toString('latin1')).join('\n');
    assert.doesNotMatch(raw,privacy);assert.doesNotMatch(text,privacy);
    assert.ok(text.includes(kind==='pi'?'PROFORMA INVOICE':'QUOTATION'));
    for(const label of ['DELIVERY & COMMERCIAL TERMS','FOR THE SELLER / SUPPLIER','FOR THE BUYER','Authorized Signature:','Company Stamp:'])
      assert.equal(text.includes(label),kind==='pi',label);
    if(kind==='quotation')assert.doesNotMatch(text,/Demo only\. Freight|Advance payment|BANK DETAILS|DEMO-NOT-A-REAL-ACCOUNT/);
    if(site==='orbit'){
      assert.ok(text.includes(doc.buyerName)&&text.includes(doc.buyerPhone));
      if(doc.buyerName!==data.customers[0].company){
        assert.ok(!text.includes(data.customers[0].company)&&!text.includes(data.customers[0].phone));
        for(const value of [doc.buyerAddress,doc.buyerEmail,doc.buyerContact])assert.ok(text.includes(value));
      }
    }
    if(output&&stem)await d.saveAs(path.join(output,'synthetic-'+stem+'.pdf'));
    return doc;
  }
  try{
    if(site==='orbit'){
      await open('&view=quotes&quote=101','#exportQuote');
      const q=await download('quotation','quotation');
      assert.equal(q.items.length,7);assert.equal(q.total,'3863.25');assert.equal(q.bank,null);
      assert.equal(q.buyerName,data.customers[0].company);
      const precise=await p.evaluate(async doc=>{
        const item={...doc.items[0],qty:'1',unit_price:'1234.123456',total:'1234.12'};
        const pdf=await window.renderQuotePDF({...doc,items:[item,...doc.items.slice(1)]});
        return pdf.blob.text();
      },q);
      assert.ok(precise.includes(Buffer.from('USD 1,234.123456').toString('hex')),'keep currency and six-place unit price together');
      await p.selectOption('#exportKindPDF','pi');assert.ok(await p.isDisabled('#downloadPDF'));
      await put('number','PI-SAMPLE-002');await put('po','PO-SAMPLE-9001');
      await put('buyerAddress','18 Example Avenue, Suite 302\nWashington, DC 20001, USA');
      await put('sellerContact','Test Contact · +1 202 555 0115');
      await put('sellerAddress','100 Demonstration Road, Shenzhen, China');
      await put('sellerEmail','sales@example.invalid');
      await put('delivery','15 January 2027');await put('payment','Advance payment');
      await put('incoterm','EXW Shenzhen');await put('details','Sample for layout review only.');
      await put('description','Panel mount, M16 x 1.5, 200 mm leads.');
      await click('#previewPDF');
      const pi=await download('pi','pi');
      assert.equal(pi.bank,null);assert.equal(pi.po,'PO-SAMPLE-9001');
      assert.equal(mailLoaded,0);
      await handoff();
      assert.equal(mailLoaded,1);
      assert.equal(await p.locator('#exportPages canvas').count(),1);
      await p.check('#exportBank');
      await put('beneficiary','Demonstration account only');await put('account','DEMO-NOT-A-REAL-ACCOUNT');
      await put('name','Example Test Bank');await put('country','Demo');await put('method','DEMO ONLY');
      await put('instructions','Sample data for layout review only. Do not transfer funds.');
      assert.ok(await p.isDisabled('#downloadPDF'));await click('#previewPDF');await wait('#exportError');
      await p.check('#confirmBank');await put('po','PO-SAMPLE-9002');
      assert.ok(!(await p.isChecked('#confirmBank')));
      await p.check('#confirmBank');await click('#previewPDF');
      const bank=await download('bank','pi');
      assert.equal(bank.bank.account,'DEMO-NOT-A-REAL-ACCOUNT');
      assert.equal(await p.locator('#exportPages canvas').count(),1);
      if(output)await p.screenshot({path:path.join(output,'export-desktop.png')});
      await p.selectOption('#exportKindPDF','quotation');
      assert.ok(await p.isHidden('#exportBank')&&await field('payment').isHidden());
      const edits={buyerName:'Example Trading LLC',buyerContact:'Jamie Test',buyerPhone:'+1 202 555 0186',
        buyerEmail:'sample@example.invalid',buyerAddress:'23 Example St, Suite 4'};
      for(const [key,value] of Object.entries(edits))await put(key,value);
      await click('#previewPDF');
      const changed=await download(null,'quotation');
      assert.equal(changed.bank,null);
      for(const [key,value] of Object.entries(edits))assert.equal(changed[key],value);
      await handoff();
      assert.equal(mailLoaded,1);
      await click('#emailPDF');await wait('#qeSender:enabled');
      await p.selectOption('#qeSender',sender.id);replaced=true;
      await click('#qeMail .primary');await p.locator('#qeMail p[role=status]').filter({hasText:/已变化/}).waitFor();
      assert.ok(!await p.isVisible('#tdCompose'));replaced=false;
      await p.keyboard.press('Escape');
      await click('#closeExport');await click('#exportQuote');
      const reopened=await ready();
      assert.equal(reopened.bank,null);
      for(const key of Object.keys(edits))assert.equal(reopened[key],q[key]);
      assert.ok(!await p.isChecked('#exportBank'));
      const count=reads,previous=downloads;
      stale=true;await click('#downloadPDF');await wait('#exportError');
      assert.ok(reads>count);assert.equal(downloads,previous);stale=false;
      await click('#closeExport');await click('#revise');
      await p.locator('#items [name=qty]').first().fill('61');
      await click('#draftExport');await wait('#quoteExport[open]');
      await put('number','SAMPLE-REVISION');await click('#previewPDF');
      const revision=await ready();
      assert.match(String(revision.flags),/DRAFT/i);assert.equal(revision.total,'3865.75');
      let discardPrompts=0;
      p.once('dialog',async d=>{discardPrompts++;await d.dismiss()});
      await p.keyboard.press('Escape');
      assert.equal(discardPrompts,1,'warn before dropping an edited preview');
      assert.ok(await p.isVisible('#quoteExport[open]'));
      assert.equal(await field('number').inputValue(),'SAMPLE-REVISION');
      p.once('dialog',async d=>{discardPrompts++;await d.accept()});
      await click('#closeExport');await click('#cancel');
      assert.equal(discardPrompts,2);
      await open('&view=quotes&quote=100','#exportQuote');
      const history=await ready();assert.match(String(history.flags),/SUPERSEDED/i);assert.match(String(history.flags),/EXPIRED/i);
      await handoff(true);
      await open('&view=deals&deal=11','#newQuote');
      await p.fill('#items [name=name]','M12-X test cable');
      await p.fill('#items [name=qty]','25');await p.fill('#items [name=unit_price]','4.20');
      await p.fill('#items [name=discount]','10');await p.fill('#items [name=tax]','13');
      await p.fill('#fields [name=note]','SECRET-NOTE');
      await click('#draftExport');await wait('#quoteExport[open]');
      await put('number','SAMPLE-UNSAVED');await click('#previewPDF');
      const preview=await download('draft','quotation');
      assert.match(String(preview.flags),/DRAFT/i);
      await handoff(true);
      assert.equal(preview.net,'94.50');assert.equal(preview.tax_amount,'12.29');assert.equal(preview.total,'106.79');
      await click('#closeExport');assert.equal(await p.inputValue('#items [name=unit_price]'),'4.20');
      assert.equal(await p.inputValue('#fields [name=note]'),'SECRET-NOTE');await click('#cancel');
    }else{
      await open('&view=quotes&quote=102','#exportQuote');
      await put('buyerAddress','上海市示例工业园区 16 号楼\n上海，中国');
      await click('#previewPDF');
      const long=await download('long','quotation');
      await handoff();
      assert.equal(long.items.length,48);assert.equal(long.currency,'EUR');assert.equal(long.total,'4392.00');
      assert.equal(long.buyerName,data.customers[0].company);
      assert.doesNotMatch(JSON.stringify(long),/orbit|Northstar|DEMO-NOT-A-REAL-ACCOUNT/i);
      assert.ok(await p.locator('#exportPages canvas').count()>=2);
      if(output)await p.screenshot({path:path.join(output,'export-mobile.png')});
      await click('#editExport');await wait('#exportKindPDF');await click('#closeExport');
    }
    assert.deepEqual(errors,[]);
    console.log('PASS',site,width,'downloadable PDF, identity, privacy, amounts, statuses, in-memory mail handoff and no writes');
  }catch(error){
    console.error({errors,notice:await p.locator('#notice').textContent(),fail:await p.locator('#exportError').allTextContents()});
    throw error;
  }finally{await p.close();}
}
(async()=>{
  if(output)fs.mkdirSync(output,{recursive:true});
  const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_PATH});
  try{await test(browser,1440,'orbit');await test(browser,390,'meadow');}
  finally{await browser.close();}
})().catch(e=>{console.error(e.stack?.slice(0,900));process.exitCode=1});
