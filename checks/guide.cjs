'use strict';
// Run against the packaged Worker. All requests are local and use the harness's fake Access identity.
module.exports=async({mf,origin,auth,p,open,resize,png,assert,errors,settle})=>{
  const media=new Set(),get=(path,headers=auth)=>mf.dispatchFetch(origin+path,{headers});
  for(const site of ['orbit','meadow','beacon']){
    await open('/guide?site='+site+'#triage');
    const result=await p.evaluate(()=>{
      const chapters=[...document.querySelectorAll('#sections section')];
      const links=[...document.querySelectorAll('main a')];
      return {
        topics:chapters.map(el=>el.id),
        broken:links.filter(a=>a.getAttribute('href').startsWith('#')&&!document.getElementById(a.hash.slice(1))).map(a=>a.hash),
        targets:links.filter(a=>a.origin===location.origin&&a.pathname!=='/guide').map(a=>a.href),
        images:[...document.querySelectorAll('#sections img')].map(i=>[i.getAttribute('src'),i.getAttribute('width'),i.getAttribute('height'),i.alt]),
        build:document.querySelector('#updates code')?.textContent
      };
    });
    for(const id of ['home','triage','mobile','example','faq','updates','crm','models','storage','reports'])assert.ok(result.topics.includes(id),id);
    assert.equal(new Set(result.topics).size,result.topics.length);
    assert.deepEqual(result.broken,[]);
    assert.match(result.build,/^[a-f0-9]{16}$/);
    for(const href of result.targets){
      const u=new URL(href);assert.equal(u.searchParams.get('site'),site,href);
      if(site==='beacon')assert.ok(!/^\/(crm|operations|assistant|mail-setup|cloud-mail|prospects|followups|campaigns)/.test(u.pathname),href);
    }
    assert.ok(result.images.length>=28);
    for(const [file,w,h,alt] of result.images){assert.ok(w&&h&&alt);media.add(file)}
    if(site!=='beacon')assert.ok(result.targets.includes(origin+'/crm?site='+site+'&view=register&panel=review'));
  }
  for(const src of media){
    const r=await get(src);assert.equal(r.status,200,src);
    assert.equal(r.headers.get('content-type'),'image/png');assert.match(r.headers.get('x-robots-tag'),/noindex/);
    assert.match(r.headers.get('cache-control'),/private/);
    assert.ok(Buffer.from(await r.arrayBuffer()).subarray(0,8).equals(Buffer.from('89504e470d0a1a0a','hex')),src);
  }
  assert.equal((await get([...media][0],{})).status,403);
  assert.notEqual((await get('/static/guide/not-a-photo.png')).status,200);
  const issues=[];
  await open('/guide?site=meadow');
  for(const width of [1440,1121,910,781,768,390,320]){
    await resize(width,width<=390?680:900);
    await p.evaluate(()=>window.scrollTo(0,0));
    if([1440,320].includes(width))await png('manual-'+width);
    if(width<=780){
      assert.ok(!await p.isVisible('#chapters'));
      await p.click('#toggleChapters');
    }
    await p.click('#chapters a[href="#example"]');await settle();
    if(!await p.evaluate(()=>document.querySelector('#example h2').getBoundingClientRect().top>=document.querySelector('#tdTop').getBoundingClientRect().bottom-1))
      issues.push([width,'hidden anchor']);
    await p.click('#tdPageHelp');await p.fill('#guideSearch','误标');
    assert.ok(await p.isVisible('#chapters a[href="#triage"]'));
    await p.click('#chapters a[href="#triage"]');await settle();
    const shot=p.locator('#triage .enlarge');
    await shot.click();
    await p.waitForFunction(()=>document.querySelector('#guidePhoto img').naturalWidth>0);
    await settle();
    assert.ok(await p.isVisible('#guidePhoto button[autofocus]'));
    if(width===320){
      await png('manual-zoom-320');
      await p.click('#photoFit');
      assert.ok(await p.locator('.photo-area').evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      await p.click('#photoFit');
    }
    await p.keyboard.press('Escape');
    assert.equal(await p.inputValue('#guideSearch'),'误标');
    await p.click('#resetSearch');
    await p.fill('#guideSearch','没有新客户');
    assert.ok(await p.isVisible('#faq details[open] p'));
    await p.click('#resetSearch');
    const overflow=await p.evaluate(()=>{
      const bad=[];
      if(document.documentElement.scrollWidth>innerWidth+1)bad.push('document');
      for(const e of document.querySelectorAll('main :is(section,p,h2,dd,dt,li,summary,button,a,figure)')){
        if(e.clientWidth&&e.scrollWidth>e.clientWidth+2)bad.push((e.id||e.tagName)+' '+e.textContent.trim().slice(0,12));
      }
      return bad;
    });
    if(overflow.length)issues.push([width,overflow.slice(0,5)]);
  }
  await p.evaluate(()=>{for(const d of document.querySelectorAll('.figure'))d.open=true;
    for(const i of document.querySelectorAll('main img'))i.loading='eager'});
  await p.waitForFunction(()=>[...document.querySelectorAll('main img')].every(i=>i.naturalWidth>0&&i.naturalHeight>0));
  assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
  assert.deepEqual(errors,[]);assert.deepEqual(issues,[]);
  console.log('PASS guide sections, private screenshots, site isolation, search, keyboard, mobile navigation and anchors');
};
