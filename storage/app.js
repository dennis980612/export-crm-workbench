'use strict';
const $=id=>document.getElementById(id);
const sites={orbit:window.tdBrands?.orbit?.name||'Orbit',meadow:window.tdBrands?.meadow?.name||'Meadow',beacon:window.tdBrands?.beacon?.name||'Beacon'};
const site=new URLSearchParams(location.search).get('site')??'orbit';
const names={DB:'工作台',MAIL_DB:'云端邮箱',CMS:'网站内容',CRM:'客户与询盘'};
const pageSize=50;
let files=[],visible=[],page=0,busy=false;
const date=new Intl.DateTimeFormat('zh-CN',{timeZone:'Asia/Shanghai',year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
const local=value=>date.format(new Date(value));
function el(tag,text){
  const node=document.createElement(tag);
  if(text!=null)node.textContent=text;
  return node;
}
function size(n){
  const i=n>=1e9?3:n>=1e6?2:n>=1000?1:0;
  return +(n/1000**i).toFixed(2)+' '+['B','KB','MB','GB'][i];
}
function notice(text,error=false){
  $('notice').textContent=text;
  $('notice').hidden=!text;
  $('notice').classList.toggle('error',error);
}
function meter(id,label,bytes,limit){
  const percentage=100*bytes/limit,row=el('div'),bar=el('progress');
  row.className='row used';
  row.append(el('strong',size(bytes)),' / '+size(limit),el('span',+(percentage.toFixed(2))+'%'));
  bar.max=limit;bar.value=bytes;
  bar.setAttribute('aria-label',label+'用量');
  $(id).classList.toggle('warn',percentage>=70);
  $(id).replaceChildren(row,bar);
}
function render(data){
  if(data.site!==site||!Array.isArray(data.files))throw Error('未能核对附件归属，请刷新。');
  const {bytes,limit,other,dbs,brands}=data;
  meter('bucket','文件存储',bytes,limit);
  $('other').textContent=size(other);
  $('fileBytes').textContent=size(bytes-other);
  const account=Number.isFinite(data.estimate)&&data.estimate>=bytes;
  const usage=account?data.estimate:bytes,used=usage/limit,warnings=[];
  const room=Math.max(0,Math.ceil(.95*limit-usage)-1);
  $('spaceScope').textContent=account?
    '上方为私有桶。加上其他存储桶近 24 小时的峰值及元数据，账号估计共用 '+size(usage)+'。统计可能延迟，按月计量。':
    '仅统计 工作台私有桶，暂不含其他存储桶。免费额度全账号共享，按月计量。';
  $('room').textContent='距 95% 保护线约 '+size(room)+'。按每张 500 KB 估算，还能存约 '+Math.floor(room/500000).toLocaleString('zh-CN')+' 张。';
  if(used>=.7)warnings.push(used>=.95?'R2 达 95%，已暂停新增附件。请下载并清理不需要的副本。':
    used>=.85?'R2 达 85%，已暂停临时保存。请检查大文件。':'R2 达 70%，请留意附件及备份用量。');
  $('temp').disabled=used>=.85;
  $('upload').disabled=used>=.95;
  const total=dbs.reduce((n,d)=>n+d.bytes,0);
  meter('dbTotal','数据库',total,5e9);
  $('dbs').replaceChildren(...dbs.map(d=>{
    const name=names[d.name]||d.name,box=el('div',name),percent=100*d.bytes/d.limit;
    box.className=percent>=70?'row warn':'row';
    if(percent>=70)warnings.push(name+'数据库已用 '+Math.floor(percent)+'%，请检查单库容量。');
    box.append(el('b',size(d.bytes)));
    return box;
  }));
  $('warning').textContent=warnings.join('\n');
  $('warning').hidden=!warnings.length;
  $('brands').replaceChildren(...brands.map(b=>{
    const link=el('a',sites[b.site]);
    link.href='/storage?site='+encodeURIComponent(b.site);
    if(b.site===site)link.setAttribute('aria-current','page');
    link.append(el('small',b.count+' 份 · '+size(b.bytes)));
    return link;
  }));
  files=data.files;
  draw();
  $('content').hidden=false;
}
function selected(){
  return Array.from($('rows').querySelectorAll('input:checked'),box=>visible[box.value]);
}
const totalSize=items=>size(items.reduce((n,f)=>n+f.size,0));
const recordName=({kind,id})=>(kind==='quote'?'报价版本':'询盘')+' #'+id;
function selection(){
  const list=selected();
  $('selected').textContent='已选 '+list.length+' 份 · '+totalSize(list);
  const available=visible.length;
  $('selectAll').checked=list.length>0&&list.length===available;
  $('selectAll').indeterminate=list.length>0&&list.length<available;
  $('selectAll').disabled=!available;
  $('keep').disabled=!list.some(f=>f.expires);
  $('remove').disabled=!list.length;
}
function draw(){
  const text=$('search').value.trim().toLowerCase(),filter=$('filter').value;
  const sort=$('sort').value;
  const result=files.filter(f=>(!filter||filter===(f.expires?'temp':'keep')||
    filter==='linked'&&f.links?.length||filter==='detached'&&!f.links?.length&&['报价原图','询盘原图'].includes(f.source))&&
    (!text||(f.name+' '+f.source).toLowerCase().includes(text)));
  result.sort((a,b)=>{
    if(sort==='size')return b.size-a.size;
    if(sort==='expiry')return (a.expires||'z').localeCompare(b.expires||'z');
    return b.created.localeCompare(a.created);
  });
  page=Math.max(0,Math.min(page,Math.ceil(result.length/pageSize)-1));
  const start=page*pageSize;
  visible=result.slice(start,start+pageSize);
  $('rows').replaceChildren(...visible.map((f,index)=>{
    const row=el('tr'),first=el('td'),box=el('input'),name=el('td',f.name),action=el('td'),link=el('a','下载');
    box.type='checkbox';box.value=index;
    box.setAttribute('aria-label','选择 '+f.name);
    first.append(box);
    name.append(el('small',f.source));
    if(f.links?.length){
      const group=el('div');group.className='related-files';
      for(const {kind,id} of f.links){
        const a=el('a',recordName({kind,id})+' ↗');
        a.href='/crm?'+new URLSearchParams({site,view:kind==='quote'?'quotes':'deals',[kind]:id,panel:'images'});
        group.append(a);
      }
      name.append(group);
    }
    link.href='/api/storage/file?'+new URLSearchParams({site,id:f.id});
    link.download=f.name;
    link.setAttribute('aria-label','下载 '+f.name);
    const remove=el('button','删除');
    remove.className='danger';
    remove.setAttribute('aria-label','删除 '+f.name);
    remove.onclick=()=>reviewRemoval([f]);
    action.append(link,remove);
    const retention=el('td',f.expires?'临时保存':'长期保留');
    if(f.expires)retention.append(el('small',local(f.expires)+' 到期'));
    row.append(first,name,el('td',size(f.size)),el('td',local(f.created)),retention,action);
    return row;
  }));
  selection();
  $('files').hidden=!visible.length;
  $('empty').hidden=!!visible.length;
  $('emptyTitle').textContent=files.length?'没有匹配的附件':sites[site]+' 暂无已保存附件';
  $('emptyHint').textContent=files.length?'可调整搜索词或保留方式。':site==='beacon'?'点击「上传附件」保存本站文件。':
    '在云端邮箱打开邮件并保存附件，或点击「上传附件」。邮箱同步不会自动保存原件。';
  $('reset').hidden=!files.length;
  $('pager').hidden=result.length<=pageSize;
  $('range').textContent=(start+1)+'–'+(start+visible.length)+' / '+result.length;
  $('prev').disabled=page===0;
  $('next').disabled=start+pageSize>=result.length;
}
function reset(){
  page=0;
  $('search').value=$('filter').value='';
  $('sort').value='new';
}
async function api(body){
  const options={cache:'no-store',redirect:'manual'};
  let path='/api/storage';
  if(!body)path+='?site='+site;
  else{
    options.method='POST';
    options.headers={'X-ExportCRM':'1'};
    if(body instanceof FormData){path+='/upload';options.body=body;}
    else{options.headers['Content-Type']='application/json';options.body=JSON.stringify(body);}
  }
  const response=await fetch(path,options);
  if(response.type==='opaqueredirect'||[401,403].includes(response.status))throw Error('请重新登录工作台。');
  const data=await response.json();
  if(!response.ok)throw Error(data.error||'操作未完成，请刷新后核对。');
  return data;
}
async function update(body){
  if(busy)return;
  busy=$('refresh').disabled=$('content').inert=$('upload').disabled=true;
  let message='';
  try{
    if(body){
      message=(await api(body)).message||'操作完成。';
      if(body instanceof FormData||body.op==='keep')reset();
    }
    render(await api());
    notice(message);
  }catch(e){
    $('content').hidden=true;
    notice((message?message+' ':'')+(e.constructor===Error?e.message:'无法核对云端结果，请刷新列表后再操作。'),true);
  }finally{
    busy=$('refresh').disabled=$('content').inert=false;
  }
}
$('refresh').onclick=()=>update();
$('search').oninput=$('filter').onchange=$('sort').onchange=()=>{page=0;draw();};
$('prev').onclick=()=>{page--;draw();};
$('next').onclick=()=>{page++;draw();};
$('reset').onclick=()=>{reset();draw();};
$('rows').onchange=selection;
$('selectAll').onchange=()=>{
  for(const box of $('rows').querySelectorAll('input:not(:disabled)'))box.checked=$('selectAll').checked;
  selection();
};
$('keep').onclick=()=>update({site,op:'keep',ids:selected().filter(f=>f.expires).map(f=>f.id)});
function reviewRemoval(list){
  const linked=list.filter(f=>f.links?.length);
  $('removeTitle').textContent='永久删除 '+sites[site]+' 的 '+list.length+' 份附件？';
  $('releaseSize').textContent='预计释放 '+totalSize(list);
  $('deleteList').replaceChildren(...list.map(f=>{
    const li=el('li',f.name);
    li.append(el('small',f.source+' · '+size(f.size)+' · '+local(f.created)));
    if(f.links?.length){
      const prefix=f.links.length>1?f.links.length+' 处共用 · ':'关联';
      li.append(el('strong',prefix+f.links.map(recordName).join('、')));
    }
    return li;
  }));
  $('linkWarning').hidden=!linked.length;
  $('ackLinks').checked=false;
  $('confirmRemove').disabled=!!linked.length;
  $('confirmRemove').onclick=()=>{
    if(linked.length&&!$('ackLinks').checked)return;
    $('deleteDialog').close();
    const links=Object.fromEntries(linked.map(f=>[f.id,f.links]));
    update({site,op:'remove',ids:list.map(f=>f.id),links});
  };
  $('deleteDialog').showModal();
  $('deleteDialog').scrollTop=$('deleteList').scrollTop=0;
}
$('remove').onclick=()=>reviewRemoval(selected());
$('ackLinks').onchange=()=>$('confirmRemove').disabled=!$('ackLinks').checked;
$('cancelRemove').onclick=()=>$('deleteDialog').close();
$('upload').onclick=()=>{
  $('uploadTitle').textContent='上传附件至 '+sites[site];
  $('uploadForm').reset();
  $('uploadError').hidden=true;
  $('uploadDialog').showModal();
};
$('cancelUpload').onclick=()=>$('uploadDialog').close();
$('uploadForm').onsubmit=e=>{
  e.preventDefault();
  const file=$('file').files[0];
  if(!file?.size||file.size>10*1024*1024){
    $('uploadError').textContent='请选择非空且不超过 10 MiB 的文件。';
    $('uploadError').hidden=false;
    return;
  }
  const data=new FormData();
  data.set('site',site);data.set('file',file);data.set('retention',$('retention').value);
  $('uploadDialog').close();
  notice('正在上传附件…');
  update(data);
};
if(Object.hasOwn(sites,site)){
  $('site').value=site;
  $('backups').href='/backups?site='+site;
  $('mail').hidden=site==='beacon';
  $('mail').href='/cloud-mail?site='+site;
  update();
}else notice('无法识别站点，请在导航中重新选择。',true);
