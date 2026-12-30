// Synthetic upload through the register handler. Block all network and CRM writes.
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),es=require('esbuild');
const {Miniflare}=require('miniflare');
const sample=JSON.parse(fs.readFileSync(path.join(__dirname,'../models/sample.json'),'utf8'));
const src=String.raw`
import {register} from './route.mjs';
import {seen} from '../models/meter.mjs';
export default { async fetch(req,env){
 if(new URL(req.url).pathname==='/count')return Response.json(seen.length);
 const bounded=async(r,max)=>{const b=new Uint8Array(await r.arrayBuffer());if(b.length>max)throw RangeError();return b;};
 return register(req,new URL(req.url),env,{},bounded);
}};
`;
const meter=String.raw`
export const seen=[],canRun='0';
export async function infer(env,input,auth){
  if(!auth.manual||input.documents?.length+input.images?.length>1)throw Error('mode');
  seen.push(input.fields);
  const key=Object.keys(input.fields)[0];
  if(key==='card')return {result:{answers:{card:{value:['Name: Person','email: person@buyer.invalid','IBAN: 12345678']}}}};
  if(key==='drawing')return {result:{answers:{drawing:{value:['Material: Brass','Rev B']}}}};
  return {result:{answers:{offers:{value:['M12-X | 350 pcs | USD | 30.85']}}}};
}`;
(async()=>{
 const {outputFiles}=await es.build({stdin:{contents:src,resolveDir:__dirname},format:'esm',bundle:true,write:false,
  loader:{'.js':'text','.html':'text','.css':'text'},plugins:[{name:'isolated',setup(api){
    api.onResolve({filter:/models\/meter\.mjs$/},()=>({path:'meter',namespace:'stub'}));
    api.onResolve({filter:/cloudmail\/(imap|route)\.mjs$/},()=>({path:'mail',namespace:'stub'}));
    api.onLoad({filter:/.*/,namespace:'stub'},({path})=>({contents:path==='meter'?meter:'export function readSources(){throw Error()} export function crypt(){throw Error()}'}));
  }}]});
 const mf=new Miniflare({host:'127.0.0.1',port:0,modules:true,script:outputFiles[0].text,compatibilityDate:'2026-01-10',outboundService:()=>{throw Error('network')}});
 try{
   const base='https://offline.invalid';
   async function call(mode,type,body,status=200,site='orbit',origin=base){
     const r=await mf.dispatchFetch(base+'/api/register/extract?site='+site,{method:'POST',headers:{'content-type':type,'x-document-type':mode,'x-exportcrm':'1',Origin:origin},body});
     const v=await r.json();assert.equal(r.status,status,JSON.stringify(v));if(status===200)assert.equal(v.site,site);return v.result;
   }
   const pdf=Buffer.from(sample.pdf,'base64'),png=Buffer.from(sample.png,'base64');
   await call('card','image/png',pdf,400);
   await call('card','application/pdf',pdf,403,'orbit','https://elsewhere.invalid');
   await call('card','application/pdf',pdf,400,'beacon');
   await call('other','image/png',png,400);
   await call('card','image/png',Buffer.alloc(4194305),400);
   await call('card','text/csv',Buffer.from('a,b,c'),400);
   const a=await call('card','image/png',png);
   assert.deepEqual(a.card,{name:'Person',email:'person@buyer.invalid'});
   const d=await call('drawing','application/pdf',pdf,200,'meadow');
   assert.deepEqual(d.drawing,[['material','Brass'],['revision','B']]);
   const q=await call('supplier','application/pdf',pdf);
   assert.equal(q.offers[0].model,'M12-X');
   const table=await call('supplier','text/csv',Buffer.from('Model,Qty,Unit Price (USD)\nM12-X,350 pcs,30.85'));
   assert.deepEqual(table.offers,q.offers);
   assert.equal(await (await mf.dispatchFetch(base+'/count')).json(),3);
   console.log('PASS authenticated-scope upload, origin, MIME, size, card and drawing extraction, CSV without model budget, no CRM writes');
 }finally{await mf.dispose()}
})().catch(e=>{console.error(e.stack.slice(0,800));process.exitCode=1});
