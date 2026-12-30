// Build-time only. Extract an allowlist from pinned npm archives. No install scripts or CDN at runtime.
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {writeFileSync,mkdirSync,existsSync} from 'node:fs';
const out=new URL('../reader-assets/',import.meta.url);
mkdirSync(out,{recursive:true});
const archives=[
 ['pdfjs-dist','4.10.38','/Y3fcFrXEAsMjJXeL9J8+ZG9U01LbuWaYypvDW2ycW1jL269L3js3DVBjDJ0Up9Np1uqDXsDrRihHANhZOlwdQ==',
  {'pdf.mjs':'build/pdf.min.mjs','pdf.worker.mjs':'build/pdf.worker.min.mjs'}],
 ['tesseract.js','6.0.1','/sPvMvrCtgxnNRCjbTYbr7BRu0yfWDsMZQ2a/T5aN/L1t8wUQN6tTWv6p6FwzpoEBA0jrN2UD2SX4QQFRdoDbA==',
  {'tesseract.min.js':'dist/tesseract.min.js','worker.min.js':'dist/worker.min.js'}],
 ['tesseract.js-core','6.0.0','1Qncm/9oKM7xgrQXZXNB+NRh19qiXGhxlrR8EwFbK5SaUbPZnS5OMtP/ghtqfd23hsr1ZvZbZjeuAGcMxd/ooA==',
  {'tesseract-core-lstm.wasm.js':'tesseract-core-lstm.wasm.js'}],
 ['@tesseract.js-data/eng','1.0.0','mbTumm6KQPUHyzTPQaF3ObXYnx0SqqfV2nabqFVQBwD6Kl7PhGSLSzOlfFTWy0P3BjghaSKA2W9GB19Jk+ZcTg==',
  {'eng.traineddata.gz':'4.0.0_best_int/eng.traineddata.gz'}],
 ['@tesseract.js-data/chi_sim','1.0.0','iuErURkPbECDUazgsLn/r3c+tU2y5o5S/w14d0A/YiagfsjYyZKgTo75RUpsGJ311qtu0dIX4hqnXAAjmqf2CA==',
  {'chi_sim.traineddata.gz':'4.0.0_best_int/chi_sim.traineddata.gz'}]
];
async function prepare([pkg,version,checksum,items]){
 const name=pkg.split('/').at(-1);
 if(process.argv.includes('--missing')&&Object.keys(items).every(p=>existsSync(new URL(p,out))))return;
 const url='https://registry.npmjs.org/'+pkg+'/-/'+name+'-'+version+'.tgz';
 let input;
 for(let i=0;i<5&&!input;i++)try{
  const r=await fetch(url,{redirect:'error',signal:AbortSignal.timeout(60000)});
  if(!r.ok)throw Error(String(r.status));input=Buffer.from(await r.arrayBuffer());
 }catch(e){if(i===4)throw e;}
 if(createHash('sha512').update(input).digest('base64')!==checksum)throw Error('Integrity failure: '+pkg);
 const tar=(...args)=>execFileSync('tar',args,{input,maxBuffer:32*1024*1024,windowsHide:true});
 const list=tar('-tzf','-').toString().split(/\r?\n/).map(p=>p.replace(/^package\//,''));
 for(const license of list.filter(p=>/^(?:license|notice)(?:\.md|\.txt)?$|^dist\/(?:worker|tesseract)\.min\.js\.LICENSE\.txt$/i.test(p)))
  items[name+'-'+license.split('/').at(-1)+'.txt']=license;
 for(const [file,source] of Object.entries(items)){
  if(!list.includes(source))throw Error('Missing '+source+' in '+pkg);
  const data=tar('-xOzf','-','package/'+source);
  writeFileSync(new URL(file,out),data);console.log(file,data.length);
 }
}
await Promise.all(archives.map(entry=>prepare(entry).catch(e=>{console.error(entry[0],e.message,e.cause?.code);process.exitCode=1;})));
