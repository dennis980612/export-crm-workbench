import layout from '../dashboard/guide-shell.html';
import styles from '../dashboard/guide.css';
import helpJS from '../dashboard/guide.js';
// The build supplies the manual and its matching version history together.
const guide=layout.replace('<!--CLOUD_TOPICS-->',()=>__TD_GUIDE_HTML__);

const files=new Map([
  ['/guide',[guide,'text/html']],
  ['/static/guide.css',[styles,'text/css']], ['/static/guide.js',[helpJS,'text/javascript']],

]);

export function helpAsset(req,path,safe){
  const shot=/^\/static\/guide\/([a-z-]+)\.png$/.exec(path);
  if(!files.has(path)&&!(shot&&guide.includes('src="'+path+'"')))return;
  if(!['GET','HEAD'].includes(req.method))return new Response(null,{status:405,headers:safe});
  if(shot){
    // esbuild bundles only these local screenshots. Decode the requested image on demand.
    const data=req.method==='HEAD'?null:require('../dashboard/guide-images/'+shot[1]+'.png');
    return new Response(data,{headers:{...safe,'Content-Type':'image/png'}});
  }
  const [body,type]=files.get(path);
  return new Response(req.method==='HEAD'?null:body,{headers:{...safe,'Content-Type':type+'; charset=utf-8'}});
}
