import {crypt} from './route.mjs';
import {readSources} from './imap.mjs';

const unavailable=warning=>({files:[],warning});

export async function mailFiles(env,site,id,folder,uid,detailMid,local=false){
  if(typeof uid==='string'&&/^[1-9]\d{0,9}$/.test(uid))uid=Number(uid);
  if(!['orbit','meadow'].includes(site)||typeof id!=='string'||!/^[a-f0-9-]{36}$/.test(id)||
     !['inbox','sent'].includes(folder)||!Number.isInteger(uid)||uid<1||uid>4294967295)
    return unavailable('请重新选择对应品牌的邮箱和邮件。');
  try{
    const lookup=()=>env.MAIL_DB.prepare(
      'SELECT a.id,a.site,a.account,a.provider,a.sealed,a.updated,h.mid,json_extract(a.cursors,?) AS validity '+
      'FROM mail_accounts a JOIN mail_headers h ON h.box=a.id WHERE a.id=? AND a.site=? AND a.enabled=1 AND h.folder=? AND h.uid=?')
      .bind('$.'+folder+'.validity',id,site,folder,uid).first();
    const box=await lookup();
    if(!box?.mid||!box.validity)return unavailable('邮箱已暂停或邮件标识不完整，请同步后重试或查阅原邮箱。');
    const detail=detailMid!==undefined;
    if(detail&&detailMid!==box.mid)return unavailable('邮件标识已变化，请刷新后重试。');
    const [source]=await readSources({provider:box.provider,account:box.account,secret:await crypt(env,box),detail,
      folder,validity:box.validity,filesOnly:true,local,items:[{uid,mid:box.mid}]});
    if(source.raw||source.attachments.length||source.detail){
      const latest=await lookup();
      if(!latest||latest.updated!==box.updated||latest.validity!==box.validity||latest.mid!==box.mid)
        return unavailable('邮箱或邮件已变化，请刷新后重试。');
    }
    if(source.raw)return {raw:source.raw,truncated:source.truncated};
    return {files:source.attachments,warning:source.warning,...(detail&&source.detail?{detail:source.detail}:{})};
  }catch(error){
    if(error?.code==='AUTH')return unavailable('邮箱拒绝登录，请检查邮箱授权状态。');
    if(error?.code==='LIMIT')return unavailable('整封邮件超过 12 MiB 或读取上限，请在原邮箱查看。');
    return unavailable('暂时无法读取附件，请稍后重试或在原邮箱查看。');
  }
}
