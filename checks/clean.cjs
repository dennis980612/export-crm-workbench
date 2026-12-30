'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const read=f=>fs.readFileSync(path.resolve(__dirname,'..',f),'utf8');
for(const f of ['core/private.deploy.mjs','crm/ui/app.js','crm/ui/index.html','dashboard/index.html','dashboard/seo.html']){
 const code=read(f);
 assert.doesNotMatch(code,/jumpSearch|toggleNav|quickOpen|growthSite|goCloudMailbox|__TD_BUILD_ID__|\/static\/shell\.js|\/gsc-assets\/tools\.(css|js)|\/api\/google-tools|\/__device\/crm|#exitApp|\.offline-crm|#crmMode|#historyResults|#historyRows|#mailDeal\b/,f);
}
const worker=read('core/private.deploy.mjs');
for(const marker of ['tdShell','tdRecords','emailPDF','/api/seo','/api/gsc-alerts','/api/crm/search','/api/backups','/api/correspondence','draft-files','/api/models'])assert.ok(worker.includes(marker),marker);
for(const [name,digest] of Object.entries(JSON.parse(read('reader/manifest.json')))){
 const b=fs.readFileSync(path.resolve(__dirname,'../reader-assets',name));
 assert.equal(crypto.createHash('sha256').update(b).digest('hex'),digest,name);
}
console.log('PASS no retired client entry points, cloud functions and offline reader assets verified');
