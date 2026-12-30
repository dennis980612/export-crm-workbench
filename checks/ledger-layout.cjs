'use strict';
module.exports=async({mf,p,open,resize,settle,assert,errors})=>{
  const crm=await mf.getD1Database('CRM'),day=new Date(Date.now()+28800000).toISOString().slice(0,10);
  const run=(sql,...args)=>crm.prepare(sql).bind(...args).run();
  const notes=[
    '采购合同 SAMPLE-002，100 件。文具套装、包装盒各一百份，分箱编号。',
    '按实际采购数量核对，样品礼盒共 4 种规格，整笔费用对应主单。运费另计。',
    '按产品成本分配。设计预付款 ¥218.00 已从本次结算中抵扣，销售单和采购单的数量分别保留。\n第二行  '+ 'PO-X'.repeat(90),
    '待复核 '+ 'A'.repeat(456)
  ];
  for(const [site,id] of [['orbit',1],['meadow',2]]){
    await run("INSERT INTO crm_customers(id,site,name,company,email,phone,country,note,created) VALUES(?,?,'Alex','Sample Co.',?,'','','',?)",id,site,id+'@example.invalid',day);
    await run("INSERT INTO crm_deals VALUES(?,?,?,?,'Order','won',?,'mail','','','','{}')",id,site,day,id,day);
    await run("INSERT INTO crm_orders VALUES(?,?,?,?,'4825.00','USD','7.2','mail',1,'')",site,id,id===1?'DEMO-004':'ORDER-88'.repeat(10),day);
    for(const [k,note] of notes.entries()){
      await run("INSERT INTO crm_entries(site,deal_id,kind,date,amount,currency,rate,note,removed) VALUES(?,?,'purchase',?,?,'CNY','1',?,?)",site,id,day,k===0?'1060.00':'12500.25',note,k===3?day:'');
    }
  }
  async function inspect(width,mode){
    const cells=p.locator('.op-table td[data-label="备注"]');
    await cells.first().waitFor();await settle();
    if(mode==='finance'&&[1920,390,1024,761,1121].includes(width)){
      const rect=await cells.first().locator('xpath=../../..').boundingBox();
      await p.screenshot({path:require('node:path').join(__dirname,'ledger-'+width+'.png'),
        clip:{x:Math.floor(rect.x),y:Math.max(0,Math.floor(rect.y)-1),width:Math.min(Math.ceil(rect.width),width-rect.x),height:Math.min(Math.ceil(rect.height)+1,460)}});
    }
    const issues=await p.evaluate(()=>{
      const issues=[];
      for(const wrap of document.querySelectorAll('#opReport .op-table')){
        if(wrap.scrollWidth>wrap.clientWidth+1)issues.push(['table',wrap.scrollWidth,wrap.clientWidth]);
        for(const td of wrap.querySelectorAll('td')){
          const box=td.getBoundingClientRect(),walk=document.createTreeWalker(td,NodeFilter.SHOW_TEXT);
          while(walk.nextNode()){
            const range=new Range();range.selectNodeContents(walk.currentNode);
            for(const r of range.getClientRects())if(r.right>box.right+1||r.left<box.left-1||r.bottom>box.bottom+1)issues.push(['text',td.dataset.label,Math.round(r.right-box.right),Math.round(r.left-box.left),Math.round(r.bottom-box.bottom),Math.round(r.width)]);
          }
        }
      }
      if(document.documentElement.scrollWidth>innerWidth+1)issues.push(['page']);
      return issues;
    });
    assert.deepEqual(issues,[],mode+' '+width+': '+JSON.stringify(issues.slice(0,6)));
    if(width<=760)assert.ok(await cells.evaluateAll(all=>all.every(td=>getComputedStyle(td).display==='block')));
    assert.deepEqual((await cells.allTextContents()).sort(),notes.slice(0,mode==='order'?4:3).sort());
  }
  for(const [site,id] of [['orbit',1],['meadow',2]]){
    await resize(1920,1100);await open('/operations?site='+site+'&view=finance');
    for(const w of [1920,1440,1280,1121,1024,850,761,760,390,320]){
      await resize(w,1100);await inspect(w,'finance');
    }
    await open('/operations?site='+site+'&view=orders&deal='+id);
    for(const w of [320,390,800,1280,1920]){await resize(w,1100);await inspect(w,'order');}
    for(const key of ['edit','trash','restore']){
      await p.locator('[data-'+key+']').first().click();
      await p.locator('#opForm #opCancel').click();await p.locator('#opForm').waitFor({state:'detached'});
    }
    console.log('PASS',site,'finance, order details, bin, long notes and order numbers, 320–1920, edit/delete/restore hit targets');
  }
  assert.deepEqual(errors,[]);
};
