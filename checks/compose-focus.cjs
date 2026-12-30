'use strict';
// Check keyboard navigation with little usable height. No content is saved or sent.
module.exports=async({p,mf,open,resize,settle,png,errors,assert})=>{
  const db=await mf.getD1Database('MAIL_DB');
  const box=crypto.randomUUID();
  await db.prepare("INSERT INTO mail_accounts(id,site,account,purpose,provider,sealed,updated,last_sync,started,next_at) VALUES(?,'orbit','sales@example.invalid','customer','tencent','fixture','2026-12-30','2026-12-30',1,?)")
    .bind(box,Date.now()+3600000).run();
  const bad=[];
  for(const [route,w,h,title,body] of [['cloud-mail',390,350,'mc-subject','mc-body'],['campaigns',667,375,'subject','body']]){
    await resize(w,h);await open('/'+route+'?site=orbit');
    if(route==='cloud-mail'){await p.click('#mcWrite');await settle();}
    await p.focus(route==='campaigns'?'#account':'#'+title);
    for(let n=0;n<16&&!(await p.locator('#'+title).evaluate(el=>el===document.activeElement));n++)await p.keyboard.press('Tab');
    await p.keyboard.press('Tab');await settle();
    const ok=await p.evaluate(id=>{
      const a=document.activeElement,r=a.getBoundingClientRect();
      return a.id===id&&[r.top+6,r.top+r.height/2,r.bottom-6].every(y=>document.elementFromPoint(r.x+r.width/2,y)===a);
    },body);
    if(!ok)bad.push(route);
    await png('keyboard-'+route);
  }
  assert.deepEqual(errors,[]);assert.deepEqual(bad,[]);
  console.log('PASS compact-height compose and campaign text focus');
};
