module.exports=async({p,ctx,open,settle,resize,png,errors,assert,origin})=>{
  await ctx.addInitScript(()=>{
    window.old83=0;window.count83=0;
    function check(){
      const b=document.body;
      if(b){
        window.count83++;
        if([...b.querySelectorAll(':scope>header,:scope>#mirror,:scope>.td-live,:scope>.cloud-bar')].some(e=>e.offsetHeight&&getComputedStyle(e).visibility==='visible'))window.old83++;
      }
      if(window.count83<200)requestAnimationFrame(check);
    }
    requestAnimationFrame(check);
  });
  const links=[],records=[],issues=[];
  await open('/?site=meadow');await p.waitForSelector('#cards .site-panel');
  await p.click('#tdAllOpen');
  for (const site of ['orbit','meadow','beacon']){
    await p.selectOption('#tdAllSite',site);
    const list=await p.locator('#tdAllLinks a').evaluateAll(items=>items.map(a=>[a.innerText,a.getAttribute('href')]));
    for(const [name,href] of list){
      const u=new URL(href,origin);assert.equal(u.searchParams.get('site'),site);
      assert.equal(u.origin,origin);links.push([site,name,href]);
    }
    console.log(site,list.length);
  }
  await p.keyboard.press('Escape');
  const queue=[...links];
  async function run(width,height){
    const page=await ctx.newPage();await page.setViewportSize({width,height});
    page.setDefaultTimeout(12000);page.on('pageerror',e=>issues.push([page.url(),e.message.slice(0,120)]));
    while(queue.length){
      const [site,name,href]=queue.shift();
      try{
        const r=await page.goto(origin+href);
        await page.waitForLoadState('networkidle',{timeout:5500}).catch(()=>{});
        const details=await page.evaluate(()=>({
          old83:window.old83,frames83:window.count83,scope:document.querySelector('#tdScope')?.value,page:document.body.dataset.tdPage,
          current:document.querySelector('#site')?.value,title:document.title,
          scroll:document.documentElement.scrollWidth-innerWidth,
          pane:[...document.querySelectorAll('dialog[open]')].map(n=>n.id),
          view:document.querySelector('#views [aria-pressed=true],#opTabs [aria-pressed=true]')?.dataset.view,
          route:location.pathname+location.search+location.hash,
          notice:document.querySelector('#notice:not([hidden])')?.innerText.slice(0,85)
        }));
        const asked=new URL(href,origin);
        if(details.old83||!details.frames83||!r.ok()||details.scroll>2||details.scope!==site||(details.current&&details.current!==site)||(asked.searchParams.get('view')&&details.view!==asked.searchParams.get('view'))||asked.searchParams.has('tool')&&asked.pathname==='/crm'&&!details.pane.length)issues.push({name,href,width,details});
        records.push({site,name,href,width,details});
      }catch(e){issues.push([href,e.message.slice(0,140)])}
    }
    await page.close();
  }
  await Promise.all([run(1440,900),run(390,844),run(320,568)]);
  console.log('frames',records.reduce((n,r)=>n+r.details.frames83,0));console.log('checked',records.length,'issues',issues.length,JSON.stringify(issues).slice(0,890));
  require('fs').writeFileSync(__dirname+'/links-report.json',JSON.stringify({records,issues,errors},null,2));
}
