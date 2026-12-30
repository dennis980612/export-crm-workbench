'use strict';
const fs=require('node:fs'),path=require('node:path');
module.exports=async({p,open,origin,errors,mf,assert,png})=>{
  const widths=[1920,1440,1121,1024,768,390,320];
  const results=[],issues=[],warn=[],seen=new Set();
  await p.emulateMedia({reducedMotion:'reduce'});
  p.setDefaultTimeout(10000);
  await open('/?site=orbit');
  await p.click('#tdAllOpen');await p.selectOption('#tdAllSite','orbit');
  const links=await p.locator('#tdAllLinks a').evaluateAll(nodes=>nodes.map(a=>[a.innerText,a.getAttribute('href')]));
  assert.ok(links.length>=46);
  const inspect=async(label,w)=>{
    const record=await p.evaluate(()=>{
      const bad=[],suspicious=[];
      const roots=[document];
      for(const root of roots)for(const n of root.querySelectorAll('*'))if(n.shadowRoot)roots.push(n.shadowRoot);
      const rect=n=>n.getBoundingClientRect();
      const visible=n=>n.getClientRects().length&&getComputedStyle(n).visibility==='visible'&&rect(n).width>0&&rect(n).height>0;
      const mark=n=>n.tagName.toLowerCase()+(n.id?'#'+n.id:'')+(n.className&&typeof n.className==='string'?'.'+n.className.trim().replace(/\s+/g,'.'):'');
      const summary=n=>[mark(n),mark(n.parentElement||n),n.innerText?.trim().slice(0,26),n.clientWidth,n.scrollWidth];
      const width=document.documentElement.scrollWidth-innerWidth;
      if(width>1)bad.push(['page',width]);
      const context=document.createElement('canvas').getContext('2d');
      let count=0;
      for(const root of roots){
        const nodes=root.querySelectorAll('dialog[open],button,a,select,summary,h1,h2,h3,h4,label,th,td,small,strong,span,p,dd,dt,[role=tab]');
        for(const el of nodes){
          if(!visible(el)||el.classList.contains('sr-only')||el.closest('svg'))continue;
          const cs=getComputedStyle(el),b=rect(el);
          if(el.matches('button,summary,select,a'))count++;
          if(el.matches('select')){
            const label=el.selectedOptions[0]?.textContent||'';context.font=cs.font;
            const spare=el.clientWidth-parseFloat(cs.paddingLeft)-parseFloat(cs.paddingRight)-(cs.appearance==='none'?0:18)-context.measureText(label).width;
            if(spare< -3)suspicious.push(['select',mark(el),label,Math.round(spare)]);
          }
          if(el.clientWidth&&el.scrollWidth>el.clientWidth+2&&cs.display!=='inline'){
            const data=['overflow',...summary(el)];
            if(el.matches('dialog,button,a,summary,[role=tab]')&&cs.textOverflow!=='ellipsis')bad.push(data);
            else suspicious.push(data);
          }
          if(el.matches('button,a,summary,td,th,h1,h2,h3,dt,dd,[role=tab]')&&cs.display!=='inline'&&cs.textOverflow!=='ellipsis'){
            const r=new Range();
            for(const t of el.childNodes)if(t.nodeType===3&&t.data.trim()){
              r.selectNodeContents(t);
              if([...r.getClientRects()].some(x=>x.width>6&&(x.left<b.left-2||x.right>b.right+2||x.top<b.top-4||x.bottom>b.bottom+4)))
                bad.push(['text outside',...summary(el)]);
            }
          }
          if(!el.matches('button,a,summary,select,input')||el.closest('#tdRail'))continue;
          for(let next=el.nextElementSibling;next;next=next.nextElementSibling){
            if(!next.matches('button,a,summary,select,input')||!visible(next))continue;
            const x=rect(next);
            if(Math.min(x.right,b.right)-Math.max(x.left,b.left)>3&&Math.min(x.bottom,b.bottom)-Math.max(x.top,b.top)>3)
              bad.push(['overlap',mark(el),mark(next)]);
          }
        }
      }
      return {bad,suspicious,count};
    });
    for(const [which,dest] of [[record.bad,issues],[record.suspicious,warn]])for(const row of which){
      const key=[label,w,...row].join('|');if(!seen.has(key)){seen.add(key);dest.push([label,w,...row]);}
    }
    results.push([label,w,record.count]);
  };
  async function audit(label){
    for(const w of widths){
      await p.setViewportSize({width:w,height:w===320?568:w<500?844:950});
      await p.evaluate(()=>new Promise(ok=>requestAnimationFrame(()=>requestAnimationFrame(ok))));
      await inspect(label,w);
      if([320,1121].includes(w)&&/^(全局搜索|存储管理|云端备份|操作手册|模型管理|AI 助手)$/.test(label))await png('audit-'+label+'-'+w);
    }
  }
  await audit('全局搜索');
  await p.keyboard.press('Escape');
  for(const [name,url] of links){
    await p.setViewportSize({width:1440,height:950});
    const r=await p.goto(origin+url,{waitUntil:'load'});assert.ok(r?r.ok():new URL(url,origin).hash,url);
    await p.waitForSelector('#tdShell',{state:'attached'});await p.waitForTimeout(145);
    await audit(name);
    if(results.length%70===0)console.log('views',results.length,issues.length);
  }
  fs.writeFileSync(path.join(__dirname,'ui-audit.json'),JSON.stringify({issues,warn,results,errors}));
  console.log('checks',results.length,'controls',results.reduce((n,r)=>n+r[2],0),'issues',issues.length,'review',warn.length,JSON.stringify(issues.slice(0,5)));
  assert.deepEqual(errors,[]);
  assert.equal(issues.length,0);
};
