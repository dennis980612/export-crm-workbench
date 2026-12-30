'use strict';
// Offline fixtures only. No synchronization, drafts, delivery or external fetches.
module.exports=async({p,mf,png,open,resize,settle,assert,errors})=>{
 const mail=await mf.getD1Database('MAIL_DB'),db=await mf.getD1Database('DB');
 const run=(db,sql,...args)=>db.prepare(sql).bind(...args).run();
 const site='orbit',day='2026-01-01',peer='technical-purchasing-team-'+('q'.repeat(31))+'@sample.invalid';
 const text='M12-'+('Connector-'.repeat(12))+'线缆型号与报价核对';
 const boxes={};
 for(const kind of ['customer','editor','prospect']){
   const key=crypto.randomUUID(),account=kind+'-'+('x'.repeat(45))+'@orbit.example.invalid';
   boxes[kind]={key,account};
   await run(mail,"INSERT INTO mail_accounts(id,site,account,purpose,provider,sealed,updated,last_sync,started,next_at) VALUES(?,?,?,?,'tencent','fixture',?,?,1,?)",key,site,account,kind,day,day,Date.now()+86400000);
   await run(mail,"INSERT INTO mail_headers VALUES(?,'sent',1,?,?,?,?,?,0)",key,day+'T09:00:00Z',text,account,peer,'<sent@'+kind+'.invalid>');
   await run(mail,"INSERT INTO mail_headers VALUES(?,'inbox',2,?,?,?,?,?,1)",key,day+'T08:00:00Z',text,peer,account,'<in@'+kind+'.invalid>');
 }
 await run(db,"INSERT INTO dev_prospect_book(site,email,name,company,created,segment,note) VALUES(?,?,?,?,?,?,?)",site,'buyer@company.invalid',text.slice(0,55),text,day,'长标签分组'.repeat(7),text);
 await run(db,"INSERT INTO dev_mail_templates(site,name,subject,body,follow_days,follow_subject,follow_body) VALUES(?,?,?,?,0,'','')",site,text.slice(0,60),text,text.repeat(2));
 await run(db,"INSERT INTO dev_campaigns(id,site,account,subject,body,start,end_time,spacing,daily_cap,state,created,approved) VALUES('mock',?,?,?,?,?,'18:00',120,20,'paused',?,1)",site,boxes.prospect.account,text,text,day+'T09:00',day);
 await run(db,"INSERT INTO dev_deliveries(campaign,email,name,company,due,state,mid,note) VALUES('mock',?,?,?,?,'queued','<delivery@sample.invalid>',?)",peer,text.slice(0,55),text,day+'T09:12:00',text);
 await p.route('**/api/storage/mail',async route=>{
   const form=new FormData();
   form.set('detail',JSON.stringify({text:text.repeat(3),cc:[],replyTo:[peer]}));
   form.set('file',new Blob(['offline']),text+'.txt');
   const res=new Response(form);
   await route.fulfill({contentType:res.headers.get('content-type'),body:Buffer.from(await res.arrayBuffer())});
 });
 const widths=[1440,1121,861,768,390,320],failures=[];
 async function verify(label,ws=widths){
   for(const width of ws){
     await resize(width,width===320?670:858);
     if(width===320){
       const show={leads:'#rows .person-link',campaigns:'.target','upload-preview':'#previewRows tr',cloud:'.mailActions'};
       if(show[label])await p.locator(show[label]).first().evaluate(n=>n.scrollIntoView({block:'center'}));
       if(label==='person')assert.ok(await p.locator('#contactCompany').evaluate(n=>n.offsetWidth>=180));
       if(label==='campaigns'){
         assert.ok(await p.locator('#intervalMax').evaluate(n=>n.offsetWidth>=80));
         assert.ok(await p.locator('.target [data-action=skip]').evaluate(n=>n.getBoundingClientRect().bottom<=n.closest('.targets').getBoundingClientRect().bottom+1));
       }
     }
     const issues=await p.evaluate(()=>{
       const results=[];
       if(document.documentElement.scrollWidth>innerWidth+1)results.push('page '+document.documentElement.scrollWidth);
       for(const n of document.querySelectorAll('main button,main a,main td,dialog[open],dialog[open] button,dialog[open] a,main .target,main .targets,main #reader,main #filters,main article,main .mc-list,main .mailActions,main #connection,main .controls,main #letters,main .table-wrap,main .company-row,dialog[open] .mc-content')){
         const b=n.getBoundingClientRect();
         if(!b.width||!b.height)continue;
         const who=n.tagName+'#'+n.id+'.'+n.className;
         if(n.scrollWidth>n.clientWidth+2&&n.clientWidth>0)results.push(who+' overflow '+(n.scrollWidth-n.clientWidth));
         if(!n.matches('button,a,td'))continue;
         const walker=document.createTreeWalker(n,NodeFilter.SHOW_TEXT);
         while(walker.nextNode()){
           const txt=walker.currentNode;
           if(!txt.data.trim()||txt.parentElement.closest('.snippet,.topic,.sr-only'))continue;
           const range=new Range();range.selectNodeContents(txt);
           if([...range.getClientRects()].some(t=>t.width>0&&(t.right>b.right+2||t.left<b.left-2||t.bottom>b.bottom+2))){
             results.push(who+' escaped '+txt.data.slice(0,13));break;
           }
         }
       }
       return [...new Set(results)];
     });
     if((width===320||width===1121)&&process.env.TD_LAYOUT_SHOTS)await png('mail-'+label+'-'+width);
     if(issues.length)failures.push({label,width,issues});
   }
 }
 for(const path of ['mail','followups','outreach?kind=editor','outreach?kind=prospect','pipeline?state=review']){
   const label=path.replace('?','-').replace('=','-');
   await open('/'+path+(path.includes('?')?'&':'?')+'site='+site);
   await verify(label);
   const item=p.locator('#rows .subject:visible,#cards .card:visible').first();
   if(await item.count()){
     await item.click();await p.locator('#detail[open]').waitFor();await settle();
     await verify(label+'-detail',[320,390,1121]);await p.click('#close');
   }
 }
 await open('/cloud-mail?site='+site+'&id='+boxes.customer.key);
 await p.locator('#letters summary').first().click();await settle();
 await p.locator('.mailActions button').first().scrollIntoViewIfNeeded();
 await verify('cloud');
 await p.locator('.mailAIButton').first().click();await verify('assist',[320,390,768]);
 await p.click('#mcWrite');await p.locator('#tdCompose[open]').waitFor();await settle();
 await p.locator('#tdCompose .mc-timing input[type=checkbox]').check();
 await p.locator('#tdCompose input[type=file]').setInputFiles({name:'long-file-'+text+'.pdf',mimeType:'application/pdf',buffer:Buffer.from('offline')});
 await verify('write');
 await resize(760,330);await settle();
 if(process.env.TD_LAYOUT_SHOTS)await png('mail-compose-landscape');
 p.once('dialog',d=>d.accept());await p.keyboard.press('Escape');
 await open('/mail-setup?site='+site);
 await verify('setup');
 await open('/prospects?site='+site);await p.locator('#rows .person-link').scrollIntoViewIfNeeded();await verify('leads');
 await p.click('#rows .person-link');await settle();await verify('person',[320,390,768]);
 await p.keyboard.press('Escape');await p.click('#openImport');await settle();await verify('upload',[320,390,768]);
 await p.fill('#paste','email,name,company\n'+peer+',Dev,'+text.slice(0,84));await p.click('#importDialog #preview');
 await p.waitForSelector('#previewRows tr');await verify('upload-preview',[320,390,768]);
 await open('/campaigns?site='+site);
 await p.locator('#queue summary').first().click();await settle();
 await p.locator('.target').first().waitFor();await p.locator('.target').first().scrollIntoViewIfNeeded();
 await p.locator('.target [data-action=skip]').waitFor();
 await verify('campaigns');
 await p.click('#openTemplates');await settle();await verify('templates',[320,390,768]);
 console.log(JSON.stringify(failures));
 assert.deepEqual(errors,[]);assert.deepEqual(failures,[]);
 console.log('PASS offline responsive mail, reminders, editor and prospect boards, campaign delivery, import dialogs and templates');
};
