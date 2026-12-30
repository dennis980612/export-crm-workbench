'use strict';
// Synthetic private Worker, never request a real Bing site or a real key.
module.exports=async({p,open,resize,settle,assert,png,errors,mf})=>{
  await p.emulateMedia({reducedMotion:'reduce'});
  const sites=['orbit','meadow','beacon'],posts=[],failures=[];
  const stamp='2026-12-30 09:10:00',date=d=>'2026-12-'+String(d).padStart(2,'0');
  const bing={connected:true,sites:[],daily:[],sync:{}};
  for(const [i,site] of sites.entries()){
    bing.sync[site]={url:'https://'+site+'.example.invalid/',last_success:stamp,last_attempt:stamp,error:'',busy:false,inIndex:122+i,crawlDate:date(24)};
    for(let d=1;d<=24;d++)if(site!=='orbit'||d!==21)bing.daily.push({site,date:date(d),clicks:d%5,impressions:30+i*10+(d%7)*4,source:'Bing'});
  }
  bing.daily.sort((a,b)=>a.date.localeCompare(b.date));
  const db=await mf.getD1Database('DB');
  await db.prepare("UPDATE desk_daily SET source='CSV' WHERE site='orbit' AND date=?").bind(date(20)).run();
  let reply=bing,reads=0;
  await p.route('**/api/bing/home',r=>{reads++;return r.fulfill({json:reply})});
  await p.route('**/api/bing',r=>{posts.push(r.request().postDataJSON());return r.fulfill({json:{queued:true,message:'待同步'}})});
  const mode=value=>'#engines [data-engine="'+value+'"]';
  const choose=async value=>{await p.click(mode(value));await settle()};
  const panel=id=>'#cards [data-site="'+id+'"]';
  async function layout(tag){
    for(const w of [1440,1121,1024,901,768,731,390,320]){
      await resize(w,w<400?720:890);
      const over=await p.evaluate(()=>{
        const list=[];
        if(document.documentElement.scrollWidth>innerWidth+1)list.push('page width');
        for(const el of document.querySelectorAll('.heading,#engines,#bingTools,#cards,#manager,.metrics,.engine-totals,.panel-links,.site-panel, #tdTop, #tdCrumbs strong, button, .site-panel a, #manager td, #cards b')){
          if(el.closest('#tdRail')||!el.clientWidth||!el.clientHeight)continue;
          if(el.scrollWidth>el.clientWidth+2)list.push([el.id||el.className||el.nodeName,el.scrollWidth,el.clientWidth]);
        }
        return list.slice(0,6);
      });
      if(over.length)failures.push([tag,w,over]);
      if([1440,390].includes(w)){
        await p.locator('.heading').evaluate(n=>window.scrollBy(0,n.getBoundingClientRect().top-70));
        await png('engines-'+tag+'-'+w);
      }
    }
  }
  await open('/?site=orbit');
  assert.equal(await p.getAttribute(mode('google'),'aria-pressed'),'true');
  const baseline=await p.textContent(panel('orbit')+' .metrics');
  await choose('bing');
  assert.equal(reads,1);
  assert.match(await p.innerText(panel('orbit')),/122/);
  assert.equal(await p.getAttribute('.keyword-link','href'),'/gsc-alerts?site=orbit&engine=bing#queries');
  await choose('compare');
  assert.equal(reads,1);
  assert.equal(new URL(p.url()).searchParams.get('engine'),'compare');
  const both=[18,19,22,23,24];
  const summary=await p.innerText(panel('orbit')+' .engine-totals');
  assert.ok(summary.includes('5/7'));
  assert.ok(summary.includes(both.reduce((s,d)=>s+210+d*7,0).toLocaleString('en-US')));
  assert.ok(summary.includes(both.reduce((s,d)=>s+30+(d%7)*4,0).toLocaleString('en-US')));
  assert.equal(await p.locator('#cards .trendPlot path.series').count(),1);
  assert.equal(await p.locator('#cards .trendPlot path.prior').count(),1);
  await layout('compare');
  await p.selectOption('#panelSite','');
  assert.equal(await p.locator('.site-panel').count(),3);
  await layout('all');
  await p.click(panel('meadow')+' .details-link');await settle();
  assert.equal(await p.inputValue('#tableSite'),'meadow');
  assert.equal(await p.locator('#table tbody tr').count(),14);
  assert.ok(await p.isHidden('#openImport'));
  assert.ok(await p.isHidden('#exportRange'));
  await layout('detail');
  await p.selectOption('#tableSite','orbit');
  assert.equal(await p.locator('#table tbody tr').count(),14);
  assert.equal(new URL(p.url()).searchParams.get('engine'),'compare');
  const download=p.waitForEvent('download');await p.click('#exportEngines');
  const file=await download;
  const records=require('fs').readFileSync(await file.path(),'utf8');
  assert.match(records,/Google/);assert.match(records,/Bing/);assert.doesNotMatch(records,/Meadow|Beacon/);
  await choose('bing');
  assert.equal(await p.locator('#table tbody tr').count(),7);
  assert.doesNotMatch(await p.innerText('#table tbody'),/GSC|Google/);
  await p.click('#sync');await settle();
  assert.deepEqual(posts,[{op:'refresh',site:'orbit'}]);
  await choose('google');
  assert.ok(await p.isVisible('#openImport'));assert.ok(await p.isHidden('#exportEngines'));
  await open('/?site=orbit');assert.equal(await p.textContent(panel('orbit')+' .metrics'),baseline);
  await open('/?site=beacon&engine=bing');await p.waitForSelector(panel('beacon'));
  assert.equal(await p.locator('.site-panel').count(),1);assert.ok(await p.isHidden('#business'));
  assert.match(await p.innerText('#cards'),/124/);
  await layout('bing');
  await open('/?site=orbit&detail=meadow&engine=bing#data');
  assert.equal(await p.inputValue('#tableSite'),'orbit');
  assert.doesNotMatch(await p.innerText('#table tbody'),/Meadow/);
  reply={...bing,connected:false};
  await open('/?site=orbit&engine=bing');
  assert.ok(await p.isDisabled('#sync'));
  assert.match(await p.innerText('#bingStatus'),/历史/);
  reply={connected:false,sites:[],daily:[],sync:{}};
  await open('/?site=meadow&engine=bing#data');
  assert.equal(await p.getAttribute('#bingLink','href'),'/gsc-alerts?site=meadow&engine=bing#bingSetup');
  assert.ok(await p.isDisabled('#sync'));assert.ok(await p.isHidden('#openImport'));
  await layout('setup');
  assert.deepEqual(errors,[]);assert.deepEqual(failures,[]);
  console.log('PASS Google / Bing / matched comparisons, CSV, missing days, 3 sites, 8 screen widths, disconnected state and isolated sync');
};
