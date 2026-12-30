function report(id,err) {
  const problem=$(id);
  problem.textContent=err.message;
  if (err.conflict||err.login) {
    const link=el('a',err.login?'在新标签页登录':'在新标签页核对最新记录');
    link.href=location.href;
    link.target='_blank';
    link.rel='noopener noreferrer';
    problem.append(' ',link);
  }
  if(id==='problem')problem.scrollIntoView({block:'nearest'});
}
async function api(url,body) {
  const options={cache:'no-store',redirect:'manual'};
  if (body) {
    const headers={'X-ExportCRM':'1','X-CRM-Revision':String(state.revision)};
    if (!(body instanceof FormData)) {
      headers['Content-Type']='application/json';
      body=JSON.stringify({...body,site});
    }
    Object.assign(options,{method:'POST',headers,body});
  }
  let response;
  try {
    response=await fetch('/api/'+url,options);
  } catch {
    throw new Error(body?'保存结果未知，请先核对最新记录，避免重复录入。':'暂时无法读取云端记录，请检查网络后刷新列表。');
  }
  if (response.type==='opaqueredirect'||[401,403].includes(response.status)) {
    const error=new Error('登录已过期或无权访问。请保留输入内容，登录工作台后重试。');
    error.login=true;
    throw error;
  }
  const data=await response.json().catch(()=>null);
  if (response.status===409) {
    const error=new Error((data?.error||'记录已更新。')+' 当前输入已保留，请先核对最新记录，再复制所需内容进行修改。');
    error.conflict=true;
    throw error;
  }
  if (!response.ok||!data) throw new Error(data?.error||'请求未完成，请刷新列表核对后重试。');
  return data;
}
async function load() {
  $('reload').disabled=true;
  $('board').inert=true;
  $('newDeal').disabled=$('newCustomer').disabled=true;
  let fresh;
  try {
    fresh=await api('crm?site='+site);
    if (!Number.isSafeInteger(fresh.revision)||fresh.revision<0||!['customers','deals','quotes','logs'].every(k=>Array.isArray(fresh[k]))) {
      throw new Error('暂时无法核实云端数据版本，请稍后刷新列表。');
    }
    if (!Array.isArray(fresh.emails)) fresh.emails=[];
    state=fresh;
  } finally {
    $('reload').disabled=false;
    $('board').inert=false;
    $('newDeal').disabled=$('newCustomer').disabled=!state;
  }
