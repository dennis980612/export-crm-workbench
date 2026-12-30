module.exports=async({p,open,png,settle,resize,assert,errors,origin})=>{
  const seen=[];
  p.setDefaultTimeout(8000);
  let compact=false;
  await p.addInitScript(()=>{
    window.frames83=[];
    function frame(){
      const b=document.body;
      if(b){
        const visible=node=>node&&node.getClientRects().length&&getComputedStyle(node).visibility==='visible'&&parseFloat(getComputedStyle(node).opacity)>0;
        const legacy=Array.from(b.querySelectorAll(':scope>header,:scope>#mirror,:scope>.td-live,:scope>.cloud-bar')).some(visible);
        const main=b.querySelector(':scope>main'),shell=!!document.querySelector('#tdShell');
        const box=main?.getBoundingClientRect();
        const i=document.querySelector('main #site,#panelSite');
        frames83.push([Math.round(performance.now()),+legacy,+shell,box?Math.round(box.left):-1,box?Math.round(box.top):-1,parseInt(getComputedStyle(b).paddingLeft),visible(i)?i.value:'-',+!!visible(main)]);
      }
      if(frames83.length<500)requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  });
  await p.route(/\/nav-assets\/all\.js(?:\?.*)?$/,async r=>{await new Promise(ok=>setTimeout(ok,550));await r.fallback()});
  const visit=async(path,width,start)=>{
    await resize(width,width<600?700:860);
    if(start)await p.evaluate(()=>{localStorage.setItem('td.rail','compact')});
    await p.goto(origin+path,{waitUntil:'commit'});
    await p.waitForSelector('body',{state:'attached'});
    if(['/crm?site=meadow&view=customers','/cloud-mail?site=meadow'].includes(path)){
      await p.waitForTimeout(270);await png(path.startsWith('/crm')?'crm-'+width:'inbox-'+width);
    }
    await p.waitForSelector('#tdShell');await p.waitForTimeout(275);
    const data=await p.evaluate(()=>window.frames83);
    const result={path,width,compact,legacy:data.filter(r=>r[1]).length,frames:data.length,
      widths:[...new Set(data.filter(r=>r[7]).map(r=>r[5]))],before:data.find(r=>r[7]&&!r[2]),after:data.at(-1)};
    seen.push(result);console.log(JSON.stringify(result));
  };
  await visit('/crm?site=meadow&view=customers',1440);
  await visit('/cloud-mail?site=meadow',390);
  await visit('/content?site=meadow&kind=article',1440);
  compact=true;await visit('/crm?site=meadow&view=customers',1260,true);
  require('fs').writeFileSync(__dirname+'/cloud.json',JSON.stringify(seen,null,2));
  assert.deepEqual(errors,[]);
  for(const test of seen){
    assert.ok(test.frames>2);
    assert.equal(test.legacy,0,test.path);
    assert.equal(test.after[2],1,test.path);
    assert.equal(test.after[6],'meadow',test.path);
    assert.deepEqual(test.widths,[test.width<=1120?0:test.compact?68:224]);
  }
  {
    // If the navigation download fails, keep the page and a recovery control.
    await p.route(/\/nav-assets\/all\.js(?:\?.*)?$/,route=>route.abort(),{times:1});
    await p.goto(origin+'/content/?site=beacon&kind=article');
    await p.waitForSelector('#tdStartup a');
    assert.equal(await p.getAttribute('body','data-td-page'),'content');
    assert.equal(await p.inputValue('#site'),'beacon');
    assert.equal(await p.locator('body>header:visible,#tabs [data-kind=product]:visible').count(),0);
    await p.click('#tdStartup a');await p.waitForSelector('#tdShell');
    assert.equal(await p.locator('#tdStartup').count(),0);
    assert.equal(await p.inputValue('#tdScope'),'beacon');
    assert.deepEqual(errors,[]);
  }
}
