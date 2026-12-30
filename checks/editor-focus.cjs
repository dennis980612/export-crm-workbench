'use strict';
// Packaged private UI, synthetic libraries and SEO reports. No writes to any site.
module.exports=async({p,open,resize,png,settle,assert,errors})=>{
  const failures=[];
  await p.emulateMedia({reducedMotion:'reduce'});
  await p.route('**/api/content?*',r=>{
    const site=new URL(r.request().url()).searchParams.get('site');
    return r.fulfill({json:{site,items:[],origin:'https://'+site+'.example.invalid',prefixes:{article:'/articles/',product:'/products/'}}});
  });
  await p.route('**/api/site-sync*',r=>{
    const q=new URL(r.request().url()).searchParams;
    return r.fulfill({json:{site:q.get('site'),kind:q.get('kind'),summary:null,sites:[],items:[]}});
  });
  for(const site of ['orbit','meadow','beacon']){
    await open('/content?site='+site+'&kind=article');
    await p.click('#new');await settle();
    for(const [w,h] of [[1440,900],[1024,640],[740,360],[390,844],[320,568]]){
      await resize(w,h);
      for(const id of ['seoSection','codeSection','seoReview','copySection']){
        await p.click('#editorNav a[href="#'+id+'"]');
        const hit=await p.evaluate(id=>{
          const label=document.querySelector('#'+id+' '+(id==='copySection'?'label':'h2'));
          const rect=label.getBoundingClientRect();
          const edge=Math.max(...['#tdTop','#editorNav'].map(s=>document.querySelector(s).getBoundingClientRect().bottom));
          const at=document.elementFromPoint(rect.left+6,rect.top+10);
          return {ok:rect.top>=edge-1&&label.contains(at),top:rect.top,edge};
        },id);
        if(!hit.ok)failures.push([site,w,id,hit.top,hit.edge]);
        if(id==='seoSection'&&w===390||id==='copySection'&&w===320)await png(site+'-'+id+'-'+w);
      }
    }
  }
  await p.route('**/api/seo?*',r=>{
    const common={site:'orbit',tool:'queries',title:'搜索词',created:'2026-12-30',columns:['搜索词','点击','曝光','点击率','平均位置']};
    const rows=Array.from({length:42},(_,i)=>['example '+(100+i),2,80,'2.5%',8]);
    return r.fulfill({json:{reports:{queries:{...common,rows},pages:{...common,tool:'pages',rows:[]}},status:{queries:{ready:true},pages:{ready:true}}}});
  });
  await open('/seo?site=orbit&tool=metrics');
  const table=p.locator('#results'),wrapper=table.locator('..');
  async function check(label,scrollable){
    await p.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    const data=await wrapper.evaluate(el=>[el.tabIndex===0,el.scrollHeight>el.clientHeight+1||el.scrollWidth>el.clientWidth+1]);
    if(data.some(v=>v!==scrollable))failures.push([label,...data]);
  }
  await check('no history',false);
  await p.click('#tools [data-tool=pages]');await check('no rows',false);
  await p.click('#tools [data-tool=queries]');await check('long report',true);
  await wrapper.focus();await p.keyboard.press('PageDown');await settle();
  assert.ok(await wrapper.evaluate(n=>n.scrollTop>0));
  await p.fill('#resultSearch','example 141');await check('one row',false);
  await p.fill('#resultSearch','unknown');await check('no matches',false);
  await p.click('#resetView');await check('restored report',true);
  assert.deepEqual(errors,[]);
  assert.deepEqual(failures,[]);
  console.log('PASS 60 article section jumps across 3 sites, keyboard focus for scrollable SEO results only');
};
