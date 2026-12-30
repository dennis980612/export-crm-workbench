import page from './index.html';
import js from './app.js';
import css from './style.css';
import {answer,chatInput} from './chat.mjs';
import sample from './sample.json';
import {DAY,models,snapshot,infer,refreshAnalytics,refreshPrices} from './meter.mjs';

const files=new Map([['/models',[page,'text/html']],['/model-assets/style.css',[css,'text/css']],['/model-assets/app.js',[js,'text/javascript']]]);
const fields={
  lines:{type:'list',items:'text',max_items:4,instructions:'Copy each physical product row verbatim as text, keeping quantity, currency, unit price and amount on the SAME line. Do not include column titles, account or buyer information. Do not generate missing values or rows.'},
  quantity:{type:'number',decimals:0,instructions:'The printed ordered quantity in pieces from the first product line. Copy only that number.'},
  unit_price:{type:'number',decimals:2,instructions:'The unit price per piece from the first product line, in USD. Do not calculate a total.'}
};
function requireValue(value,message,status=400){
  if(!value)throw Object.assign(Error(message),{publicStatus:status});
}
const conflict='设置已变化，或测试已过期。请刷新页面后重试。';
export const testText=['You assist with business communications. Respond only with the translation. Preserve product references, amounts and dates.','将这句邮件翻译成中文，保留 M12、350 和 53.90。Please quote 350 M12 cables at USD 53.90 each。'];
async function probe(env,model,revision){
  const db=env.MAIL_DB,now=Date.now(),checking=now+120000;
  const text=!!models.find(m=>m.id===model)?.outRate;
  const taken=await db.prepare("UPDATE ai_models SET checking=?1 WHERE model=?2 AND checking<=?3 AND tested<=?3-15000 AND pricing='' "+
    "AND EXISTS (SELECT 1 FROM ai_settings WHERE id=1 AND revision=?4 AND checked_at>?3-604800000)").bind(checking,model,now,revision).run();
  requireValue(taken.meta.changes,'当前不可测试。请刷新查看免费政策和模型状态，重复测试请间隔 15 秒。',409);
  let issue='';
  try{
    for(const pdf of text?[false]:[false,true]){
      const file=pdf?{content_type:'application/pdf',base64:sample.pdf}:{content_type:'image/png',base64:sample.png};
      const input=text?chatInput(model,...testText,500):{[pdf?'documents':'images']:[file],fields};
      const r=await infer(env,input,{model,checking,text});
      if(r.limit||r.offline){
        await db.prepare('UPDATE ai_models SET checking=0 WHERE model=? AND checking=?').bind(model,checking).run();
        requireValue(false,r.offline?'无法核实账号额度，未调用模型。':'95% 保护线已生效或额度不足以完成测试。',429);
      }
      if(r.stopped){issue='模型不可用或需要付费权限。';break;}
      if(text){
        const msg=answer(r.result);
        if(!/M12/i.test(msg)||!/\b350\b/.test(msg)||!/53\.90/.test(msg)||!/[\u4e00-\u9fff]/.test(msg))issue='翻译未保留型号、数量和单价。';
        break;
      }
      const a=r.result?.answers;
      if(r.result?.truncated||!Array.isArray(a?.lines?.value)||a.lines.valid===false||
        !a.lines.value.some(s=>typeof s==='string'&&/M12[- ]?X/i.test(s))||
        a.quantity?.value!==350||a.unit_price?.value!==53.9){
        issue=(pdf?'扫描 PDF':'图片')+'的型号、数量或单价未通过核对。';break;
      }
    }
  }catch(e){if(e.publicStatus===429)throw e;issue='测试连接失败，请稍后重试。';}
  const tested=Date.now();
  const result=await db.prepare("UPDATE ai_models SET checking=0,tested=?1,valid_until=?2,issue=?3,"+
    "blocked=CASE WHEN ?3='' THEN '' ELSE blocked END WHERE model=?4 AND checking=?5").bind(tested,issue?0:tested+DAY,issue,model,checking).run();
  requireValue(result.meta.changes,conflict,409);
  requireValue(!issue,issue,409);
  return text?'模拟邮件翻译通过，型号、数量、单价均一致。':'已通过模拟图片和扫描 PDF 测试，型号、数量、单价均一致。';
}
async function manage(env,body){
  const {op,model,revision,group='ocr'}=body||{};
  requireValue(Number.isSafeInteger(revision)&&['ocr','chat'].includes(group)&&['test','switch','pause','resume'].includes(op),'操作无效。');
  const named=op==='test'||op==='switch',text=group==='chat';
  requireValue(named?models.some(m=>m.id===model&&!!m.outRate===text):model===undefined,'请选择对应功能的模型。');
  const db=env.MAIL_DB;
  if(op==='pause'){
    if(text){
      const res=await db.batch([
        db.prepare('UPDATE ai_policy SET chat_paused=1 WHERE id=1 AND chat_paused=0 AND EXISTS(SELECT 1 FROM ai_settings WHERE id=1 AND revision=?)').bind(revision),
        db.prepare('UPDATE ai_settings SET revision=revision+1 WHERE id=1 AND revision=? AND changes()=1').bind(revision)]);
      requireValue(res[0].meta.changes&&res[1].meta.changes,conflict,409);
    }else{
      const changed=await db.prepare('UPDATE ai_settings SET paused=1,revision=revision+1 WHERE id=1 AND revision=? AND paused=0').bind(revision).run();
      requireValue(changed.meta.changes,conflict,409);
    }
    return text?'已暂停文字模型。本地业务查询仍可使用。':'已暂停新的附件识别，已提交的任务仍会完成。';
  }
  requireValue(env.AI,'当前缺少 Workers AI 绑定。',503);
  await Promise.all([refreshPrices(db,21600000),refreshAnalytics(env)]);
  if(op==='test')return probe(env,model,revision);
  const valid=" AND EXISTS(SELECT 1 FROM ai_models m WHERE m.pricing='' AND m.blocked='' AND m.issue='' "+
    "AND m.valid_until>unixepoch()*1000 AND m.checking=0 AND m.model=";
  const fresh=" AND checked_at>unixepoch()*1000-604800000";
  if(text){
    const where=' WHERE id=1 AND EXISTS(SELECT 1 FROM ai_settings WHERE id=1 AND revision=?1'+fresh+')';
    const result=await db.batch([
      op==='switch'?db.prepare('UPDATE ai_policy SET chat=?2'+where+' AND chat<>?2'+valid+'?2)').bind(revision,model):
        db.prepare('UPDATE ai_policy SET chat_paused=0'+where+' AND chat_paused=1'+valid+'ai_policy.chat)').bind(revision),
      db.prepare('UPDATE ai_settings SET revision=revision+1 WHERE id=1 AND revision=? AND changes()=1').bind(revision)]);
    requireValue(result[0].meta.changes&&result[1].meta.changes,conflict,409);
  }else{
    const change=op==='switch'?
      db.prepare('UPDATE ai_settings SET active=?2,revision=revision+1 WHERE id=1 AND revision=?1 AND active<>?2'+fresh+valid+'?2)').bind(revision,model):
      db.prepare('UPDATE ai_settings SET paused=0,revision=revision+1 WHERE id=1 AND revision=? AND paused=1'+fresh+valid+'ai_settings.active)').bind(revision);
    requireValue((await change.run()).meta.changes,conflict,409);
  }
  return op==='switch'?'已切换模型，保留原有数据和用量。':text?'已恢复文字模型。':'已恢复自动识别，待处理任务将按计划继续。';
}
export async function modelRoute(req,url,env,safe,bounded){
  const asset=files.get(url.pathname);
  if(asset){
    if(!['GET','HEAD'].includes(req.method))return new Response(null,{status:405,headers:safe});
    return new Response(req.method==='HEAD'?null:asset[0],{headers:{...safe,'Content-Type':asset[1]+'; charset=utf-8'}});
  }
  if(url.pathname!=='/api/models')return null;
  const reply=(body,status=200)=>Response.json(body,{status,headers:safe});
  try{
    requireValue(!url.search,'模型设置为全局设置。');
    let message='';
    if(req.method==='GET')await Promise.all([refreshAnalytics(env),refreshPrices(env.MAIL_DB)]);
    else{
      requireValue(req.method==='POST','不支持该操作。',405);
      requireValue(req.headers.get('origin')===url.origin&&req.headers.get('x-exportcrm')==='1','请在工作台内操作。',403);
      requireValue(req.headers.get('content-type')?.split(';')[0]==='application/json','请选择正确的操作。');
      let body;
      try{body=JSON.parse(new TextDecoder().decode(await bounded(req,1024)));}
      catch{requireValue(false,'请求格式不正确。');}
      message=await manage(env,body);
    }
    return reply(await snapshot(env,message));
  }catch(err){
    return err.publicStatus?reply({error:err.message},err.publicStatus):reply({error:'模型管理暂时不可用，请刷新后核对。'},503);
  }
}
