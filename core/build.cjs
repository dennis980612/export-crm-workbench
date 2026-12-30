const path=require("node:path");
const esbuild=require('esbuild');
const fs=require('node:fs');
const {publishBuild}=require('./release.cjs');
require('../crm/ui/assemble.cjs');
const clientScripts=/[\\/](navigation[\\/]all|(settings|editor|backups|ui|cloudmail|register|business|storage|models|assistant)[\\/]app|sync[\\/]ui|ui[\\/](export|export-data|export-bridge|quote-pdf)|cloudmail[\\/](compose|mail-crm)|gsc[\\/](app|home)|(development|dashboard)[\\/](app|seo|campaigns|prospects|guide))\.js$/;
async function clientAsset({path:file}){
 let source=await fs.promises.readFile(file,'utf8');
 if(/[\\/]navigation[\\/]all\.js$/.test(file)){
   const icons=await fs.promises.readFile(path.join(path.dirname(file),'icons.json'),'utf8');
   source=source.replace('/*TD_ICONS*/{}',()=>icons);
 }
 const js=file.endsWith('.js');
 // HTMLRewriter stamps HTML. Also stamp lazy client assets, never API or business URLs.
 if(js)source=source.replace(/(['"])(\/(?:cloud-mail|crm)-assets\/[\w-]+\.(?:js|css))\1/g,'$1$2?v=__TD_BUILD_ID__$1');
 const {code}=await esbuild.transform(source,{loader:js?'js':'css',target:'es2022',minifyWhitespace:true,minifySyntax:true,
   minifyIdentifiers:js,legalComments:'inline',charset:'utf8',sourcefile:file});
 return {contents:code,loader:'text'};
}
async function build(part){
 const options={entryPoints:[path.join(__dirname,part+'.mjs')],bundle:true,minify:true,format:'esm',platform:'browser',charset:'ascii',target:'es2022',external:['cloudflare:workers','cloudflare:sockets'],outfile:path.join(__dirname,part+'.deploy.mjs'),loader:{'.html':'text','.css':'text','.svg':'text','.ico':'binary','.txt':'text'}};
 if(part==='private')options.loader['.png']='binary';
 if(part==='private')options.plugins=[{name:'client-assets',setup(api){
   api.onLoad({filter:/[\\/](operations[\\/]app|reader[\\/]local)\.js$/},async ({path:file})=>{
     const bundle=await esbuild.build({entryPoints:[file],platform:'browser',target:'es2022',
       bundle:true,write:false,minify:true,format:'esm',charset:'utf8'});
     return {contents:bundle.outputFiles[0].text,loader:'text'};
   });
   api.onLoad({filter:/[\\/]cloudmail[\\/]read\.js$/},clientAsset);
   api.onLoad({filter:/[\\/]cloudmail[\\/](mail-decode|pdf-view)\.js$/},async ({path:file})=>{
     const worker=await esbuild.build({entryPoints:[file],platform:'browser',target:'es2022',
       bundle:true,write:false,minify:true,format:file.endsWith('pdf-view.js')?'esm':'iife'});
     return {contents:worker.outputFiles[0].text,loader:'text'};
   });
   api.onLoad({filter:clientScripts},clientAsset);
   api.onLoad({filter:/\.css$/},clientAsset);
 }}];
 return esbuild.build({...options,absWorkingDir:path.resolve(__dirname,'..'),metafile:part==='private',write:false});
}
async function main(){
 await import('./common.mjs');
 const [desk,site]=await Promise.all([build('private'),process.argv.includes('--private')?null:build('public')]);
 if(site)fs.writeFileSync(site.outputFiles[0].path,site.outputFiles[0].contents);
 publishBuild(desk.outputFiles[0],desk.metafile.inputs);
}
main().catch(e=>{console.error(e);process.exitCode=1});
