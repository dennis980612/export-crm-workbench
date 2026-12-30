async function refresh() {
  if ($('reload').disabled||document.querySelector('dialog[open]')) return;
  const first=!state;
  try {
    notice('正在读取云端记录…');
    const left=$('lanes').scrollLeft;
    await load();
    if (!first) {
      const missing=!!current&&!state[view].some(row=>row.id===selected);
      if(missing)selected=null;
      render();
      await directoryPanel.refresh();
      $('lanes').scrollLeft=left;
      notice(missing?'原记录已不在当前列表，请核对后重新选择。':'已刷新云端记录。',missing);
      return;
    }
    const id=params.get('deal');
    if(params.has('quote')){
      const target=Number(params.get('quote'));
      if(String(target)===params.get('quote')&&Number.isSafeInteger(target)&&state.quotes.some(q=>q.site===site&&q.id===target)){
        switchTo('quotes',target);
        notice('');
        if(params.get('panel')==='images')$('openQuoteImages')?.click();
      }else {switchTo('quotes',null);notice('当前品牌下没有该报价版本。请核对选择。',true);}
    } else if (params.has('customer')) {
      const target=Number(params.get('customer'));
      if(String(target)===params.get('customer')&&customers.has(target)&&!customers.get(target).archived){
        switchTo('customers',target);
        notice('');
        if(params.get('remind')==='1')openFollow('customer',customers.get(target));
      }
      else {switchTo('customers',null);notice('此品牌下没有该客户，请核对站点。',true);}
    } else if (params.has('mail')) {
      const mailId=params.get('mail');
      const linked=state.emails.find(m=>String(m.id)===mailId);
      const target=linked&&deals.has(linked.deal_id)?linked.deal_id:null;
      switchTo('deals',target);
      notice(target?'已打开该邮件关联的询盘，邮件索引以最近同步为准。':'请在客户登记表核对邮件需求，再选择关联已有询盘或新建询盘。');
    } else if (id!==null&&(!/^[1-9]\d*$/.test(id)||!Number.isSafeInteger(+id)||!deals.has(+id))) {
      switchTo('deals',null);
      notice('当前品牌下未找到该询盘，请核对品牌和编号。',true);
    } else {
      switchTo(initialView(),id===null?undefined:+id);
      const tools={read:'readPrices',history:'pastQuotes',prices:'openPriceBook',alerts:'dueQuotes',import:'openImport',suppliers:'supplierList'};
      const tool=params.get('tool');
      notice('');
      if(id&&params.get('panel')==='images')$('openQuoteImages')?.click();
      else if(id&&params.get('remind')==='1')openFollow('deal',deals.get(+id));
      else if(Object.hasOwn(tools,tool)&&!document.querySelector('dialog[open]'))$(tools[tool]).click();
    }
  } catch(err) {notice(err.message,true);}
}
$('reload').onclick=refresh;
window.addEventListener('pageshow',event=>{if (event.persisted)refresh();});
window.addEventListener('beforeunload',event=>{
  if ($('editor').open||$('importer').open) {
    event.preventDefault();
    event.returnValue=true;
  }
});
if (params.has('site')&&params.get('site')!==site) {
  $('site').selectedIndex=-1;
  $('reload').disabled=true;
  notice('请选择 Orbit 或 Meadow。Beacon 未接入客户管理。',true);
} else refresh();
