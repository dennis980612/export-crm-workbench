'use strict';
const {chromium}=require(process.env.PLAYWRIGHT||'playwright');
const assert=require('node:assert/strict');
const path=require('node:path');
async function run(browser,width){
  const p=await browser.newPage({viewport:{width,height:width<500?640:850},offline:true});
  p.setDefaultTimeout(3500);
  const errors=[],base='https://editor.invalid';
  p.on('pageerror',e=>errors.push(e.message));
  await p.route('**/*',route=>{
    const req=route.request(),url=new URL(req.url()),key=url.pathname;
    if(url.origin===base&&req.method()==='GET'){
      const asset={'/content':'index.html','/content/app.js':'app.js','/content/style.css':'style.css'}[key];
      if(asset)return route.fulfill({path:path.join(__dirname,asset)});
      const site=url.searchParams.get('site'),kind=site==='orbit'?'product':'article';
      const items=Array.from({length:85},(_,i)=>({site,kind,id:'i'+i,revision:1,source:'desk',title:'Example '+i,
        description:'Summary',path:'/examples/test-'+i,state:'draft',body:'Mock text',dirty:true}));
      if(key==='/api/content')return route.fulfill({json:{site,items,origin:'https://'+site+'.example.invalid',prefixes:{article:'/articles/',product:'/products/'}}});
      if(key==='/api/content/item')return route.fulfill({json:{item:items.find(x=>x.id===url.searchParams.get('id'))}});
    }
    errors.push(key);return route.abort();
  });
  try{
    await p.goto(base+'/content?site=orbit');
    // Reproduce the two sticky bars of the private workspace.
    await p.addStyleTag({content:'body{--td-top:58px}header{position:sticky;top:0;z-index:35;height:58px}.editor-nav{top:var(--td-top)}'});
    const visible=async(selector)=>p.locator(selector).evaluate(el=>{
      const r=el.getBoundingClientRect();return r.top>=58&&r.bottom<=innerHeight;
    });
    for(const site of ['orbit','beacon','meadow']){
      await p.selectOption('#site',site);
      await p.waitForSelector('#new:enabled');
      assert.equal(await p.isHidden('[data-kind=product]'),site==='beacon');
      await p.click('#next');
      await p.waitForSelector('#rows tr:first-child:has-text("Example 40")');
      assert.ok(await visible('#rows tr:first-child'),'pagination should show the first row at '+width);
      const edit=p.locator('#rows tr').nth(22).getByRole('button',{name:'编辑',exact:true});
      await edit.click();await p.waitForSelector('#title');
      assert.equal(await p.inputValue('#title'),'Example 62');
      if(site!=='orbit'){
        await p.click('#editorNav a[href="#codeSection"]');
        const nav=await p.locator('#editorNav').boundingBox(),code=await p.locator('#codeSection').boundingBox();
        assert.ok(code.y>=nav.y+nav.height,'code heading hidden under sticky navigation');
      }
      await p.click('#back');
      assert.ok(await edit.evaluate(el=>document.activeElement===el),'restore action focus at '+width);
      assert.ok(await visible('#rows tr:nth-child(23) .action'),'restore visible action at '+width);
      await p.click('#prev');
      assert.ok(await visible('#rows tr:first-child'),'previous page at '+width);
    }
    assert.deepEqual(errors,[]);
    console.log('PASS content pagination and edit return',width);
  }finally{await p.close();}
}
(async()=>{
  const browser=await chromium.launch({executablePath:process.env.BROWSER_PATH});
  try{for(const w of [1440,390,320])await run(browser,w);}finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
