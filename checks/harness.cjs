const {chromium}=require('playwright'),{Miniflare}=require('miniflare'),fs=require('fs'),path=require('path'),crypto=require('crypto'),assert=require('assert/strict');
const read=f=>fs.readFileSync(path.resolve(__dirname,'..',f),'utf8');
const origin='https://private.example.invalid',bytes=s=>Buffer.from(s).toString('base64url');
async function seed(mf){
  for(const [binding,files] of Object.entries({
    CRM:['crm/schema.sql'],DB:['core/cloud-schema.sql','gsc/schema.sql','gsc/bing.sql','business/schema.sql','development/schema.sql'],
    MAIL_DB:['cloudmail/schema.sql','register/schema.sql'],CMS:['core/schema.sql','gsc/indexnow.sql']
  })){
    const db=await mf.getD1Database(binding);
    for(const f of files)await db.exec(read(f).trim().replace(/\s+/g,' ').replaceAll(/; (?=CREATE|INSERT)/g,';\n'));
  }
  const db=await mf.getD1Database('DB');
  for (const [i,site] of ['orbit','meadow','beacon'].entries()){
    await db.prepare('INSERT INTO desk_sync(site,last_success) VALUES(?,?)').bind(site,'2026-12-29').run();
    for(let k=1;k<=25;k++)await db.prepare("INSERT INTO desk_daily(site,date,impressions,clicks,source) VALUES(?,?,?,?, 'GSC')").bind(site,'2026-12-'+String(k).padStart(2,'0'),(i+1)*210+k*7,k%4).run();
  }
}
(async()=>{
  const {publicKey,privateKey}=crypto.generateKeyPairSync('rsa',{modulusLength:2048});
  const pub={...publicKey.export({format:'jwk'}),use:'sig',alg:'RS256',kid:'mock'};
  const env={HOST:'private.example.invalid',OWNER:'only@example.invalid',OWNER_AUD:'owner',ISSUER:'https://mock.invalid',MAIL_MASTER_V1:crypto.randomBytes(32).toString('base64')};
  const iat=Math.floor(Date.now()/1000);
  const data=bytes(JSON.stringify({kid:'mock',alg:'RS256'}))+'.'+bytes(JSON.stringify({aud:'owner',email:env.OWNER,iss:env.ISSUER,iat,exp:iat+900}));
  const auth={'cf-access-jwt-assertion':data+'.'+crypto.sign('RSA-SHA256',Buffer.from(data),privateKey).toString('base64url')};
  const mf=new Miniflare({host:'127.0.0.1',port:0,cf:false,script:read('core/private.deploy.mjs'),modules:true,
    compatibilityDate:'2026-01-10',bindings:env,d1Databases:['CRM','DB','MAIL_DB','CMS'],d1Persist:false,r2Buckets:['BACKUPS'],r2Persist:false,
    outboundService:req=>{
      if(new URL(req.url).pathname!=='/cdn-cgi/access/certs')throw Error('Network disabled');
      return Response.json({keys:[pub]},{headers:{'Content-Type':'application/json'}});
    }});
  let browser;
  try{
    await seed(mf);
    browser=await chromium.launch({executablePath:process.env.BROWSER_PATH,args:['--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--no-proxy-server']});

    const errors=[],ctx=await browser.newContext({viewport:{width:1440,height:900},offline:true,reducedMotion:'no-preference'});
    const p=await ctx.newPage();
    p.setDefaultTimeout(4800);
    p.on('pageerror',e=>errors.push(e.message.slice(0,130)));
    await ctx.route('**/*',async route=>{
      const req=route.request(),u=new URL(req.url());
      if(u.origin!==origin){errors.push('blocked '+u.hostname);return route.abort()}
      try{
        const headers={...req.headers(),...auth};delete headers['content-length'];
        const res=await mf.dispatchFetch(u.href,{method:req.method(),headers,body:req.postDataBuffer()??undefined});
        const body=Buffer.from(await res.arrayBuffer());
        if(res.status>=400)errors.push([u.pathname,res.status,body.toString().slice(0,85)]);
        await route.fulfill({status:res.status,headers:Object.fromEntries(res.headers),body});
      }catch(e){if(!/closed|disposed|cancelled/i.test(e.message))errors.push(e.message.slice(0,110));await route.abort().catch(()=>{});}
    });
    const settle=()=>p.waitForTimeout(260),open=async url=>{await p.goto(origin+url,{waitUntil:'load'});await settle()};
    const png=label=>p.screenshot({path:path.join(__dirname,'cloud'+'-'+label+'.png')});
    const resize=async(width,height)=>{await p.setViewportSize({width,height});await p.waitForTimeout(100)};
    try{await require('./'+((process.argv[2]||'assets')+'.cjs'))({p,open,png,resize,settle,ctx,mf,errors,assert,origin,auth})}
    finally{console.log('errors',errors.slice(0,15),errors.length);await ctx.close()}
  }finally{if(browser)await browser.close();await mf.dispose()}
})().catch(e=>{console.error(e.stack.slice(0,1050));process.exitCode=1});
