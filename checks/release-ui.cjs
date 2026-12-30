'use strict';
const {version}=require('../package.json');
const {history}=require('../core/releases.json');
module.exports=async({open,p,resize,png,errors,assert,settle})=>{
  assert.equal(history[0].version,version);
  const name='v'+version;
  for(const [site,width] of [['orbit',1440],['meadow',390],['beacon',320]]){
    await resize(width,width===320?600:880);
    await open('/?site='+site);
    const footer=p.locator('#deskRelease'),link=p.locator('#tdVersion');
    assert.equal(await footer.innerText(),'外贸跟单台 '+name);
    for(const item of [footer,link]){
      const dest=new URL(await item.getAttribute('href'),p.url());
      assert.equal(dest.pathname,'/guide');assert.equal(dest.hash,'#updates');
      assert.equal(dest.searchParams.get('site'),site);
    }
    if(width<=1120){await p.click('#tdMenu');await settle()}
    assert.equal(await link.innerText(),name);
    assert.ok(await link.evaluate(el=>{
      const r=el.getBoundingClientRect();return el.scrollWidth<=el.clientWidth+1&&r.bottom<=innerHeight+1&&el.contains(document.elementFromPoint(r.x+8,r.y+16));
    }));
    if(width===390)await png('version-menu-mobile');
    await open('/guide?site='+site+'#updates');
    await p.waitForSelector('#updates h3');
    assert.equal(await p.locator('#updates strong').first().innerText(),'Export CRM '+name);
    assert.match(await p.locator('#updates code').innerText(),/^[a-f0-9]{16}$/);
    for(const release of history)assert.equal(await p.locator('#updates h3').filter({hasText:'v'+release.version+' · '}).count(),1);
    for(const [id,note] of Object.entries(history[0].notes)){
      if(id==='updates')continue;
      const change=p.locator('#'+id+' .chapter-change');
      assert.ok((await change.innerText()).includes(note));assert.equal(await change.locator('a').innerText(),name);
    }
    assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    assert.ok(!await p.locator('body').innerHTML().then(html=>/__TD_(?:VERSION|GUIDE_HTML|BUILD_ID)__/.test(html)));
    if(width===1440||width===320)await png('version-'+width);
    if(width===1440){
      await p.click('#tdCollapse');await settle();
      assert.ok(await link.evaluate(el=>el.scrollWidth<=el.clientWidth+1));
      await p.click('#tdCollapse');await settle();
    }
  }
  assert.deepEqual(errors,[]);console.log('PASS consistent version and handbook for all sites, compact desktop and mobile');
};
