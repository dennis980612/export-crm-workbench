import {validField} from '../crm/csv.mjs';
import {merged} from './store.mjs';
import brands from '../core/brands.json' with {type:'json'};
import page from './index.html';
import script from './app.js';
import style from './style.css';
const sites=Object.keys(brands);
const modules=['operations','crm','mail','development','web','seo','assistant'];
const keys=['logo','icon',...sites];
function valid(ok){if(!ok)throw TypeError('invalid preferences')}
function field(value,length,required=false){
 valid(typeof value==='string'&&value.length<=length&&!/[\x00-\x1f\x7f]/.test(value)&&(!required||value.trim()));
 return value.trim();
}
function clean(payload){
 const {name,profiles,images}=payload;
 const settings={name:field(name,28,true),profiles:{}},pictures={};
 for(const key of keys){
  const img=images[key];
  if(!img)continue;
  valid(typeof img==='string'&&img.length<=380000&&/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+={0,2}$/.test(img));
  const bin=atob(img.split(',')[1]);
  valid(bin.length>30&&bin.slice(12,16)==='IHDR');
  const view=new DataView(Uint8Array.from(bin.slice(16,24),v=>v.charCodeAt(0)).buffer);
  valid([view.getUint32(0),view.getUint32(4)].every(n=>n>0&&n<=512));
  pictures[key]=img;
 }
 for(const site of sites){
  const b=profiles[site];
  valid(/^#[a-f0-9]{6}$/i.test(b.color)&&['USD','EUR','CNY','GBP','CAD','AUD','JPY'].includes(b.currency));
  valid(Array.isArray(b.fields)&&b.fields.length===5&&new Set(b.fields.map(v=>v.trim())).size===5);
  valid(b.fields.every(v=>validField(v.trim())));
  valid(!/^[=@+-]/.test(b.name.trim())&&!sites.some(key=>key!==site&&[key,brands[key].host].includes(b.name.trim().toLowerCase())));
  valid(Array.isArray(b.modules)&&b.modules.length===modules.length&&new Set(b.modules.map(m=>m.id)).size===modules.length);
  settings.profiles[site]={name:field(b.name,80,true),seller:field(b.seller,120),tagline:field(b.tagline,120),
   color:b.color,currency:b.currency,fields:b.fields.map(v=>field(v,32,true)),modules:b.modules.map(m=>{
    valid(modules.includes(m.id)&&typeof m.show==='boolean');
    return {id:m.id,title:field(m.title,20,true),show:m.show};
   })};
 }
 valid(sites.every(k=>!/[<>"'&]/.test(settings.profiles[k].name)));
 valid(new Set(sites.map(k=>settings.profiles[k].name.toLowerCase())).size===sites.length);
 return {settings,images:pictures};
}
const files={'/settings':[page,'text/html'],'/settings-assets/app.js':[script,'text/javascript'],'/settings-assets/style.css':[style,'text/css']};
export async function preferences(req,url,env,safe,bounded){
 const json=(v,status=200)=>Response.json(v,{status,headers:safe});
 const get=['HEAD','GET'].includes(req.method),db=env.DB;
 if(get&&Object.hasOwn(files,url.pathname)){
  const [body,type]=files[url.pathname];
  const headers={...safe,'Content-Type':type+'; charset=utf-8'};
  if(type==='text/html')headers['Content-Security-Policy']+="; img-src 'self' data:";
  return new Response(req.method==='HEAD'?null:body,{headers});
 }
 const file=url.pathname.match(/^\/settings-assets\/(\w+)\.png$/);
 if(file&&get&&keys.includes(file[1])){
  const photo=await db.prepare("SELECT json_extract(images,?) AS img FROM workspace_preferences WHERE id=1 AND revision=?").bind('$.'+file[1],url.searchParams.get('rev')).first();
  if(!photo?.img)return json({error:'图标已更新，请刷新。'},404);
  return new Response(req.method==='HEAD'?null:Uint8Array.from(atob(photo.img.split(',')[1]),s=>s.charCodeAt(0)),{headers:{...safe,'Content-Type':'image/png'}});
 }
 if(url.pathname!=='/api/preferences')return json({error:'未找到。'},404);
 if(req.method==='GET'){
  const row=await db.prepare('SELECT * FROM workspace_preferences WHERE id=1').first();
  return json({...merged(row),images:JSON.parse(row?.images||'{}'),registry:brands});
 }
 if(req.method!=='POST'||req.headers.get('Origin')!==url.origin||req.headers.get('X-ExportCRM')!=='1'||!req.headers.get('content-type')?.startsWith('application/json'))return json({error:'请从工作台保存。'},403);
 let next,rev;
 try{
  const payload=JSON.parse(new TextDecoder().decode(await bounded(req,1900000)));
  rev=payload.revision;
  valid(Number.isSafeInteger(rev)&&rev>=0);
  next=clean(payload);
 }catch{return json({error:'请检查品牌和字段名是否重复、选项格式或图片大小。'},400)}
 if(url.searchParams.get('check')==='1')return json({...next.settings,images:next.images});
 next.settings.logos=Object.keys(next.images);
 const args=[JSON.stringify(next.settings),JSON.stringify(next.images)];
 const result=rev===0?
   await db.prepare('INSERT OR IGNORE INTO workspace_preferences VALUES(1,1,?,?)').bind(...args).run():
   await db.prepare('UPDATE workspace_preferences SET revision=revision+1,settings=?,images=? WHERE id=1 AND revision=?').bind(...args,rev).run();
 return result.meta.changes===1?json({revision:rev+1}):json({error:'已有更新，请重新打开设置后再保存。'},409);
}
