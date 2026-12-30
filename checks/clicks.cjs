module.exports=async({p,open,resize,png,assert,errors,origin})=>{
  const count=[];
  p.setDefaultTimeout(8000);
  await p.addInitScript(()=>{
    window.stats={frames:0,old:0,wrong:0,noShell:0,wrongTab:0,widths:[]};
    const q=new URLSearchParams(location.search),site=q.get('site');
    function frame(){
      const b=document.body;
      const visible=e=>e&&e.getClientRects().length&&getComputedStyle(e).visibility==='visible';
      if(b){
        stats.frames++;
        if([...b.querySelectorAll(':scope>header,:scope>#mirror,:scope>.td-live,:scope>.cloud-bar')].some(visible))stats.old++;
        if(!visible(document.querySelector('#tdTop')))stats.noShell++;
        if(site&&[...document.querySelectorAll('main #site,main #panelSite,#tdScope')].some(e=>e.value&&e.value!==site&&visible(e)))stats.wrong++;
        const tab=document.querySelector('#tabs [aria-pressed=true][data-kind]');
        if(tab&&q.get('kind')&&q.get('kind')!==tab.dataset.kind&&visible(tab))stats.wrongTab++;
        const w=getComputedStyle(b).paddingLeft;
        if(!stats.widths.includes(w))stats.widths.push(w);
      }
      if(stats.frames<500)requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame);
  });
  await p.route(/\.js(?:\?.*)?$/,async r=>{
    const path=new URL(r.request().url()).pathname;
    const lag=path==='/nav-assets/all.js'?135:path.endsWith('/app.js')?520:20;
    await new Promise(ok=>setTimeout(ok,lag));await r.fallback()
  });
  const save=async label=>{
    await p.waitForLoadState('load');await p.waitForSelector('#tdShell');await p.waitForTimeout(135);
    const row=await p.evaluate(()=>({path:location.pathname,...window.stats}));console.log(label,JSON.stringify(row));count.push(row)
  };
  for(const [w,h] of [[1440,860],[390,800]]){
    await resize(w,h);await p.goto(origin+'/?site=meadow');await save('home'+w);
    const visit=async(group,name,url)=>{
      if(w<1121)await p.click('#tdMenu');
      const item=p.locator('#tdLinks [data-td="'+name+'"]');
      if(!await item.isVisible())await p.locator('#tdLinks summary[aria-label="'+group+'"]').click();
      await item.click();await p.waitForURL(u=>u.pathname===url);await save(name+w)
    };
    await visit('客户管理','询盘项目','/crm');
    await visit('邮箱','云端邮箱','/cloud-mail');
    await visit('网站管理','文章管理','/content');
    await p.goBack();await save('back'+w);
    await p.goForward();await save('forward'+w);
    await visit('系统设置','操作手册','/guide');
  }
  require('fs').writeFileSync(__dirname+'/cloud-clicks.json',JSON.stringify(count));
  assert.deepEqual(errors,[]);
  for(const row of count){assert.ok(row.frames);assert.equal(row.old,0);assert.equal(row.wrong,0);assert.equal(row.widths.length,1);assert.equal(row.wrongTab,0)}
}
