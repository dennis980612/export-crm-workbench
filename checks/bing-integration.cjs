'use strict';
// Use the complete private Worker and local D1. All three brands must work before authorization.
module.exports=async({p,open,resize,mf,origin,auth,png,assert,errors,settle})=>{
 const get=path=>mf.dispatchFetch(origin+path,{headers:auth});
 const sites=['orbit','meadow','beacon'];
 const keys=new Set();
 for(const [i,site] of sites.entries()){
   await resize([1440,390,320][i],844);
   const res=await get('/api/bing?site='+site);
   assert.equal(res.status,200);
   const r=await res.json();
   assert.equal(r.site,site);assert.equal(r.connected,false);assert.deepEqual(r.daily,[]);
   assert.deepEqual(r.pages,[]);assert.deepEqual(r.queries,[]);assert.deepEqual(r.verified,{});
   assert.equal(new URL(r.indexNow.url).hostname,site+'.example.invalid');keys.add(r.indexNow.key);
   await open('/gsc-alerts?site='+site+'&engine=bing#bingSetup');
   await p.locator('#bingKey:enabled').waitFor();
   assert.equal(await p.inputValue('#bingKey'),'');
   assert.equal(await p.getAttribute('#bingKey','type'),'password');
   assert.equal(await p.getAttribute('#tdPageHelp','href'),'/guide?site='+site+'#bing');
   assert.ok(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
   await png('bing-setup-'+site);
   await p.click('#googleEngine');
   await p.waitForSelector('#googleEngine[aria-current=page]');
   assert.equal(await p.isVisible('#bingKey'),false);
   assert.equal(await p.inputValue('#site'),site);
   await open('/?site='+site+'&engine=compare');
   await p.waitForSelector('[data-engine="compare"][aria-pressed=true]');
   await settle();
   assert.equal(await p.getAttribute('#tdLinks a[data-td="数据明细"]','href'),'/?site='+site+'&engine=compare#data');
   await p.click('#tdAllOpen');await p.fill('#tdAllSearch','IndexNow');
   assert.equal(await p.locator('#tdAllLinks a:visible').first().getAttribute('href'),'/gsc-alerts?site='+site+'&engine=bing#bingSetup');
   await p.keyboard.press('Escape');
 }
 assert.equal(keys.size,3);
 assert.equal((await mf.dispatchFetch(origin+'/api/bing/home')).status,403);
 assert.equal((await get('/api/bing?site=unrecognized')).status,400);
 assert.equal((await get('/api/bing?site=meadow&site=orbit')).status,400);
 const daily=await(await get('/api/state')).json();
 assert.ok(daily.daily.length>0&&daily.daily.every(r=>r.source==='GSC'));
 assert.equal((await (await get('/api/bing/home')).json()).daily.length,0);
 assert.deepEqual(errors,[]);
 console.log('PASS 3 disconnected sites, private access, Bing setup, engine links, independent Google history');
};
