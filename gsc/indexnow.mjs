import sites from '../core/brands.json' with {type:'json'};
import {liveSites} from './sites.mjs';
import {isArticlePath} from '../core/source-article.mjs';
import {isProductPath} from '../core/source-product.mjs';

const fail=(message,publicStatus=400)=>{throw Object.assign(Error(message),{publicStatus});};
const retries=[5,30,120];
const limit=retries.length+1;
const fileURL=(site,token)=>'https://'+sites[site].host+'/'+token+'.txt';
const validToken=key=>/^[0-9a-f]{32}$/.test(key);
const validPath=(site,path)=>liveSites.includes(site)&&(isArticlePath(site,path)||isProductPath(site,path));

// These public ownership tokens are unrelated to any user's Bing account credentials.
export async function indexStatus(env,site){
  if(!Object.hasOwn(sites,site))fail('请核对站点。');
  const empty={enabled:false,key:'',url:'',pending:0,failed:0,issue:'',lastStatus:'',lastAt:''};
  let row;
  try{
    row=await env.CMS.prepare("SELECT s.*,count(q.path) total,coalesce(sum(q.attempts>=? AND q.due<=?),0) failed FROM indexnow_sites s "+
      "LEFT JOIN indexnow_queue q ON s.site=q.site WHERE s.site=? GROUP BY s.site").bind(limit,Date.now(),site).first();
  }catch(e){
    if(/no such table: (?:main\.)?indexnow_/.test(e.message))return empty;
    return {...empty,issue:'暂时无法读取 IndexNow 状态。'};
  }
  if(!row||!validToken(row.token))return empty;
  return {enabled:!!row.enabled,key:row.token,url:fileURL(site,row.token),pending:row.total-row.failed,failed:row.failed,
    issue:row.issue,lastStatus:row.last_status,lastAt:row.last_at};
}

export async function indexConfigure(env,site,op){
  if(!Object.hasOwn(sites,site))fail('请核对站点。');
  if(!liveSites.includes(site)&&op!=='indexDisable')fail('请先配置站点域名。');
  const db=env.CMS;
  try{
    if(op==='indexPrepare'){
      await db.prepare("INSERT OR IGNORE INTO indexnow_sites(site,token) VALUES (?,lower(hex(randomblob(16))))").bind(site).run();
      return {message:'已准备本站的验证文件。'};
    }
    const row=await db.prepare('SELECT token,enabled FROM indexnow_sites WHERE site=?').bind(site).first();
    if(!row||!validToken(row.token))fail('请先准备本站的验证文件。',409);
    if(op==='indexEnable'){
      const response=await fetch(fileURL(site,row.token),{redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(8000)})
        .catch(()=>null);
      if(response?.status!==200||Number(response.headers.get('content-length'))>256||
          (await response.text()).trim()!==row.token)fail('本站根目录的 IndexNow 验证文件未通过检查，请核对文件地址与内容。',409);
      const result=await db.prepare("UPDATE indexnow_sites SET enabled=1,issue='' WHERE site=? AND token=?")
        .bind(site,row.token).run();
      if(!result.meta.changes)fail('验证文件已变化，请重新核对。',409);
      return {message:'验证成功。此后在工作台确认的发布、下架和恢复会通知 IndexNow。'};
    }
    if(op==='indexDisable'){
      await db.batch([
        db.prepare("UPDATE indexnow_sites SET enabled=0,issue='',last_status='',last_at='' WHERE site=?").bind(site),
        db.prepare('DELETE FROM indexnow_queue WHERE site=?').bind(site)
      ]);
      return {message:'已停用本站通知并清空待发队列，已经提交的请求无法撤回。'};
    }
    if(op==='indexRetry'){
      if(!row.enabled)fail('请先验证并启用本站通知。',409);
      const result=await db.prepare("UPDATE indexnow_queue SET attempts=0,due=0,lease='' WHERE site=? AND attempts>=? AND due<=?")
        .bind(site,limit,Date.now()).run();
      return {message:result.meta.changes?'失败的网址已重新排队。':'当前没有可重试的网址。'};
    }
    fail('请核对 IndexNow 操作。');
  }catch(e){
    if(e.publicStatus)throw e;
    fail('IndexNow 设置暂时不可用，请检查内容库配置。',503);
  }
}

// Called only after the editor's preview token and revision checks commit. No drafts or mail data.
export async function queueIndexNow(env,{site,path,revision}){
  if(!validPath(site,path))return;
  await env.CMS.prepare("INSERT INTO indexnow_queue(site,path,revision) SELECT site,?,? FROM indexnow_sites WHERE site=? AND enabled=1 "+
    "ON CONFLICT(site,path) DO UPDATE SET revision=excluded.revision,attempts=0,due=0,lease='' WHERE excluded.revision>indexnow_queue.revision")
    .bind(path,revision,site).run();
}

export async function tickIndexNow(env){
  const db=env.CMS,now=Date.now(),lease=crypto.randomUUID();
  let job;
  try{
    job=await db.prepare("UPDATE indexnow_queue SET lease=?,due=?,attempts=attempts+1 WHERE (site,path)=(SELECT q.site,q.path "+
      "FROM indexnow_queue q JOIN indexnow_sites s USING(site) WHERE s.enabled=1 AND q.attempts<? AND q.due<=? ORDER BY q.due,q.site LIMIT 1) "+
      "RETURNING site,path,attempts").bind(lease,now+90000,limit,now).first();
  }catch(e){
    if(/no such table: (?:main\.)?indexnow_/.test(e.message))return;
    throw e;
  }
  if(!job)return;
  const {site,path,attempts}=job;
  const config=await db.prepare('SELECT token FROM indexnow_sites WHERE site=? AND enabled=1').bind(site).first();
  if(!config)return;
  let status=400;
  if(validPath(site,path)&&validToken(config.token)){
    const host=sites[site].host;
    try{
      const r=await fetch('https://api.indexnow.org/indexnow',{method:'POST',redirect:'manual',signal:AbortSignal.timeout(8000),
        headers:{'Content-Type':'application/json; charset=utf-8'},
        body:JSON.stringify({host,key:config.token,keyLocation:fileURL(site,config.token),urlList:['https://'+host+path]})});
      status=r.status;
      await r.body?.cancel().catch(()=>{});
    }catch{status=0;}
  }
  const received=status===200||status===202;
  const retry=!received&&attempts<limit&&(status===0||status===408||status===429||status>=500);
  const state=received?(status===200?'ok':'validating'):retry?'retry':'failed';
  const issue=received?'':status===403?'验证失败，请核对本站验证文件。':status?'IndexNow 响应 HTTP '+status+'。':'IndexNow 暂时无法连接。';
  // A subsequent change or a pause cancels ownership of this response.
  await db.batch([
    db.prepare("UPDATE indexnow_sites SET last_status=?,issue=?,last_at=? WHERE site=? AND enabled=1 AND "+
      "EXISTS (SELECT 1 FROM indexnow_queue WHERE site=? AND path=? AND lease=?)")
      .bind(state,issue,new Date().toISOString(),site,site,path,lease),
    received?db.prepare('DELETE FROM indexnow_queue WHERE site=? AND path=? AND lease=?').bind(site,path,lease):
      db.prepare("UPDATE indexnow_queue SET attempts=?,due=?,lease='' WHERE site=? AND path=? AND lease=?")
        .bind(retry?attempts:limit,retry?now+retries[attempts-1]*60000:0,site,path,lease)
  ]);
}
