const {chromium}=require('playwright');
const assert=require('node:assert/strict'),path=require('node:path');
const origin='https://profile.invalid';
async function test(browser,width,site){
  const p=await browser.newPage({offline:true,serviceWorkers:'block',viewport:{width,height:770}});
  p.setDefaultTimeout(3600);
  const people=[1,2,3].map(id=>({site,id,name:'Buyer '+id,company:'Same Name',email:'buyer'+id+'@example.invalid',grade:'A'}));
  const projects=[1,2,3].map(id=>({id,site,customer_id:1,title:'RFQ '+id,stage:id===2?'won':'review',
    contacts:[{customer_id:1,role:'other'},...(id===3?[]:[{customer_id:2,role:'technical'}])],
    due:id===1?'2020-01-01':'',next_step:'Verify',specs:{},created:'2020-01-01'}));
  projects[0].thread_id='abc';
  const records={site,revision:8,customers:people,deals:projects,suppliers:[],costs:[],
    quotes:[1,2].map(id=>({id,site,deal_id:1,number:'USD-EXAMPLE',revision:id,currency:'USD',total:'20.00',net:'20.00',tax_amount:'0.00',
      items:[{name:'Sample',unit_price:'20',qty:'1',discount:'0',tax:'0',total:'20.00'}],status:'sent',is_latest:id===2,
      created:'2020-01-0'+id,valid_until:'2030-03-31'})),
    logs:[{id:4,site,deal_id:1,channel:'email',text:'Review drawing',created:'2020-01-03'}],
    emails:[{id:9,deal_id:1,folder:'sent',subject:'Drawing',date:'2020-01-04',peer:people[0].email},
      {id:10,site:site==='meadow'?'orbit':'meadow',deal_id:1,subject:'WRONG BRAND',date:'2020-01-04'}]};
  const threads=[{id:'abc',title:'New cloud message',customer_id:1,deal_id:1,people:[],count:2,last:'2020-01-05',events:[]}];
  const errors=[];
  p.on('pageerror',e=>errors.push(e.message));
  await p.route('**/*',route=>{
    const request=route.request(),u=new URL(request.url());
    if(u.origin===origin&&request.method()==='GET'){
      const asset={'/crm':'ui/index.html','/crm-assets/app.js':'ui/app.js','/crm-assets/style.css':'ui/style.css',
        '/register-assets/style.css':'../register/style.css'}[u.pathname];
      if(asset)return route.fulfill({path:path.join(__dirname,asset)});
      if(u.pathname==='/api/crm'&&u.searchParams.get('site')===site)return route.fulfill({json:records});
      if(u.pathname==='/api/register')return route.fulfill({json:{site,today:'2020-01-04',progress:{boxes:1,total:1,done:1,pending:0},rows:[],threads}});
    }
    errors.push(request.method()+' '+u.pathname);return route.abort();
  });
  try{
    const url=origin+'/crm?site='+site+'&view=customers&customer=';
    const tab=key=>p.click('.profile-filters [data-kind='+key+']');
    const timeline=p.locator('#customerTimeline');
    const start=async()=>{await p.goto(url+'2');await timeline.getByText('New cloud message').waitFor();};
    await start();
    assert.equal(await timeline.locator('li').count(),7);
    assert.doesNotMatch(await timeline.innerText(),/RFQ 3|WRONG BRAND/);
    assert.match(await timeline.innerText(),/历史版本/);
    assert.match(await p.innerText('#summary'),/1 项进行中.*1 项逾期/);
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await tab('deals');assert.equal(await timeline.locator('li').count(),2);
    await tab('quotes');assert.equal(await timeline.locator('li').count(),1);
    await timeline.getByText(/V2/).click();
    assert.equal(new URL(p.url()).searchParams.get('quote'),'2');
    await start();await tab('logs');await timeline.locator('button.link').click();
    assert.equal(new URL(p.url()).searchParams.get('deal'),'1');
    await p.waitForSelector('#profileLog-4');
    await start();await tab('mail');
    assert.equal(await timeline.locator('a').getAttribute('href'),'/mail?site='+site+'&id=9');
    await timeline.getByText('New cloud message').click();
    await p.waitForSelector('#threadHistory');
    await p.goto(url+'3');await p.waitForSelector('#joinProject');
    assert.equal(await timeline.count(),0);
    assert.deepEqual(errors,[]);
    console.log('PASS profile',site,width,'participation, current versions, logs, mail, same company isolation');
  }catch(e){console.error(errors,(await p.locator('#summary').innerText()).slice(0,480));throw e;}
  finally{await p.close();}
}
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.BROWSER_PATH});
  try{for(const width of [1440,390,320])await test(browser,width,width===390?'meadow':'orbit');}
  finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1});
