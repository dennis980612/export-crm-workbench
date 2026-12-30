'use strict';
module.exports=async({p,open,resize,assert,settle,mf,errors})=>{
 const day='2026-12-29T10:00:00Z',site='orbit',long='long-'.repeat(26)+'M12',plain='a'.repeat(155),uri='https://orbit.example.invalid/engineering/'+plain+'/',word='M12连接器'+plain;
 const today='2026-12-29',m='JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC'.split(' ').map(x=>'2026 '+x+' 123456789').join(' · ');
 const seo={
     queries:[['搜索词','点击','曝光','点击率','平均位置'],[word,1206412,36782000,'3.28%',18.56]],
     pages:[['热门页','点击','曝光','点击率','平均位置'],[uri,1206412,36782000,'3.28%',18.56]],
     metrics:[['关键词','月均搜索量','广告竞争','竞争指数','历史月度搜索量'],[word,154500,'MEDIUM',72,m]],
     ideas:[['关键词','月均搜索量','竞争度','竞争指数','最近十二个月搜索量'],[word,154500,'MEDIUM',72,m]],
     speed:[['指标','实验室测量值'],['Largest Contentful Paint','2.4 s']],
     ga4:[['流量渠道','会话数','互动会话','浏览量','关键事件'],[plain,243189,35678,14958120,787]],
     serp:[['位置','标题','域名','网址'],[1,word,'sample.invalid',uri]]
 };
 const reports={},status={};
 for(const [tool,[columns,row]] of Object.entries(seo)){reports[tool]={site,tool,columns,title:word,rows:[row],created:today,note:plain};status[tool]={ready:true,last_success:day};}
 const db=await mf.getD1Database('DB');
 await db.prepare('UPDATE desk_daily SET impressions=1589654,clicks=17824 WHERE site=?').bind(site).run();
 await p.route('**/api/seo?*',r=>r.fulfill({json:{reports,status}}));
 const product={id:'p',site,kind:'product',title:word,path:'/products/'+long,state:'published',source:'desk',revision:1,updated:day,description:word,image:''};
 const article={...product,id:'a',kind:'article',path:'/articles/'+plain};
 await p.route('**/api/content?*',r=>r.fulfill({json:{site,items:[product,article],origin:'https://orbit.example.invalid',prefixes:{article:'/articles/',product:'/products/'}}}));
 await p.route('**/api/site-sync*',r=>{
  const kind=new URL(r.request().url()).searchParams.get('kind')||'article';
  const summary={site,kind,pending:125,blocked:473,missing:255,failed:10,finished:day};
  return r.fulfill({json:{site,kind,summary,sites:[summary,{...summary,kind:'product'}],items:[{status:'new',title:word,path:'/articles/'+plain},{status:'blocked',title:word,path:'/articles/'+long}]}});
 });
 await p.route('**/api/gsc-alerts?*',r=>r.fulfill({json:{site,mode:'cloud',settings:{},updated:day,windows:{'7':{start:today,end:today,priorStart:today,priorEnd:today,events:[{kind:'drop',dimension:'page',key:uri,before:{clicks:10000,impressions:3200,position:8.9},after:{clicks:500,impressions:1204,position:15.78},reasons:[plain]}]}}}}));
 const widths=[1440,1121,768,390,320],bad=[];
 async function probe(context){
   for(const w of widths){
     await resize(w,w>=1100?900:770);
     const issue=await p.evaluate(()=>{
       const problems=[];
       const root=document.querySelector('dialog[open]')||document.querySelector('main');
       if(!root)return ['missing'];
       const r=n=>n.getBoundingClientRect();
       if(document.documentElement.scrollWidth>innerWidth+1)problems.push('body overflow '+document.documentElement.scrollWidth);
       if(root.scrollWidth>root.clientWidth+1)problems.push('root overflow '+root.scrollWidth+'/'+root.clientWidth);
       const report=document.querySelector('#results,#manager #table')?.parentElement;
       if(report&&report.scrollWidth>report.clientWidth+1)problems.push('report scroll '+report.scrollWidth+'/'+report.clientWidth);
       for(const el of root.querySelectorAll('td,th,button,a,label,small,span,strong,b,section,h1,h2,.metrics>div,.volumes>div,summary,#syncList,.action,form')){
         const b=r(el);if(!b.width||!b.height)continue;
         const id=el.id||el.className||el.tagName;
         if(el.scrollWidth>el.clientWidth+2&&el.clientWidth>0)problems.push('wide '+id+': '+el.scrollWidth+'/'+el.clientWidth);
         if(el.matches('button,td,th,summary,.metrics>div,.volumes>div')){
           const walker=document.createTreeWalker(el,NodeFilter.SHOW_TEXT);
           while(walker.nextNode()){
             if(!walker.currentNode.textContent.trim())continue;
             const range=new Range();range.selectNodeContents(walker.currentNode);
             if([...range.getClientRects()].some(a=>a.width>2&&a.height>2&&(a.right>b.right+1||a.left<b.left-1||a.bottom>b.bottom+4||a.top<b.top-4)))problems.push('outside '+id+' '+walker.currentNode.textContent.slice(0,10));
           }
         }
       }
       return [...new Set(problems)].slice(0,8);
     });
     if(issue.length)bad.push([context,w,issue]);
   }
 }
 await open('/');await probe('home');await p.click('#newTask');await probe('task');await p.keyboard.press('Escape');
 await open('/#data');await probe('report');
 await open('/gsc-alerts?site='+site);await p.click('#settingsToggle');await probe('alert');
 await open('/seo?site='+site+'&tool=queries');
 for(const n of Object.keys(seo)){
   await p.click('#tools button[data-tool="'+n+'"]');await p.waitForSelector('#results td');await p.locator('#results').scrollIntoViewIfNeeded();await probe(n);
 }
 await open('/content?site=orbit&kind=article');
 await probe('library');await p.click('#syncOpen');await p.waitForSelector('#syncList .source-row');await probe('sync');await resize(620,320);await settle();await p.locator('#syncList button').first().click({trial:true});await p.keyboard.press('Escape');await p.click('#new');await probe('article');
 await open('/content?site=orbit&kind=product');await probe('products');await p.click('#new');await probe('editor');
 assert.deepEqual(bad,[]);assert.deepEqual(errors,[]);console.log('PASS 320–1440 dashboard, task dialog, daily report, GSC alerts, 7 SEO tools and reports, article/product lists, editing and sync');
}
