'use strict';
const $=id=>document.getElementById(id);
const kinds={daily:'每日',monthly:'每月',manual:'手动',history:'历史 50 份'};
const dbNames={DB:'工作台',CRM:'客户',CMS:'内容',MAIL_DB:'邮箱'};
const time=new Intl.DateTimeFormat('zh-CN',{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
const local=value=>time.format(new Date(value));
let busy=false,pending=false,timer;

function bytes(n){
  const unit=n>=1e9?3:n>=1e6?2:n>=1e3?1:0;
  return +(n/1000**unit).toFixed(2)+' '+['B','KB','MB','GB'][unit];
}
function notice(text,error=false){
  $('notice').textContent=text;
  $('notice').classList.toggle('error',error);
  $('notice').hidden=!text;
}
function el(tag,text){
  const node=document.createElement(tag);
  if(text!=null)node.textContent=text;
  return node;
}
function render({items,bytes:total,pending:requested,databases=[]}){
  if(!Array.isArray(items)||!Number.isSafeInteger(total)||total<0)throw Error();
  items.sort((a,b)=>Date.parse(b.uploaded)-Date.parse(a.uploaded));
  const rows=document.createDocumentFragment();
  for(const item of items){
    if(!/^(?:(daily|monthly|manual)\/[0-9TZ.-]+\.tdb|history\/desktop-50\.zip|cloud\/(daily|monthly|manual)\/(CRM|CMS|DB|MAIL_DB)-[0-9TZ.-]+\.tdc)$/.test(item.key)||!Number.isSafeInteger(item.size)||item.size<=0)throw Error();
    const [kind,name]=item.key.split('/').slice(-2);
    const type=item.key.startsWith('cloud/')?dbNames[name.split('-')[0]]+' · '+kinds[kind]:kind==='history'?kinds[kind]:'原机 · '+kinds[kind];
    const row=el('tr'),date=el('td',local(item.uploaded)),file=el('td');
    const info=el('details');
    info.append(el('summary',name));
    if(item.sha256)info.append(el('code','SHA-256 '+item.sha256));
    date.append(info);
    const link=el('a','下载');
    link.href='/api/backups/download?key='+encodeURIComponent(item.key);
    link.download=name;
    link.setAttribute('aria-label','下载'+type+'备份 '+name);
    file.append(link);
    row.append(date,el('td',type),el('td',bytes(item.size)),file);
    rows.append(row);
  }
  $('dbStatus').replaceChildren(...databases.map(d=>{
    const box=el('div',d.name);
    box.append(el('strong',d.issue||(d.pending?'等待云端处理':d.finished?local(d.finished):'暂无备份')));
    return box;
  }));
  const status=requested?'云端正在分库备份，完成前会自动刷新。':'';
  $('rows').replaceChildren(rows);
  $('latest').textContent=items.length?local(items[0].uploaded):'暂无';
  $('count').textContent=items.length+' 份';
  $('used').textContent=bytes(total);
  $('warning').hidden=total<8e9;
  $('large').hidden=!items.some(o=>o.size>=28*1024*1024);
  $('empty').hidden=!!items.length;
  $('history').hidden=!items.length;
  pending=!!requested;
  notice(status);
}
async function api(request){
  const options={cache:'no-store',redirect:'manual'};
  if(request)Object.assign(options,{method:'POST',headers:{'X-ExportCRM':'1','Content-Type':'application/json'},body:'{}'});
  const res=await fetch(request?'/api/backups/request':'/api/backups',options);
  if(res.status===401||res.status===403||res.type==='opaqueredirect')throw Error('请重新登录工作台，再打开云端备份。');
  const data=await res.json();
  if(!res.ok||data.error||(request&&data.ok!==true))throw Error(data.error||'');
  return data;
}
async function refresh(request=false){
  if(busy||request&&pending)return;
  clearTimeout(timer);
  busy=$('refresh').disabled=$('request').disabled=true;
  let ready=false;
  try{
    if(request){
      notice('正在提交备份请求…');
      await api(true);
    }
    render(await api(false));
    ready=true;
  }catch(e){
    const fallback=request?'未能确认备份状态，请刷新记录后再操作。':'未能更新备份记录，请稍后刷新。';
    notice(e.constructor===Error&&e.message?e.message:fallback,true);
  }finally{
    busy=$('refresh').disabled=false;
    $('request').disabled=!ready||pending;
    $('request').textContent=pending?'云端处理中':'手动备份';
    if(pending&&!document.hidden)timer=setTimeout(()=>refresh(),30000);
  }
}
$('refresh').onclick=()=>refresh();
$('request').onclick=()=>refresh(true);
$('exportKey').onclick=async()=>{
  if(!confirm('确认在私人设备下载恢复密钥？请将密钥与备份分开保存，不要通过聊天或邮件分享。'))return;
  $('exportKey').disabled=true;
  try{
    const r=await fetch('/api/backups/recovery',{method:'POST',headers:{'Content-Type':'application/json','X-ExportCRM':'1','X-Offline-Export':'confirmed'},body:'{}',cache:'no-store',redirect:'error'});
    if(!r.ok||r.headers.get('Content-Type')!=='application/octet-stream')throw Error();
    const blob=await r.blob();
    if(blob.size!==40)throw Error();
    const a=el('a');a.href=URL.createObjectURL(blob);a.download='ExportCRM-recovery.tdkey';a.click();
    setTimeout(()=>URL.revokeObjectURL(a.href),3000);
    notice('密钥已请求下载。请核实保存位置并妥善保管。');
  }catch{notice('密钥未能下载，请核对登录状态。',true);}
  finally{$('exportKey').disabled=false;}
};
document.addEventListener('visibilitychange',()=>{
  if(document.hidden)clearTimeout(timer);
  else refresh();
});
if(matchMedia('(max-width:930px)').matches)$('recovery').open=false;
refresh();
