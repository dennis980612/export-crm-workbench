(()=>{
  'use strict';
  const $=id=>document.getElementById(id);
  const names={orbit:window.tdBrands?.orbit?.name||'Orbit',meadow:window.tdBrands?.meadow?.name||'Meadow',beacon:window.tdBrands?.beacon?.name||'Beacon'};
  const types={article:'文章',product:'产品'};
  const labels={new:'新增',changed:'变更',blocked:'受保护',failed:'检查失败',missing:'疑似移除'};
  function el(tag,text,cls=''){
    const e=document.createElement(tag);
    e.textContent=text||'';e.className=cls;
    return e;
  }
  function verify(ok){
    if(!ok)throw Error('站点或检查结果发生变化，请刷新后重新核对。');
  }
  async function request(query,body){
    const options={cache:'no-store',redirect:'error'};
    if(body)Object.assign(options,{method:'POST',headers:{'Content-Type':'application/json','X-ExportCRM':'1'},body:JSON.stringify(body)});
    let response,data;
    try{
      response=await fetch('/api/site-sync'+(query?'?'+new URLSearchParams(query):''),options);
      data=await response.json();
    }catch{throw Error('未能确认结果，请刷新核对或重新登录。');}
    if(!response.ok||data.error)throw Error(data.error||'操作未完成，请刷新核对。');
    return data;
  }
  function counts(row){
    const parts=[];
    for(const [key,text] of [['pending','待同步'],['blocked','受保护'],['missing','疑似移除'],['failed','失败']]){
      if(row[key]>0)parts.push(text+' '+row[key]);
    }
    if(row.issue&&!row.failed)parts.push('检查异常');
    return parts.join(' · ');
  }
  function stamp(row){
    if(row.running)return row.total?'正在检查 '+row.done+' / '+row.total:'正在读取站点地图';
    if(!row.finished)return row.issue?'检查异常':'等待首次检查';
    const date=new Date(row.finished);
    return '上次检查 '+date.toLocaleString('zh-CN',{month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hour12:false,timeZone:'Asia/Shanghai'})+' 北京时间';
  }
  function home(){
    const business=$('business'),site=$('panelSite');
    if(!business||!site||$('syncHome'))return;
    const panel=el('section'),items=el('div');
    panel.id='syncHome';panel.hidden=true;
    panel.append(el('h2','官网更新'),items);
    business.before(panel);
    function show(){
      for(const row of items.children)row.hidden=!!(site.value&&row.dataset.site&&site.value!==row.dataset.site);
      panel.hidden=location.hash==='#data'||!items.querySelector(':scope > :not([hidden])');
    }
    let timer,loading=false;
    async function load(){
      clearTimeout(timer);
      if(loading||document.hidden||location.hash==='#data')return;
      loading=true;
      let running=false;
      try{
        const data=await request();
        verify(Array.isArray(data.sites));
        const fragment=document.createDocumentFragment();
        for(const id of Object.keys(names)){
          const row=el('div');row.dataset.site=id;
          row.append(el('strong',names[id]));
          for(const type of Object.keys(types)){
            if(type==='product'&&id==='beacon')continue;
            const entry=data.sites.find(s=>s.site===id&&s.kind===type);
            if(!entry)continue;
            if(entry.running)running=true;
            const status=counts(entry);
            if(!status)continue;
            const a=el('a',types[type]+' · '+status+'  →');
            a.title=stamp(entry);
            a.setAttribute('aria-label',names[id]+' · '+types[type]+' · '+status+'，核对官网更新');
            a.href='/content?'+new URLSearchParams({site:id,kind:type})+'#updates';
            if(entry.failed||entry.issue||entry.missing)a.className='sync-warning';
            row.append(a);
          }
          if(row.childElementCount>1)fragment.append(row);
        }
        items.replaceChildren(fragment);
      }catch{
        const row=el('div','暂时无法读取官网更新。','sync-warning'),retry=el('button','重试');
        retry.onclick=load;row.append(retry);items.replaceChildren(row);
      }
      loading=false;show();
      if(!document.hidden&&location.hash!=='#data')timer=setTimeout(load,running?60000:600000);
    }
    site.addEventListener('change',show);
    window.addEventListener('panel-site',show);
    window.addEventListener('hashchange',()=>{show();load();});
    document.addEventListener('visibilitychange',load);
    load();
  }
  if(location.pathname==='/'){
    document.addEventListener('DOMContentLoaded',home,{once:true});
    return;
  }
  const modal=$('syncDialog');
  if(!modal)return;
  let current,summaryRequest,deepLink=location.hash==='#updates';
  function valid(s){
    return s===current&&s.site===$('site').value&&modal.open&&s.kind===document.querySelector('#tabs [aria-pressed=true]')?.dataset.kind;
  }
  function checkScope(s,row){
    verify(row&&row.site===s.site&&row.kind===s.kind);
  }
  function tip(text='',bad=false){
    $('syncMessage').textContent=text;
    $('syncMessage').classList.toggle('sync-warning',bad);
  }
  function board(s,row){
    const info=counts(row);
    $('syncState').textContent='每日检查 · '+stamp(row);
    $('syncOpen').textContent=info?info+'  →':'查看检查结果';
    $('syncOpen').classList.toggle('sync-alert',!!info);
  }
  function busy(s,value){
    s.busy=value;
    $('syncList').inert=$('syncRefresh').disabled=$('syncBack').disabled=$('syncClose').disabled=value;
    $('syncScan').disabled=value||s.running;
    $('syncImport').disabled=value||!s.selected.size;
  }
  function count(s){
    const size=s.selected.size;
    $('syncCount').textContent=size?'已核对并勾选 '+size+' 项':'先核对差异，再勾选要同步的内容';
    $('syncImport').disabled=s.busy||!size;
    $('syncImport').textContent=s.confirming?'确认同步 '+size+' 项':'同步所选';
  }
  function confirmStep(s,on){
    s.confirming=on;
    $('syncConfirmList').hidden=$('syncBack').hidden=!on;
    $('syncList').hidden=$('syncInfo').hidden=on;
    $('syncConfirmList').replaceChildren();
    if(on){
      for(const {path,title} of s.selected.values()){
        const li=el('li',title);li.append(el('small',path));$('syncConfirmList').append(li);
      }
      tip('将同步到 '+names[s.site]+' 的'+types[s.kind]+'库。只更新工作台，不会发布、下架或替换草稿。');
    }else tip(s.tip,s.issue);
    count(s);
  }
  function addRow(s,item){
    const {status,path}=item;
    const row=el('div','','source-row'),head=el('div','','between');
    const tag=el('span',labels[status],'source-tag'),info=el('div','','source-info');
    const link=el('a',path+' ↗');
    link.href=s.origin+path;link.target='_blank';link.rel='noopener noreferrer';
    info.append(el('strong',item.title||path),link);head.append(tag,info);
    row.dataset.status=status;
    const note=el('p',item.reason||item.fields?.join('、')||'',status==='failed'?'source-error':'muted');
    row.append(head,note);$('syncList').append(row);
    if(!['new','changed'].includes(status))return;
    const review=el('button','核对差异'),panel=el('div'),check=el('input');
    check.type='checkbox';check.disabled=true;check.setAttribute('aria-label','选择 '+(item.title||path));
    review.setAttribute('aria-expanded','false');
    head.prepend(check);head.append(review);row.append(panel);
    let preview;
    check.onchange=()=>{
      if(check.checked&&preview)s.selected.set(path,preview);
      else s.selected.delete(path);
      count(s);
    };
    review.onclick=async()=>{
      if(s.busy||!valid(s))return;
      if(preview){
        panel.hidden=!panel.hidden;
        review.setAttribute('aria-expanded',String(!panel.hidden));
        review.textContent=panel.hidden?'查看差异':'收起';
        return;
      }
      busy(s,true);review.textContent='读取中…';
      try{
        const result=await request(null,{...s.scope,op:'review',path});
        if(!valid(s))return;
        verify(path===result.path&&result.status===status&&result.after&&
          (!result.site||result.site===s.site)&&(!result.kind||result.kind===s.kind)&&
          Number.isInteger(result.revision)&&typeof result.fingerprint==='string'&&result.fingerprint);
        panel.replaceChildren(s.diff(result,s.kind));
        const select=el('button','已核对，选择此项');
        select.onclick=()=>{check.checked=true;check.onchange();review.click();review.focus();};
        panel.append(select);
        preview={path,title:result.after.title||item.title||path,revision:result.revision,fingerprint:result.fingerprint,
          finish(ok,message){
            check.remove();review.remove();panel.replaceChildren();
            row.dataset.status=ok?'imported':'failed';
            tag.textContent=ok?'已同步':'未同步';
            note.textContent=message;note.className=ok?'muted':'source-error';
          }};
        check.disabled=false;
        review.textContent='收起';review.setAttribute('aria-expanded','true');
      }catch(e){
        if(valid(s)){review.textContent='重新核对';panel.replaceChildren(el('p',e.message,'source-error'));}
      }finally{if(valid(s))busy(s,false);}
    };
  }
  async function read(s,scan=false){
    if(!valid(s)||s.busy)return;
    if(s.selected.size&&!confirm('刷新将清除当前勾选，需要重新核对。继续吗？'))return;
    $('syncList').replaceChildren();
    s.selected.clear();count(s);busy(s,true);
    tip(scan?'正在安排检查…':'正在读取检查结果…');
    try{
      let scanError='';
      if(scan)try{await request(null,{...s.scope,op:'scan'});}
      catch(e){scanError=e.message;}
      if(!valid(s))return;
      const data=await request(s.scope);
      if(!valid(s))return;
      checkScope(s,data);checkScope(s,data.summary);
      const seen=new Set();
      verify(Array.isArray(data.items));
      for(const item of data.items){
        verify(Object.hasOwn(labels,item.status)&&typeof item.path==='string'&&/^\/(?!\/)[^\\\s?#]+$/.test(item.path)&&
          (!item.site||item.site===s.site)&&(!item.kind||item.kind===s.kind)&&!seen.has(item.path));
        seen.add(item.path);
      }
      const summary=data.summary;
      board(s,summary);s.running=summary.running;
      $('syncTime').textContent=stamp(summary);
      s.issue=!!(scanError||summary.issue);
      s.tip=scanError||summary.issue||(scan?'已安排本站检查，稍后可刷新进度。':
        data.items.length?'受保护和疑似移除的页面只供核对，不会覆盖或删除。':
          summary.running?'正在检查，可关闭窗口，任务将在云端继续。':summary.finished?'未发现待核对的变化。':'首次检查完成后，这里会列出变化。');
      tip(s.tip,s.issue);
      data.items.forEach(item=>addRow(s,item));
    }catch(e){if(valid(s))tip(e.message,true);}
    finally{if(valid(s))busy(s,false);}
  }
  async function commit(s){
    if(!valid(s)||s.busy||!s.selected.size)return;
    if(!s.confirming){confirmStep(s,true);return;}
    busy(s,true);
    let ok=0,failed=0;
    for(const item of s.selected.values()){
      if(!valid(s))return;
      const {path,revision,fingerprint}=item;
      tip('正在同步 '+(ok+failed+1)+' / '+s.selected.size+'　'+path);
      try{
        const r=await request(null,{...s.scope,op:'import',path,revision,fingerprint,confirmed:true});
        verify(r.ok===true);
        item.finish(true,'工作台资料已更新，官网未改动。');ok++;
      }catch(e){item.finish(false,e.message);failed++;}
    }
    if(!valid(s))return;
    s.imported=true;s.selected.clear();
    confirmStep(s,false);busy(s,false);
    tip('已同步 '+ok+' 项'+(failed?'，'+failed+' 项未确认，请刷新进度后重新核对。':'。官网未改动。'),!!failed);
    $('syncList').scrollTop=0;
  }
  function open(s,product){
    if(s!==current||modal.open)return;
    s.selected.clear();s.imported=false;s.running=false;
    $('syncHeading').textContent=names[s.site]+' · '+(product?'原站产品资料':types[s.kind]+'官网更新');
    $('syncList').replaceChildren();
    $('syncTime').textContent='';
    confirmStep(s,false);
    $('syncFoot').hidden=$('syncInfo').hidden=!!product;
    $('syncClose').disabled=false;
    modal.showModal();
    if(!product)return read(s);
    tip('正在读取产品资料…');
    const serial=++s.serial;
    request({...s.scope,id:product.id}).then(({item})=>{
      if(!valid(s)||serial!==s.serial)return;
      verify(item?.site===s.site&&item.path===product.path);
      tip(product.path);
      $('syncList').append(s.diff({after:item},'product'));
    }).catch(e=>{if(valid(s)&&serial===s.serial)tip(e.message,true);});
  }
  function clear(){
    current=null;
    if(modal.open)modal.close();
    $('syncBoard').hidden=true;
  }
  function show(site,kind,reload,diff,origin){
    if(current?.site===site&&current.kind===kind)return;
    clear();
    const s=current={site,kind,origin,scope:{site,kind},selected:new Map(),serial:0,reload,diff};
    $('syncBoard').hidden=false;
    $('syncOpen').classList.remove('sync-alert');
    $('syncOpen').textContent='查看检查结果';
    $('syncState').textContent='正在读取每日检查状态…';
    $('syncOpen').onclick=()=>open(s);
    $('syncScan').onclick=()=>read(s,true);
    $('syncRefresh').onclick=()=>read(s);
    $('syncImport').onclick=()=>commit(s);
    $('syncBack').onclick=()=>confirmStep(s,false);
    if(deepLink){
      deepLink=false;
      queueMicrotask(()=>open(s));
    }else (summaryRequest??=request().finally(()=>{summaryRequest=null;})).then(data=>{
      if(s!==current||s.serial||modal.open)return;
      const row=data.sites.find(r=>r.site===site&&r.kind===kind);
      verify(row);board(s,row);
    }).catch(()=>{if(s===current&&!modal.open)$('syncState').textContent='检查状态不可用，点右侧重试';});
  }
  modal.oncancel=e=>{if(current?.busy)e.preventDefault();};
  $('syncClose').onclick=()=>modal.close();
  modal.onclose=()=>{
    const s=current;
    if(!s)return;
    s.serial++;
    if(s.imported)s.reload();
  };
  window.tdContentSync={show,clear,product:item=>open(current,item)};
})();
