// Keep the MIME parser off the main thread and private to the current message.
function decode(buffer,mid,truncated,signal){
  return new Promise((resolve,reject)=>{
    const worker=new Worker('/cloud-mail-assets/mail-decode.js');
    const abort=()=>finish(null,new DOMException('已取消','AbortError'));
    const timer=setTimeout(()=>finish(null,new Error('解码超时')),30000);
    function finish(result,error){
      clearTimeout(timer);signal?.removeEventListener('abort',abort);
      worker.terminate();
      if(error)reject(error);else resolve(result);
    }
    worker.onmessage=e=>finish(e.data);
    worker.onerror=()=>finish(null,new Error('未能打开邮件解码组件。'));
    if(signal?.aborted)return abort();
    signal?.addEventListener('abort',abort,{once:true});
    worker.postMessage({buffer,mid,truncated},[buffer]);
  });
}
export async function readMessage({site,box,folder,uid,mid},signal){
  const headers={'Content-Type':'application/json','X-ExportCRM':'1'};
  if(typeof Worker!=='undefined')headers['X-ExportCRM-Reader']='mime-v1';
  const response=await fetch('/api/storage/mail',{method:'POST',cache:'no-store',redirect:'manual',
    headers,body:JSON.stringify({site,box,folder,uid,mid}),signal});
  if(response.type==='opaqueredirect'||[401,403].includes(response.status))throw Error('请重新登录后查看邮件。');
  if(!response.ok)throw Error('邮件读取失败，请刷新后重试。');
  if(response.headers.get('content-type')==='application/octet-stream'){
    return decode(await response.arrayBuffer(),mid,response.headers.get('x-exportcrm-partial')==='1',signal);
  }
  const form=await response.formData();
  return {files:form.getAll('file'),detail:JSON.parse(form.get('detail')||'null'),warning:form.get('warning')||''};
}
