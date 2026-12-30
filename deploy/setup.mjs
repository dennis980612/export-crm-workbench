// The public tree holds templates only. Local keys, configuration and receipts stay outside it.
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { protect, unseal } from '../core/vault.mjs';

const root=resolve(import.meta.dirname,'..');
const read=name=>readFileSync(join(root,name),'utf8');
const template=JSON.parse(read('deploy/config.example.json'));
const manifest=JSON.parse(read('reader/manifest.json'));
const sites=JSON.parse(read('core/brands.json'));
const tables={
  CRM:['crm/schema.sql'],
  DB:['core/cloud-schema.sql','gsc/schema.sql','gsc/bing.sql','business/schema.sql','development/schema.sql'],
  MAIL_DB:['cloudmail/schema.sql','register/schema.sql'],
  CMS:['core/schema.sql','gsc/indexnow.sql']
};
const masterNames=['ARCHIVE_MASTER_V1','MAIL_MASTER_V1','GSC_MASTER_V1'];
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const bytes=name=>readFileSync(join(root,'reader-assets',name));
class SetupError extends Error {}
function ensure(ok,message){if(!ok)throw new SetupError(message)}
function writeNew(file,value){
  writeFileSync(file,JSON.stringify(value,null,2)+'\n',{flag:'wx',mode:0o600});
}
export function newKeys(){
  return Object.fromEntries([...masterNames,'recovery'].map(k=>[k,randomBytes(32).toString('base64')]));
}
export function validate(c,real=false){
  ensure(Object.keys(template).every(k=>Object.hasOwn(c,k))&&Object.keys(c).every(k=>Object.hasOwn(template,k)),'请使用完整配置模板，不要放入令牌或其他字段。');
  ensure(/^[a-z][a-z0-9-]{3,34}[a-z0-9]$/.test(c.project),'project 需为 5–36 位小写字母、数字和连字符。');
  ensure(/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/.test(c.host)&&!Object.values(sites).some(s=>s.host===c.host),'host 需要使用独立工作台主机名。');
  ensure(/^https:\/\/[a-z0-9-]+\.cloudflareaccess\.com$/.test(c.issuer),'issuer 应为 Access 团队的 HTTPS 地址，不含末尾斜杠。');
  ensure(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(c.owner),'请填写唯一登录邮箱。');
  ensure(['content','ai','analytics'].every(k=>typeof c[k]==='boolean')&&(!c.ai||c.analytics),'三个开关需为布尔值。AI 必须同时开启 analytics。');
  ensure(Array.isArray(c.enabled)&&c.enabled.every(k=>c.content&&Object.hasOwn(sites,k)),'仅已配置的站点可以启用内容发布。');
  if(real){
    ensure(/^[a-f0-9]{32}$/i.test(c.accountId)&&/^[a-f0-9]{64}$/i.test(c.audience),'请填写 Cloudflare 账号 ID 和 Access 应用 AUD。');
    ensure(![c.host,c.owner].some(v=>v.toLowerCase().endsWith('.invalid'))&&c.issuer!==template.issuer,'请替换演示登录信息。');
    ensure(c.enabled.every(k=>!sites[k].host.endsWith('.invalid')),'演示站点不可开启发布。');
  }
}
export function check(){
  validate(template);
  let count=0;
  for(const [binding,files] of Object.entries(tables)){
    const db=new DatabaseSync(':memory:');
    try{
      db.exec('PRAGMA foreign_keys=ON');
      for(let i=0;i<2;i++)for(const file of files)db.exec(read(file));
      ensure(!db.prepare('PRAGMA foreign_key_check').all().length,binding+' 外键异常。');
      count+=db.prepare("SELECT count(*) AS n FROM sqlite_schema WHERE type='table' AND name NOT LIKE 'sqlite_%'").get().n;
    }finally{db.close()}
  }
  for(const [file,hash] of Object.entries(manifest)){
    ensure(/^[a-zA-Z0-9_.-]+$/.test(file)&&sha(bytes(file))===hash,'阅读器文件校验失败。');
  }
  console.log('离线校验通过。四库共',count,'张表，建表脚本可重复执行，阅读器',Object.keys(manifest).length,'个文件均匹配。');
}
const queueName=c=>c.project+'-mail-analysis';
const bucketName=c=>c.project+'-files';
export function bindings(c,ids,keys){
  const plain={HOST:c.host,ISSUER:c.issuer,OWNER_AUD:c.audience,ENABLED:c.enabled.join(','),MAIL_QUEUE:queueName(c),BUCKET_NAME:bucketName(c)};
  return [
    ...Object.entries(plain).map(([name,text])=>({type:'plain_text',name,text})),
    {type:'secret_text',name:'OWNER',text:c.owner},
    ...masterNames.map(name=>({name,type:'secret_text',text:keys[name]})),
    ...Object.keys(tables).map(name=>({name,type:'d1',database_id:ids[name]})),
    {name:'BACKUPS',type:'r2_bucket',bucket_name:bucketName(c)},
    {name:'MAIL_ANALYSIS',type:'queue',queue_name:queueName(c)},
    ...(c.analytics?[{name:'ANALYTICS_SQL',type:'analytics'}]:[]),
    ...(c.ai?[{name:'AI',type:'ai'}]:[])
  ];
}
function plan(c){
  console.log('仅演练，无网络操作。项目',c.project);
  for(const [name,files] of Object.entries(tables))console.log(name,'→',c.project+'-'+name.toLowerCase(),files.join(', '));
  console.log('私有桶',bucketName(c),'→ reader/（部署前手动新建空桶）');
  console.log('队列',queueName(c),'→',c.project,'· Cron * * * * *');
  console.log('私有 Worker 绑定',bindings(c,{},{}).map(b=>b.name).join(', '));
  console.log(c.content?'额外创建内容 Worker '+c.project+'-content，仅绑定 CMS。':'不创建官网 Worker。');
  console.log('不自动配置域名、Access 或官网路由。未授权的服务需要在安装后配置。');
}
function apiFor(c){
  const token=process.env.CLOUDFLARE_API_TOKEN;
  ensure(token,'请在本机临时设置 CLOUDFLARE_API_TOKEN。');
  return async (method,path,data)=>{
    const headers={Authorization:'Bearer '+token};
    let body=data;
    if(data){
      headers['Content-Type']='application/json';
      body=JSON.stringify(data);
    }
    const res=await fetch('https://api.cloudflare.com/client/v4/accounts/'+c.accountId+path,{method,headers,body,redirect:'error',signal:AbortSignal.timeout(90000)});
    const result=await res.json().catch(()=>null);
    ensure(res.ok&&result?.success===true,method+' '+path.split('/')[1]+' 操作失败，HTTP '+res.status+'，错误码 '+(result?.errors?.[0]?.code||'未知')+'。');
    return result.result;
  };
}
async function readerStore(c,api){
  const Bucket=bucketName(c),prefix='/r2/buckets/'+Bucket+'/domains/';
  const managed=await api('GET',prefix+'managed'),custom=await api('GET',prefix+'custom');
  ensure(managed.enabled===false&&custom.domains.length===0,'R2 桶须关闭公开访问且没有自定义域。');
  const {R2_ACCESS_KEY_ID:accessKeyId,R2_SECRET_ACCESS_KEY:secretAccessKey}=process.env;
  ensure(accessKeyId&&secretAccessKey,'缺少私有桶的 S3 密钥。');
  const {S3Client,ListObjectsV2Command,PutObjectCommand,HeadObjectCommand}=await import('@aws-sdk/client-s3');
  const client=new S3Client({region:'auto',forcePathStyle:true,credentials:{accessKeyId,secretAccessKey},
    endpoint:'https://'+c.accountId+'.r2.cloudflarestorage.com',requestChecksumCalculation:'WHEN_REQUIRED'});
  const list=await client.send(new ListObjectsV2Command({Bucket,MaxKeys:1}));
  ensure(!list.IsTruncated&&list.KeyCount===0,'目标桶已有文件，请使用全新的私有空桶。');
  return async()=>{
    for(const [file,hash] of Object.entries(manifest)){
      const Key='reader/'+file,Body=bytes(file);
      await client.send(new PutObjectCommand({Bucket,Key,Body,IfNoneMatch:'*',Metadata:{sha256:hash}}));
      const head=await client.send(new HeadObjectCommand({Bucket,Key}));
      ensure(head.Metadata?.sha256===hash&&head.ContentLength===Body.length,'阅读组件元数据核对失败。');
    }
    client.destroy();
  };
}
export async function unused(api,names){
  const workers=await api('GET','/workers/scripts');
  ensure(Array.isArray(workers)&&workers.every(w=>w.id&&!names.includes(w.id)),'存在同名 Worker 或无法核实项目名称，已停止。不会覆盖现有项目。');
}
async function publish(api,id,script,config){
  const main_module='worker.mjs';
  const modules=[{name:main_module,content_type:'application/javascript+module',content_base64:Buffer.from(script).toString('base64')}];
  await api('POST','/workers/workers/'+id+'/versions?deploy=true',{main_module,modules,compatibility_date:'2026-01-10',bindings:config});
}
function build(c){
  const code=read('core/private.deploy.mjs'),content=c.content&&read('core/public.deploy.mjs');
  ensure(code.includes('MAIL_QUEUE')&&code.includes('BUCKET_NAME')&&code.includes('OWNER_AUD'),'请先从公版源码完整构建。');
  return content?{[c.project]:code,[c.project+'-content']:content}:{[c.project]:code};
}
async function update(c,receipt){
  ensure(receipt.accountId===c.accountId&&receipt.project===c.project,'账号或项目与安装记录不同，拒绝更新。');
  const scripts=build(c),api=apiFor(c);
  ensure(Object.keys(receipt.workers).length===Object.keys(scripts).length,'更新不允许增加或移除官网 Worker。');
  const plans=[];
  for(const [name,script] of Object.entries(scripts)){
    const id=receipt.workers[name];
    ensure(/^[a-f0-9]{32}$/i.test(id),'缺少原 Worker ID，停止。');
    const current=await api('GET','/workers/workers/'+id);
    ensure(current.name===name&&current.id===id,'Worker 与安装记录不一致。');
    const {bindings:existing}=await api('GET','/workers/scripts/'+name+'/settings');
    const config=bindings(c,receipt.ids,{}).filter(b=>name===c.project||b.name==='CMS');
    for(const b of config){
      const remote=existing.find(x=>x.name===b.name);
      if(b.type==='d1')ensure(remote&&b.database_id&&(remote.database_id||remote.id)===b.database_id,'数据库已更换，停止。');
      if(b.type==='r2_bucket')ensure(remote?.bucket_name===b.bucket_name,'私有桶已更换，停止。');
      if(b.type==='queue')ensure(remote?.queue_name===b.queue_name,'队列已更换，停止。');
      if(b.type==='secret_text'){
        ensure(remote?.type==='secret_text','缺少原密钥，停止。');
        b.type='inherit';delete b.text;
      }
    }
    ensure(existing.every(b=>config.some(x=>x.name===b.name)||['AI','ANALYTICS_SQL'].includes(b.name)),'检测到额外绑定，不自动移除。');
    plans.push({id,script,config});
  }
  for(const p of plans)await publish(api,p.id,p.script,p.config);
  console.log('已向原项目发布新版本。保留全部原密钥和所有者邮箱。未变更定时任务、队列、数据库或 R2 文件。');
}
async function install(dir,c,keys){
  const scripts=build(c),names=Object.keys(scripts);
  ensure(!existsSync(join(dir,'install.json')),'此目录已有安装记录，禁止重复首装。');
  const api=apiFor(c);
  await unused(api,names);
  const upload=await readerStore(c,api);
  return provision(c,keys,scripts,api,upload,(name,data)=>writeNew(join(dir,name),data));
}
export async function provision(c,keys,scripts,api,upload,record){
  const ids={};
  const names=Object.keys(scripts);
  record('install.json',{project:c.project,accountId:c.accountId,created:new Date().toISOString()});
  const workers={};
  for(const name of names){
    const worker=await api('POST','/workers/workers',{name,subdomain:{enabled:false,previews_enabled:false}});
    ensure(worker.name===name&&/^[a-f0-9]{32}$/i.test(worker.id)&&!worker.deployed_on,'无法确认全新 Worker。');
    workers[name]=worker.id;
    record(name+'.worker.json',{name,id:worker.id});
  }
  console.log('准备写入私有阅读器组件。');
  await upload();
  for(const [name,files] of Object.entries(tables)){
    const label=c.project+'-'+name.toLowerCase();
    const db=await api('POST','/d1/database',{name:label});
    ensure(db.name===label&&/^[a-f0-9-]{36}$/i.test(db.uuid),'无法确认新数据库。');
    record(name+'.json',{name:label,id:db.uuid});
    ids[name]=db.uuid;
    const query=async(sql,params)=>{
      const result=await api('POST','/d1/database/'+db.uuid+'/query',{sql,params});
      ensure(result.length&&result.every(r=>r.success),'D1 执行失败，已停止。');
      return result[0].results;
    };
    const objects=await query("SELECT name FROM sqlite_schema WHERE name NOT GLOB '_*' AND name NOT LIKE 'sqlite_%'");
    ensure(!objects.length,'数据库已有表，拒绝修改。');
    for(const f of files)await query(read(f));
    if(name==='DB'){
      const purpose='desktop-recovery';
      const encrypted=await protect(keys,purpose,keys.recovery);
      await query('INSERT INTO desk_vault(purpose,sealed) VALUES(?,?)',[purpose,encrypted]);
      const [row]=await query('SELECT sealed FROM desk_vault WHERE purpose=?',[purpose]);
      ensure(await unseal(keys,purpose,row.sealed)===keys.recovery,'备份恢复密钥校验失败。');
    }
    console.log(name,'初始化成功。');
  }
  const queue=await api('POST','/queues',{queue_name:queueName(c)});
  ensure(queue.queue_name===queueName(c)&&/^[a-f0-9]{32}$/i.test(queue.queue_id),'队列创建失败。');
  record('queue.json',{name:queue.queue_name,id:queue.queue_id});
  const all=bindings(c,ids,keys);
  for(const name of names){
    const base='/workers/scripts/'+name;
    const desk=name===c.project;
    const config=desk?all:all.filter(b=>b.name==='CMS');
    await publish(api,workers[name],scripts[name],config);
    const settings=await api('GET',base+'/settings');
    ensure(config.every(a=>settings.bindings.some(b=>b.name===a.name&&b.type===a.type)),'请核对 Worker 绑定。');
    console.log(name,'上传成功，未添加路由。');
  }
  await api('POST','/queues/'+queue.queue_id+'/consumers',{type:'worker',script_name:c.project,
    settings:{batch_size:1,max_wait_time_ms:1000,max_retries:3,max_concurrency:1}});
  await api('PUT','/workers/scripts/'+c.project+'/schedules',[{cron:'* * * * *'}]);
  record('complete.json',{project:c.project,accountId:c.accountId,ids,workers,finished:new Date().toISOString(),sha256:sha(Buffer.from(scripts[c.project]))});
  console.log('初始化完成。现在请按 DEPLOY.md 配置工作台域名并验证 Access。');
}
function outside(dir,newFolder){
  ensure(dir,'缺少仓库外目录。');
  const target=resolve(dir);
  const path=relative(realpathSync(root),newFolder?resolve(realpathSync(dirname(target)),basename(target)):realpathSync(target));
  ensure(path==='..'||path.startsWith('..'+sep)||path.includes(':'),'密钥和配置必须保存在仓库外。');
  return target;
}
async function main([op='check',folder,confirm,...extra]){
  ensure(['init','check','plan','install','update'].includes(op)&&!extra.length,'用法见 DEPLOY.md。');
  check();
  if(op==='check')return;
  if(op==='plan'&&!folder)return plan(template);
  const dir=outside(folder,op==='init');
  if(op==='init'){
    const project='export-crm-'+randomBytes(6).toString('hex');
    mkdirSync(dir,{mode:0o700});
    writeNew(join(dir,'config.json'),{...template,project});
    writeNew(join(dir,'keys.json'),newKeys());
    console.log('已在新目录中生成配置与独立密钥。请保护 keys.json，编辑 config.json。');
    return;
  }
  const local=name=>JSON.parse(readFileSync(join(dir,name+'.json'),'utf8'));
  const c=local('config'),keys=local('keys');
  validate(c,op!=='plan');
  const all=[...masterNames,'recovery'].map(k=>keys[k]);
  ensure(new Set(all).size===4&&all.every(v=>typeof v==='string'&&Buffer.from(v,'base64').length===32&&Buffer.from(v,'base64').toString('base64')===v),'本地密钥文件损坏，停止。');
  if(op==='plan')return plan(c);
  ensure(c.project===confirm&&c.project!==template.project,'请核对完整项目名，不能部署示例项目。');
  if(op==='update')return update(c,local('complete'));
  await install(dir,c,keys);
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  main(process.argv.slice(2)).catch(e=>{
    // Parsing errors and SDK responses can include secrets. Never echo them.
    console.error(e instanceof SetupError?e.message:'操作失败。请检查配置格式、目录、依赖、网络和授权。');
    process.exitCode=1;
  });
}
