// Keep the PDF renderer and mail handoff off the customer-list loading path.
let exportTools;
async function loadQuoteExport(row,button,draft){
  if(button.disabled)return;
  button.disabled=true;
  if(!exportTools){
    exportTools=new Promise((resolve,reject)=>{
      const script=document.createElement('script');
      script.src='/crm-assets/quote-export.js';
      script.onload=()=>typeof verifyQuoteExport==='function'?resolve():reject();
      script.onerror=reject;
      document.head.append(script);
    });
  }
  try{await exportTools;}
  catch{
    exportTools=null;
    if(button.isConnected){
      const message='无法加载报价工具，请检查登录和网络后重试。';
      if(draft)report('problem',Error(message));else notice(message,true);
    }
    return;
  }finally{button.disabled=false;}
  if(button.isConnected)return verifyQuoteExport(row,button,draft);
}
function exportSavedQuote(row,button){return loadQuoteExport(row,button,false);}
function exportDraftQuote(deal,button){return loadQuoteExport(deal,button,true);}
