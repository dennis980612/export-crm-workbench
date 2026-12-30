'use strict';
const http=require('node:http'),zlib=require('node:zlib'),fs=require('node:fs');
module.exports=async({ctx,mf,auth,origin,assert,errors})=>{
 const served=[],samples=[],lag=80;
 const server=http.createServer(async(req,res)=>{
   try{
     if(req.method!=='GET'){res.writeHead(405);return res.end()}
     const url=new URL(req.url,origin);assert.equal(url.origin,origin);
     const r=await mf.dispatchFetch(url.href,{headers:auth});
     const hdr=Object.fromEntries(r.headers);delete hdr['content-length'];delete hdr['transfer-encoding'];
     const b=zlib.gzipSync(Buffer.from(await r.arrayBuffer()));
     hdr['content-encoding']='gzip';hdr['content-length']=b.length;
     served.push({path:url.pathname,query:url.search,type:hdr['content-type'],cache:hdr['cache-control'],bytes:b.length,status:r.status});
     await new Promise(ok=>setTimeout(ok,lag));res.writeHead(r.status,hdr);res.end(b);
   }catch(e){errors.push(e.message);res.writeHead(503);res.end()}
 });
 await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
 const base='http://127.0.0.1:'+server.address().port,context=await ctx.browser().newContext({viewport:{width:1440,height:900}});
 const p=await context.newPage();p.setDefaultTimeout(8500);
 p.on('pageerror',e=>errors.push(e.message));
 const pages=['/','/crm','/cloud-mail','/content','/seo','/prospects','/guide'];
 try{
   for(let round=0;round<3;round++){
     for(const path of pages){
       const mark=served.length;
       await p.goto(base+path+'?site=meadow');
       await p.waitForSelector('#tdShell');
       await p.waitForLoadState('networkidle');
       const t=await p.evaluate(()=>Math.round(performance.getEntriesByType('navigation')[0].domContentLoadedEventEnd));
       const items=served.slice(mark),assets=items.filter(r=>/\.(js|css|svg|ico)$/.test(r.path));
       const stale=items.filter(r=>!assets.includes(r)&&r.cache&&!r.cache.includes('no-store'));
       assert.deepEqual(stale,[]);
       const missing=items.filter(r=>r.status!==200);
       if(missing.length)errors.push(missing);
       samples.push({round,path,ms:t,n:assets.length,assetKB:Math.round(assets.reduce((n,r)=>n+r.bytes,0)/100)/10,files:assets.map(a=>a.path)});
     }
   }
   for(let i=0;i<3;i++){
     const rows=samples.filter(a=>a.round===i);
     console.log('round',i,'median',rows.map(r=>r.ms).sort((a,b)=>a-b)[3],'files',rows.reduce((n,r)=>n+r.n,0),'KB',rows.reduce((n,r)=>n+r.assetKB,0).toFixed(1));
   }
   fs.writeFileSync(__dirname+'/cloud-speed.json',JSON.stringify({samples,served,errors}));
   assert.deepEqual(errors,[]);
 }finally{await context.close();server.closeAllConnections();server.close()}
};
