module.exports=async({p,open,settle,resize,png,errors,assert})=>{
 const findings=[];
 const expect=(what,actual,expected)=>{if(actual!==expected){findings.push({what,actual,expected});console.log(what,actual,'expected',expected)}};
 const match=async text=>{
   await p.fill('#tdAllSearch',text);
   return await p.locator('#tdAllLinks a:visible').first().getAttribute('href',{timeout:600}).catch(()=>'-');
 };
 const idle=()=>p.waitForLoadState('networkidle',{timeout:5500}).catch(()=>{});
 await open('/assistant?site=meadow');
 await p.click('[data-mode=draft]');await p.fill('#prompt','saved draft');
 await p.click('[data-mode=translate]');await p.fill('#prompt','example text');await p.click('#clear');
 await p.click('[data-mode=draft]');
 expect('clear in translate must preserve draft',await p.inputValue('#prompt'),'saved draft');
 await p.click('#clear');
 expect('assistant settings brand',await p.getAttribute('#models','href'),'/models?site=meadow');
 await open('/guide?site=meadow#assistant');
 expect('guide brand',await p.getAttribute('main a[href^="/assistant"]','href'),'/assistant?site=meadow');
 await open('/seo?site=meadow&tool=ga4');await idle();
 await p.selectOption('#tdScope','orbit');await p.waitForURL('**/seo?site=orbit*');await idle();
 expect('SEO tool retained',new URL(p.url()).searchParams.get('tool'),'ga4');
 await open('/?site=meadow');await idle();
 await p.selectOption('#tdScope','');await settle();
 expect('overview site preserved',await p.getAttribute('#tdLinks [data-td="搜索表现"]','href'),'/');
 await p.selectOption('#tdScope','meadow');await settle();
 for (const [w,h] of [[1440,900],[390,844],[320,568],[740,360]]){
   await resize(w,h);
   await p.click('#tdAllOpen');
   for (const [term,dest] of [['PI','/crm?site=meadow&view=quotes'],['导出报价','/crm?site=meadow&view=quotes'],['PDF','/crm?site=meadow&view=quotes'],['邮箱设置','/mail-setup?site=meadow'],['报价管理','/crm?site=meadow&view=quotes'],['AI','/assistant?site=meadow'],['客户与询盘','/crm?site=meadow&view=deals'],['供应商','/crm?site=meadow&view=quotes&tool=suppliers'],['跟进日程','/crm?site=meadow&view=due'],['导入开发名单','/prospects?site=meadow#import']])expect(w+' '+term,await match(term),dest);
   await p.fill('#tdAllSearch','');expect('restore',await p.locator('#tdAllLinks a:visible').count(),48);
   expect('Bing settings',await match('Bing'),'/gsc-alerts?site=meadow&engine=bing#bingSetup');
   await match('报价');await png('results'+w);await p.keyboard.press('Escape');await settle();
   expect(w+' escape',await p.locator('#tdAll').isVisible(),false);if(await p.locator('#tdAll').isVisible())await p.keyboard.press('Escape');
   await p.click('#tdAllOpen');await p.selectOption('#tdAllSite','beacon');await p.fill('#tdAllSearch','PI');
   expect(w+' no quote for Solo',await p.locator('#tdAllLinks a:visible').count(),0);
   await p.fill('#tdAllSearch','');await p.keyboard.press('Escape');
 }
 await p.keyboard.press('Control+k');await match('报价');await p.keyboard.press('Enter');await idle();
 expect('enter opens quote list',new URL(p.url()).searchParams.get('tool'),null);
 expect('correct brand',new URL(p.url()).searchParams.get('site'),'meadow');
 console.log('findings',findings.length);assert.equal(findings.length,0);assert.deepEqual(errors,[])
}
