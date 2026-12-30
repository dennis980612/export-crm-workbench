'use strict';
// The help link must use the active site and view, never a record or draft URL.
module.exports=async({p,open,assert,errors})=>{
  const help=p.locator('#tdPageHelp');
  const issues=[];
  async function check(topic,site,widths=[320,768,1121]){
    const href=topic==='guideSearch'?'#guideSearch':'/guide?site='+site+'#'+topic;
    assert.equal(await help.getAttribute('href'),href,p.url());
    assert.equal(await help.getAttribute('target'),topic==='guideSearch'?null:'_blank');
    for(const width of widths){
      await p.setViewportSize({width,height:width<400?600:900});
      const findings=await p.evaluate(()=>{
        const errors=[];
        const rect=el=>el.getBoundingClientRect();
        const controls=Array.from(document.querySelectorAll('#tdTop,#tdCrumbs strong,#tdTools,#tdTools>a,#tdTools>button')).filter(el=>el.offsetWidth);
        const button=document.querySelector('#tdPageHelp');
        const b=rect(button);
        if(b.width<34||b.height<34||b.left<0||b.right>innerWidth||!button.querySelector('svg path'))errors.push('book');
        if(!button.contains(document.elementFromPoint(b.left+b.width/2,b.top+b.height/2)))errors.push('obscured');
        for(const el of controls)if(el.scrollWidth>el.clientWidth+1)errors.push([el.id,el.clientWidth,el.scrollWidth]);
        return errors;
      });
      if(findings.length)issues.push([topic,width,findings]);
    }
  }
  const sizes=[320,360,390,420,421,490,540,541,600,601,730,731,750,768,800,851,900,901,1120,1121,1440];
  await open('/?site=meadow');
  await check('home','meadow',sizes);
  await open('/?site=meadow#data');
  await check('reports','meadow',sizes);
  await open('/crm?site=orbit&view=register&panel=review');
  await check('triage','orbit');
  for(const [view,topic] of [['customers','crm'],['deals','crm'],['due','crm-reminders'],['quotes','quotes']]){
    await p.click('#views [data-view='+view+']');
    await check(topic,'orbit');
  }
  await open('/mail-setup?site=meadow');
  await check('mail','meadow');
  await p.click('#replace');
  await check('purpose','meadow');
  for(const [route,topic] of Object.entries({
    '/operations':'operations','/cloud-mail':'correspondence','/mail':'followups',
    '/followups':'followups','/outreach':'followups','/pipeline':'crm','/prospects':'prospects',
    '/campaigns':'campaigns','/content':'content','/seo':'reports','/gsc-alerts':'reports',
    '/assistant':'assistant','/models':'models','/storage':'storage','/backups':'backup','/guide':'guideSearch'
  })){
    const site=['/content','/models','/guide'].includes(route)?'beacon':'meadow';
    await open(route+'?site='+site+(route==='/operations'?'&view=finance':''));
    await check(topic,site);
  }
  await help.click();
  assert.equal(new URL(p.url()).hash,'#guideSearch');
  assert.deepEqual(issues,[]);
  assert.deepEqual(errors,[]);
  console.log('PASS contextual help, 19 private pages, brand and CRM tab changes, 320–1440');
};
