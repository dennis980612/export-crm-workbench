(()=>{
  'use strict';
  function start(){
    const app=document.getElementById('app');
    const business=app?.querySelector('#business'),select=app?.querySelector('#panelSite');
    if(!business||!select||document.getElementById('gscHome'))return;
    const names={orbit:window.tdBrands?.orbit?.name||'Orbit',meadow:window.tdBrands?.meadow?.name||'Meadow',beacon:window.tdBrands?.beacon?.name||'Beacon'};
    const node=(tag,text,cls='')=>{
      const el=document.createElement(tag);
      el.className=cls;el.textContent=text;return el;
    };
    const panel=node('section',''),title=node('h2','SEO 预警'),list=node('div','');
    panel.id='gscHome';panel.hidden=true;
    title.id='gscHomeTitle';panel.setAttribute('aria-labelledby',title.id);
    panel.append(title,list);business.before(panel);
    let requested=false;
    function show(){
      if(location.hash==='#data'){panel.hidden=true;return;}
      if(!requested){load();return;}
      for(const row of list.children){
        row.hidden=!!(select.value&&row.dataset.site&&row.dataset.site!==select.value);
      }
      panel.hidden=!list.querySelector(':scope > :not([hidden])');
    }
    function summary({site,updated,issue,counts},engine){
      const row=node('article','','gsc-home-site');row.dataset.site=site;row.dataset.engine=engine;
      row.append(node('strong',names[site]),node('span',engine,'engine-name'));
      const periods=node('div','','gsc-periods');
      for(const days of ['7','28']){
        const current=counts?.[days];
        const count=k=>Number.isSafeInteger(current?.[k])&&current[k]>0?current[k]:0;
        const risks=count('drop')+count('rank')+count('zero'),rise=count('rise');
        if(!risks&&!rise&&!(issue&&days==='7'))continue;
        const link=node('a',days+' 天');
        link.dataset.days=days;link.href='/gsc-alerts?site='+site+'&days='+days+(engine==='Bing'?'&engine=bing':'');
        if(risks)link.append(node('span','风险 '+risks,'gsc-risk'));
        if(rise)link.append(node('span','机会 '+rise,'gsc-rise'));
        if(!risks&&!rise)link.append(node('span','查看异常'));
        link.setAttribute('aria-label',names[site]+' · '+engine+' · '+link.textContent+'，查看预警');
        link.append(node('span','→','gsc-arrow'));
        periods.append(link);
      }
      if(!periods.childElementCount)return;
      if(updated&&Number.isFinite(Date.parse(updated))){
        const time=node('time','更新于 '+new Date(updated).toLocaleString('zh-CN',{
          month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false
        }));
        time.dateTime=updated;row.append(time);
      }
      if(issue)row.append(node('span','同步异常 · '+issue,'gsc-issue'));
      row.append(periods);list.append(row);
    }
    function display(data,engine){
      if(data?.error||!Array.isArray(data?.sites))throw Error();
      for(const row of list.querySelectorAll('[data-engine="'+engine+'"]'))row.remove();
      for(const site of Object.keys(names)){
        const entry=data.sites.find(s=>s?.site===site);
        if(entry)summary(entry,engine);
      }
      show();
    }
    async function loadEngine(engine,force=false){
      try{
        if(engine==='Bing'){
          if(window.tdBingHome)display(await window.tdBingHome(force),engine);
        }else{
          const res=await fetch('/api/gsc-alerts/home',{cache:'no-store',redirect:'error'});
          if(!res.ok)throw Error();
          display(await res.json(),engine);
        }
      }catch{
        const error=node('div','暂时无法读取 '+engine+' 预警，请检查登录状态后重试。','gsc-home-error');
        error.dataset.engine=engine;error.setAttribute('role','status');
        const retry=node('button','重新读取');retry.type='button';
        retry.onclick=()=>{error.remove();loadEngine(engine,true);};
        error.append(retry);list.append(error);show();
      }
    }
    function load(){
      requested=true;
      loadEngine('Google');loadEngine('Bing');
    }
    window.addEventListener('bing-home',e=>{if(Array.isArray(e.detail?.sites))display(e.detail,'Bing');});
    select.addEventListener('change',show);
    window.addEventListener('panel-site',show);
    window.addEventListener('hashchange',show);
    show();
  }
  if(document.readyState!=='complete')document.addEventListener('DOMContentLoaded',start,{once:true});
  else start();
})();
