'use strict';
// Local preview only. No Cloudflare account, permanent storage or outbound calls.
const fs=require('node:fs'),path=require('node:path'),http=require('node:http'),crypto=require('node:crypto');
const {Miniflare}=require('miniflare');
const read=f=>fs.readFileSync(path.join(__dirname,f),'utf8');
const port=Number(process.env.PREVIEW_PORT||4796),host='127.0.0.1:'+port,local='http://'+host;
const upstream='https://preview.example.invalid';
const files={CRM:['crm/schema.sql'],DB:['core/cloud-schema.sql','gsc/schema.sql','gsc/bing.sql','business/schema.sql','development/schema.sql'],MAIL_DB:['cloudmail/schema.sql','register/schema.sql'],CMS:['core/schema.sql','gsc/indexnow.sql']};
async function init(mf){
 const handles={};
 for(const [id,schema] of Object.entries(files)){
  const db=handles[id]=await mf.getD1Database(id);
  for(const name of schema)await db.exec(read(name).trim().replace(/\s+/g,' ').replaceAll(/; (?=CREATE|INSERT)/g,';\n'));
 }
 const bucket=await mf.getR2Bucket('BACKUPS');
 for(const [name,hash] of Object.entries(JSON.parse(read('reader/manifest.json')))){
  const bytes=fs.readFileSync(path.join(__dirname,'reader-assets',name));
  if(crypto.createHash('sha256').update(bytes).digest('hex')!==hash)throw Error('Invalid reader component');
  await bucket.put('reader/'+name,bytes,{customMetadata:{sha256:hash}});
 }
 if(process.argv.includes('--empty'))return;
 const {DB,CRM}=handles,day=(offset=0)=>new Date(Date.now()+28800000+86400000*offset).toISOString().slice(0,10);
 for(const [i,site] of ['orbit','meadow','beacon'].entries()){
  await DB.prepare('INSERT INTO desk_sync(site,last_success) VALUES(?,?)').bind(site,day()+' 09:30:00').run();
  const series=[];
  for(let k=1;k<=35;k++){
   const n=Math.round((i+2)*(180-k*3+Math.sin(k*.85+i)*34+Math.cos(k*.35)*15));
   series.push(DB.prepare("INSERT INTO desk_daily(site,date,impressions,clicks,source) VALUES(?,?,?,?, 'GSC')").bind(site,day(-k),n,Math.ceil(n*(.02+i*.005))));
  }
  await DB.batch(series);
  await DB.prepare("INSERT INTO desk_tasks(site,title,note,due,status) VALUES(?,?,?,?,'todo')").bind(site,['确认纸盒样品颜色和交期','整理春季采购清单','复核新文章索引'][i],'演示任务 · 可以编辑',day(1)).run();
  if(i===2)continue;
  const id=i*10+1;
  const run=(q,...args)=>CRM.prepare(q).bind(...args).run();
  for(const [k,name,company] of [[0,'Avery',i?'松林商社':'晨光礼品示例社'],[1,'Blair',i?'松林商社':'晨光礼品示例社'],[2,'Casey','示例书屋']]){
   await run("INSERT INTO crm_customers(id,site,created,name,company,email,phone,country,note,grade) VALUES(?,?,?,?,?,?,'','','仅用于演示','A')",id+k,site,day(),name,company,name.toLowerCase()+'@sample.invalid');
  }
  for(const [k,title,stage] of [[0,'纸质礼盒 · 500 套','won'],[1,'帆布袋 · 春季样品','quoted'],[2,'书架包装 · 确认材质','review']]){
   await run("INSERT INTO crm_deals VALUES(?,?,?,?,?,?,?,'manual',?,?,'演示记录','{}')",id+k,site,day(),id+k,title,stage,day(),k?'确认交期':'',k?day(k-1):'');
   await run("INSERT INTO crm_deal_contacts VALUES(?,?,?,'procurement')",site,id+k,id+k);
  }
  await run("INSERT INTO crm_deal_contacts VALUES(?,?,?,'finance')",site,id,id+1);
  await run("INSERT INTO crm_orders VALUES(?,?,?,?,?,'USD','7.00','manual',1,'演示订单')",site,id,'SAMPLE-'+id,day(),i?'900.00':'1250.00');
  for(const [kind,amount,currency,rate] of [['purchase',i?'4200.00':'5500.00','CNY','1'],['receipt','420.00','USD','7.00']])
    await run("INSERT INTO crm_entries(site,deal_id,kind,date,amount,currency,rate,note) VALUES(?,?,?,?,?,?,?,'演示')",site,id,kind,day(),amount,currency,rate);
  const line={name:'Cotton sample bag',unit:'pcs',qty:'50',unit_price:'5.00',discount:'0',tax:'0',total:'250.00'};
  await run("INSERT INTO crm_quotes(site,created,deal_id,number,revision,currency,valid_until,terms,note,status,items,total,net,tax_amount,issued_on) VALUES(?,?,?,?,1,'USD',?,'','','draft',?,'250.00','250.00','0.00',?)",site,day(),id+1,'DEMO-Q-'+id,day(14),JSON.stringify([line]),day());
  await DB.prepare('INSERT INTO dev_prospect_book(site,email,name,company,created,segment) VALUES(?,?,?,?,?,?)').bind(site,'contact@shop.invalid','Robin','示例贸易社',day(),'演示').run();
 }
}
async function main(){
 const {publicKey,privateKey}=crypto.generateKeyPairSync('rsa',{modulusLength:2048});
 const pub={...publicKey.export({format:'jwk'}),use:'sig',alg:'RS256',kid:'local'};
 const env={HOST:new URL(upstream).hostname,ISSUER:'https://mock.invalid',OWNER:'demo@sample.invalid',OWNER_AUD:'demo',ENABLED:''};
 const encode=v=>Buffer.from(JSON.stringify(v)).toString('base64url');
 function identity(){
  const iat=Math.floor(Date.now()/1000);
  const data=encode({alg:'RS256',kid:pub.kid})+'.'+encode({email:env.OWNER,aud:env.OWNER_AUD,iss:env.ISSUER,iat,exp:iat+180});
  return data+'.'+crypto.sign('RSA-SHA256',Buffer.from(data),privateKey).toString('base64url');
 }
 const mf=new Miniflare({host:'127.0.0.1',port:0,cf:false,modules:true,script:read('core/private.deploy.mjs'),compatibilityDate:'2026-01-10',
  bindings:env,d1Databases:Object.keys(files),d1Persist:false,r2Buckets:['BACKUPS'],r2Persist:false,
  outboundService:req=>req.url===env.ISSUER+'/cdn-cgi/access/certs'?Response.json({keys:[pub]}):new Response(null,{status:503})});
 await init(mf);
 const server=http.createServer(async(req,res)=>{
  const fail=(status,error)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify({error}))};
  try{
   const url=new URL(req.url,local),p=url.pathname,write=req.method==='POST';
   if(req.headers.host!==host||url.origin!==local||!['POST','HEAD','GET'].includes(req.method)||write&&req.headers.origin!==local)return fail(403,'仅允许本机预览。');
   if(p==='/logout'){res.writeHead(302,{location:'/'});res.end();return}
   if(write&&(!/^\/api\/(?:preferences$|crm(?:\/|$)|operations$|task$|prospects$|business$|register$|quote-read$|content\/(?:save|preview)$|storage\/(?:quote-images|upload|file)$)/.test(p)))return fail(403,'本地演示不连接外部服务，不接收授权或执行发信与正式发布。');
   const headers={'cf-access-jwt-assertion':identity()};
   for(const key of ['content-type','x-exportcrm','x-crm-revision','accept'])if(req.headers[key])headers[key]=req.headers[key];
   if(write)headers.origin=upstream;
   let size=0;const chunks=[];
   for await(const chunk of req){size+=chunk.length;if(size>13000000)return fail(413,'文件超过演示限制。');chunks.push(chunk)}
   const r=await mf.dispatchFetch(upstream+url.pathname+url.search,{method:req.method,redirect:'manual',headers,body:write?Buffer.concat(chunks):undefined});
   const out=Object.fromEntries(r.headers);
   for(const k of ['content-length','transfer-encoding','connection','content-encoding'])delete out[k];
   if(out.location?.startsWith(upstream))out.location=out.location.slice(upstream.length);
   let data=Buffer.from(await r.arrayBuffer());
   if(out['content-type']?.startsWith('text/html')&&req.method==='GET'){
    data=Buffer.from(data.toString().replace(/<main\b[^>]*>/i,match=>match+'<p role="note" id="demo-note">本机预览 · 虚构数据，关闭服务后清空。请勿填写真实凭据。</p>'));
   }
   res.writeHead(r.status,out);res.end(data);
  }catch{if(!res.headersSent)fail(500,'预览请求失败。');else res.end()}
 });
 const close=async()=>{server.close();await mf.dispose();process.exit(0)};
 process.on('SIGTERM',close);process.on('SIGINT',close);
 server.on('error',async e=>{console.error('无法启动预览',e.code);await mf.dispose();process.exit(1)});
 server.listen(port,'127.0.0.1',()=>console.log('外贸跟单台 · Export CRM 本地演示 '+local));
}
main().catch(e=>{console.error(e.message);process.exit(1)});
