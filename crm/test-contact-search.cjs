'use strict';
// Offline generated CRM assets, fabricated records and a local request recorder.
const assert=require('node:assert/strict'),path=require('node:path');
const {chromium}=require('playwright');
const root='https://contacts.invalid';
const assets={'/crm':'ui/index.html','/crm-assets/app.js':'ui/app.js','/crm-assets/style.css':'ui/style.css','/register-assets/style.css':'../register/style.css'};

function fixture(site){
  const person=(id,name,email,company='',phone='')=>({id,site,name,company,email,phone,country:'',note:'',grade:'',created:'2026-01-01'});
  const customers=Array.from({length:1500},(_,i)=>person(i+1,'Contact '+i,'test'+i+'@example.invalid'));
  customers.push(person(1501,'Alex Wang','sales@'+site+'.invalid','Cloud Works','+86 138-0123-9876'),
    person(1502,'Alex Wang','tech@'+site+'.invalid','Cloud Works','+86 137-2345-6078'),
    {...person(1503,'Alex Wang','tech@'+(site==='orbit'?'meadow':'orbit')+'.invalid','Cloud Works'),site:site==='orbit'?'meadow':'orbit'});
  const deal=id=>({site,id,customer_id:1501,contacts:[{customer_id:1501,role:'procurement'}],title:'Fixture '+id,stage:'review',
    source:'manual',specs:{},note:'',due:'2027-04-21',next_step:'Check',created:'2026-01-01',stage_since:'2026-01-01'});
  const quote={site,id:1,deal_id:72,number:'Q1',revision:1,currency:'USD',total:'22.00',status:'sent',
    created:'2026-01-01',issued_on:'2026-01-01',sent_on:'2026-01-01',valid_until:'2026-02-01',items:[],is_latest:true};
  return {site,revision:1,customers,deals:[deal(71),deal(72)],quotes:[quote],logs:[],costs:[],emails:[],suppliers:[]};
}

async function test(browser,width,site){
  const page=await browser.newPage({offline:true,serviceWorkers:'block',viewport:{width,height:810}});
  const other=site==='orbit'?'meadow':'orbit',data=fixture(site),writes=[],errors=[];
  const open=id=>page.goto(root+'/crm?site='+site+'&view=deals&deal='+id);
  const main=page.locator('#primarySearch'),member=page.locator('#participants input[role=combobox]');
  const selected=()=>page.inputValue('#fields input[name=customer_id]');
  const options=page.locator('[role=listbox]:visible [role=option]');
  const picker=page.locator('#editor[open][data-kind=deal]');
  const sales='sales@'+site+'.invalid',tech='tech@'+site+'.invalid';
  page.setDefaultTimeout(4500);
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async route=>{
    const req=route.request(),url=new URL(req.url());
    if(url.origin===root){
      if(req.method()==='GET'){
        if(assets[url.pathname])return route.fulfill({path:path.join(__dirname,assets[url.pathname])});
        if(url.pathname==='/api/register')return route.fulfill({json:{site,rows:[],threads:[],progress:{boxes:0,pending:0,total:0}}});
        if(url.pathname==='/api/crm'&&url.searchParams.get('site')===site)return route.fulfill({json:data});
      }else if(req.method()==='POST'&&url.pathname==='/api/crm/deal'){
        const body=req.postDataJSON();
        writes.push(body);
        if(body.id===71)Object.assign(data.deals[0],body);
        return route.fulfill({json:{id:71,revision:++data.revision}});
      }
    }
    errors.push(req.method()+' '+url.pathname);
    return route.abort();
  });
  try{
    await open(71);
    await page.click('#newDeal');
    await picker.waitFor();
    assert.equal(await selected(),'');
    await main.click();
    assert.equal(await options.count(),30);
    await main.fill('Works   tech@');
    assert.equal(await options.count(),1);
    assert.ok(await page.isDisabled('#addParticipant'));
    await main.press('Enter');
    assert.equal(await selected(),'1502');
    await main.fill('test1499@example.invalid');
    assert.equal(await options.count(),1);
    await main.press('Escape');
    assert.equal(await selected(),'1502');
    await page.click('#cancel');
    await page.click('#newDeal');await picker.waitFor();
    await main.fill('Alex Wang');
    await options.filter({hasText:sales}).waitFor();
    assert.equal(await options.count(),2);
    assert.equal(await selected(),'');
    await main.press('Enter');
    assert.equal(await selected(),'','ambiguous results require an explicit selection');
    assert.equal(await options.count(),2);
    assert.equal(writes.length,0);
    assert.ok(await picker.evaluate(el=>el.scrollWidth<=el.clientWidth+1),'dialog width');
    await main.press('ArrowDown');
    await main.press('ArrowDown');
    await main.press('Enter');
    assert.equal(await selected(),'1502');
    await main.fill('Cloud Works');
    await options.filter({hasText:tech}).click();
    assert.equal(await selected(),'1502');
    await main.fill('01239876');
    await options.filter({hasText:sales}).waitFor();
    assert.equal(await selected(),'1502');
    await main.press('Escape');
    assert.ok(await picker.isVisible());
    assert.equal(await selected(),'1502');
    await page.click('#cancel');
    await page.click('#editDeal');
    assert.equal(await selected(),'1501');
    const display=await main.inputValue();
    await main.fill('tech@'+other+'.invalid');
    await picker.getByText(/未找到匹配的联系人/).waitFor();
    assert.equal(await options.count(),0);
    if(await page.isEnabled('#save'))await page.click('#save');
    assert.ok(await picker.isVisible());
    assert.equal(await selected(),'1501');
    assert.equal(writes.length,0);
    await main.fill('Cloud Works');
    await options.filter({hasText:tech}).waitFor();
    assert.equal(await options.count(),2);
    if(process.env.SEARCH_SCREENSHOTS)await page.screenshot({path:path.join(process.env.SEARCH_SCREENSHOTS,'search-'+width+'.png')});
    await page.locator('[data-clear-contact]:visible').first().click();
    assert.equal(await selected(),'1501');
    await page.click('#cancel');
    await page.click('#manageParticipants');
    assert.equal(await main.inputValue(),display);
    assert.equal(await page.inputValue('#primaryRole'),'procurement');
    await page.click('#addParticipant');
    await member.fill('Cloud Works');
    await options.filter({hasText:tech}).waitFor();
    assert.equal(await options.count(),1);
    await member.fill(tech.toUpperCase());
    await options.filter({hasText:tech}).waitFor();
    await member.press('ArrowDown');await member.press('Enter');
    assert.equal(await page.inputValue('#participants .participant-id'),'1502');
    assert.equal(writes.length,0);
    await page.selectOption('.participant-role','technical');
    await page.click('.participant-primary');
    assert.equal(await selected(),'1502');
    assert.equal(await page.inputValue('#primaryRole'),'technical');
    assert.equal(await page.inputValue('.participant-id'),'1501');
    assert.equal(await page.inputValue('.participant-role'),'procurement');
    await page.click('#save');
    await picker.waitFor({state:'hidden'});
    assert.equal(writes.length,1);
    assert.equal(writes[0].site,site);
    assert.equal(writes[0].customer_id,1502);
    assert.deepEqual(writes[0].contacts,[{customer_id:1502,role:'technical'},{customer_id:1501,role:'procurement'}]);
    await open(72);await page.click('#editDeal');
    assert.equal(await main.isEditable(),false);
    assert.equal(await selected(),'1501');
    await page.click('#addParticipant');
    await member.fill(tech);
    await options.filter({hasText:tech}).waitFor();await member.press('Enter');
    assert.equal(await page.inputValue('.participant-id'),'1502');
    assert.ok(await page.isDisabled('.participant-primary'));
    await page.click('#cancel');
    assert.equal(writes.length,1);
    assert.deepEqual(errors,[]);
    console.log('PASS',site,width,'1502 contacts, name and company disambiguation, email, phone, cancel, single save, promotion, duplicate and quote locks');
  }catch(e){
    console.error({errors,writes:writes.length,notice:await page.textContent('#notice'),display:await picker.innerText({timeout:400}).then(x=>x.slice(0,320)).catch(()=>null)});
    throw e;
  }finally{await page.close();}
}

(async()=>{
  const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_PATH});
  try{
    await test(browser,1440,'orbit');
    await test(browser,390,'meadow');
    await test(browser,320,'orbit');
  }finally{await browser.close();}
})().catch(e=>{console.error(e.stack?.slice(0,800));process.exitCode=1});
