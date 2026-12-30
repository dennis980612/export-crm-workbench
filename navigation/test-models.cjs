// Exercise real navigation and the register shadow root without a Worker or a network.
const {chromium}=require('playwright');
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path');
const read=file=>fs.readFileSync(path.join(__dirname,file),'utf8');
const route=read('route.mjs'),head=route.match(/const html='([^']*nav-assets[^']*)';/)[1];
assert.ok(route.match(/const destinations=new Set\(\[[^\]]+\]/)[0].includes("'/models'"));
const assets={
  '/nav-assets/mark.svg':read('mark.svg'),
  '/nav-assets/all.css':read('all.css'),
  '/nav-assets/all.js':read('all.js').replace('/*TD_ICONS*/{}',()=>read('icons.json')),
  '/register-assets/style.css':read('../register/style.css')
};
const root='https://desk.invalid';
async function test(browser,width,height){
  const page=await browser.newPage({offline:true,serviceWorkers:'block',viewport:{width,height}});
  const errors=[];
  page.on('pageerror',e=>errors.push(e.message));
  page.setDefaultTimeout(4000);
  await page.route('**/*',async r=>{
    const req=r.request(),url=new URL(req.url()),key=url.pathname;
    if(url.origin!==root||req.method()!=='GET'){errors.push('unexpected request');return r.abort();}
    if(assets[key])return r.fulfill({body:assets[key],contentType:key.endsWith('js')?'text/javascript':key.endsWith('css')?'text/css':'image/svg+xml'});
    if(key==='/api/register')return r.fulfill({json:{site:'meadow',today:'2026-12-29',progress:{boxes:1,total:0,done:0,pending:0},rows:[],threads:[],trash:[]}});
    let html='<main>Export CRM</main>';
    if(key==='/crm')html='<main id="registerPane"></main><template id="reg">'+read('../register/index.html')+'</template><script>'+
        read('../register/app.js')+';const panel=document.getElementById("registerPane").attachShadow({mode:"open"});'+
        'panel.append(document.getElementById("reg").content.cloneNode(true));mountRegister(panel,"meadow",{hidden:()=>false,counts(){}});</script>';
    if(key==='/guide')html='<main>'+read('../dashboard/guide.html')+'</main>';
    return r.fulfill({contentType:'text/html',body:'<!doctype html><meta charset="utf-8"><title>Export CRM</title>'+head+'<body>'+html});
  });
  const drawer=async()=>{if(width<=1120)await page.click('#tdMenu');};
  try{
    await page.goto(root+'/crm?site=meadow&view=register&panel=ocr');
    await page.click('#modelSettings');
    assert.equal(page.url(),root+'/models?site=meadow');
    await page.waitForSelector('#tdCrumbs');
    assert.equal(await page.title(),'模型管理 · 外贸跟单台');
    assert.match(await page.textContent('#tdCrumbs'),/全局设置.*模型管理/);
    await drawer();
    assert.equal(await page.locator('#tdRail a[href^="/models"]').count(),1);
    assert.equal(await page.locator('#tdFoot [aria-current=page] svg path').count(),3);
    await page.selectOption('#tdScope','beacon');
    await page.waitForURL(root+'/models?site=beacon');
    await page.click('#tdAllOpen');
    for(const term of ['模型','OCR','免费额度','Clairic','每日用量']){
      await page.fill('#tdAllSearch',term);
      assert.equal(await page.locator('#tdAllLinks a:visible').count(),1);
      assert.equal(await page.getAttribute('#tdAllLinks a:visible','href'),'/models?site=beacon');
    }
    await page.keyboard.press('Escape');
    await page.goto(root+'/guide?site=orbit#models');
    await page.waitForSelector('section#models a[href="/models?site=orbit"]');
    await drawer();
    await page.click('#tdFoot a[data-td="模型管理"]');
    await page.waitForURL(root+'/models?site=orbit');
    assert.deepEqual(errors,[]);
    console.log('PASS model navigation, register, guide and global title',width,height);
  }finally{await page.close();}
}
(async()=>{
  const browser=await chromium.launch({headless:true,executablePath:process.env.BROWSER_PATH,args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND']});
  try{for(const [w,h] of [[1440,900],[390,844],[740,360],[320,568]])await test(browser,w,h);}
  finally{await browser.close();}
})().catch(e=>{console.error(e.stack);process.exitCode=1;});
