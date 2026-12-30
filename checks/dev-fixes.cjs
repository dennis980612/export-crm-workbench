'use strict';
// Use just preview endpoints and synthetic addresses. Never save recipients or schedule a plan.
module.exports=async({p,open,resize,settle,png,assert,errors})=>{
  await p.emulateMedia({reducedMotion:'reduce'});
  const addresses=['international-sales@manufacturer.example.invalid','international-sales@distributor.example.invalid'];
  const text='公司名称,联系方式\n测试公司,one@example.invalid\nExample Industrial Sales,'+addresses.join(';');
  async function visible(selector){
    const ok=await p.locator(selector).first().evaluate(el=>{
      const r=el.getBoundingClientRect();
      return r.width>0&&r.left>=0&&r.right<=innerWidth+1&&r.top>=0&&r.bottom<=innerHeight+1&&el.scrollWidth<=el.clientWidth+1&&
        [r.top+3,r.bottom-3].every(y=>el.contains(document.elementFromPoint(r.x+r.width/2,y)));
    });
    assert.ok(ok,selector+' must be readable at '+JSON.stringify(p.viewportSize()));
  }
  for(const [site,width,height] of [['orbit',390,350],['meadow',320,568],['orbit',1440,900]]){
    await resize(width,height);
    await open('/prospects?site='+site+'#import');
    await p.waitForSelector('#importDialog[open]');
    if(height>=568)await visible('#preview');
    await p.focus('#getTemplate');
    for(const id of ['batchGroup','paste']){
      await p.keyboard.press('Tab');await settle();
      assert.equal(await p.evaluate(()=>document.activeElement.id),id);
      if(width<=390)await png('import-'+id+'-'+width);
      await visible('#'+id);
    }
    await p.fill('#batchGroup','模拟展会');
    await p.fill('#paste',text);await p.click('#mapToggle');
    await p.waitForSelector('#colEmail');await p.click('#preview');
    await p.waitForSelector('#previewRows tr');
    const row=p.locator('#previewRows tr').first();
    assert.equal(await row.locator('input[type=radio]').count(),3);
    for(const address of addresses)assert.ok((await row.innerText()).includes(address));
    if(width===390)await resize(390,320);
    const pick=row.getByLabel(addresses[1],{exact:true});
    await pick.check();await settle();
    assert.ok(await pick.isChecked());
    await visible('#previewRows label:has(input:checked)');
    await visible('#reviewChoices');
    if(width<=390)await png('import-review-'+width);
    await p.click('#reviewChoices');await p.waitForSelector('#confirmImport:enabled');
    const preview=await p.innerText('#previewRows');
    assert.ok(preview.includes(addresses[1]));
    for(const data of [Buffer.alloc(2097153,97),Buffer.from('a,b\n"test'),Buffer.from([0,1,2])]){
      await p.setInputFiles('#file',{name:'bad.csv',mimeType:'text/csv',buffer:data});
      await p.waitForSelector('#error:visible');await p.waitForSelector('#file:enabled');
      assert.equal(await p.inputValue('#paste'),text);
      assert.equal(await p.inputValue('#batchGroup'),'模拟展会');
      assert.equal(await p.inputValue('#colEmail'),'1');
      assert.equal(await p.innerText('#previewRows'),preview);
      assert.ok(await p.isEnabled('#confirmImport'));
    }
    assert.deepEqual(errors.splice(0),[['/api/prospects/columns',400,'{"error":"请检查表头与双引号。"}']]);
    await p.fill('#paste','');await p.fill('#batchGroup','');await p.click('#closeImport');
    await resize(width,width===390?844:height);
    await open('/campaigns?site='+site);
    await p.fill('#recipients','公司,姓名,邮箱\n'+addresses.map((addr,i)=>'Example '+i+',Christopher International Ocean-West,'+addr).join('\n'));
    await p.fill('#subject','Inquiry');await p.fill('#body','Example');await p.click('#preview');await p.waitForSelector('#proof');
    for(const i of [0,1,0]){
      const current=p.locator('#recipientInfo');
      await current.scrollIntoViewIfNeeded();
      assert.ok((await current.innerText()).includes(addresses[i]));
      assert.ok((await current.innerText()).includes('Example '+i));
      assert.ok((await current.innerText()).includes('Christopher International Ocean-West'));
      await visible('#recipientInfo');
      assert.ok((await p.innerText('#slot')).startsWith((i+1)+' / 2'));
      if(width<=390)await png('recipient-'+width);
      await p.click(i?'#prevPerson':'#nextPerson');
    }
    console.log('PASS import focus, replacement failure, multi-address choices and full recipient',site,width);
  }
  assert.deepEqual(errors,[]);
};
