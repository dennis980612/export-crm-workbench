'use strict';
const fs=require('node:fs'),path=require('node:path');
const {createHash}=require('node:crypto');
const root=path.resolve(__dirname,'..');
const digest=value=>createHash('sha256').update(value).digest('hex');
const text=file=>fs.readFileSync(path.join(root,file),'utf8').replace(/\r\n/g,'\n');
const scopes={
  settings:'customize',crm:'crm',register:'triage',business:'followups',operations:'operations',cloudmail:'correspondence',
  assistant:'assistant',models:'models',editor:'content',sync:'content',inventory:'content',presentation:'content',
  reader:'quotes',storage:'storage',development:'campaigns',backups:'backup',gsc:'reports',dashboard:'home',navigation:'home'
};
function topic(file){
  if(/^gsc\/(?:bing|indexnow)/.test(file))return 'bing';
  if(/^development\/(?:prospect|csv|import)/.test(file))return 'prospects';
  if(/^dashboard\/seo/.test(file))return 'reports';
  if(/^dashboard\/guide/.test(file)||file==='core/help.mjs')return 'updates';
  if(/^core\/(?:backup|archive)/.test(file))return 'backup';
  if(/^core\/(?:admin|content|article|source|render)/.test(file))return 'content';
  if(/^crm\/ui\/export/.test(file))return 'export-quote';
  return scopes[file.split('/')[0]]||'home';
}
// Only inputs to the private Worker participate. Independently built public sites,
// fixtures, test output and the release history itself cannot trigger a bump.
function fingerprints(inputs,guide){
  const grouped={};
  for(const file of Object.keys(inputs).sort()){
    if(file.startsWith('node_modules/'))continue;
    const name=file.replaceAll('\\','/');
    const area=topic(name);
    const facet=name.endsWith('.css')?'页面排版':/\.(html|js)$/.test(name)?'页面操作':name.endsWith('.mjs')?'业务逻辑':'内置资源';
    const section=area+':'+facet;
    const data=/\.(?:svg|html|css|m?js|txt|json)$/.test(name)?text(name):fs.readFileSync(path.join(root,name));
    (grouped[section]??=[]).push(name+':'+digest(data));
    if(name.endsWith('.html')){
      for(const [,raw] of data.matchAll(/<button\b[^>]*>([^<>{}]{2,36})<\/button>/g)){
        const label=raw.trim();
        if(label&&!label.includes('__TD_'))grouped[area+':按钮:'+label]=[label];
      }
    }
  }
  for(const [section,id] of guide.matchAll(/<section id="([\w-]+)" [^>]*>[\s\S]*?<\/section>/g))
    grouped[id+':操作说明']=[section];
  return Object.fromEntries(Object.entries(grouped).map(([key,lines])=>[key,digest(lines.join('\n'))]));
}
function nextRelease(previous,hash,inputs,now,notes={}){
  const history=previous.history;
  if(previous.hash===hash)return previous;
  if(!previous.hash)return {hash,inputs,history};
  const changed=[...new Set([...Object.keys(previous.inputs),...Object.keys(inputs)])].filter(k=>inputs[k]!==previous.inputs[k]);
  if(!changed.length)changed.push('updates:运行组件');
  for(const [key,value] of Object.entries(notes)){
    if(!Object.keys(inputs).some(s=>s.split(':')[0]===key)||typeof value!=='string'||!value.trim())throw Error('Invalid manual update: '+key);
  }
  const [major,minor,patch]=history[0].version.split('.').map(Number);
  const version=(previous.bump==='minor'?[major,minor+1,0]:[major,minor,patch+1]).join('.');
  const date=new Date(now+28800000).toISOString().slice(0,10);
  const changes=new Map();
  for(const key of changed){
    const [area,facet='功能',...label]=key.split(':');
    if(!changes.has(area))changes.set(area,[]);
    changes.get(area).push(facet==='按钮'?(key in inputs?'新增':'移除')+'「'+label.join(':')+'」':facet+'更新');
  }
  const automatic=Object.fromEntries([...changes].map(([k,list])=>[k,list.join('，')+'。']));
  return {hash,inputs,history:[{version,date,notes:{...automatic,...notes}},...history]};
}
const escape=s=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
function renderGuide(template,history){
  const titles=new Map([...template.matchAll(/<section id="([\w-]+)" data-title="([^"]+)"/g)].map(m=>[m[1],m[2]]));
  if(!template.includes('<!--TD_HISTORY-->'))throw Error('Missing manual release log');
  const latest=new Map();
  const log=history.map(({version,date,notes})=>{
    if(!/^\d+\.\d+\.\d+$/.test(version)||!/^\d{4}-\d\d-\d\d$/.test(date))throw Error('Invalid release information');
    const items=Object.entries(notes).map(([id,note])=>{
      if(!titles.has(id))throw Error('Missing manual section: '+id);
      if(!latest.has(id))latest.set(id,{version,note});
      const title=id==='updates'?'手册与版本':('<a href="#'+id+'">'+titles.get(id)+'</a>');
      return '<li><strong>'+title+'</strong> '+escape(note)+'</li>';
    });
    return '<h3>v'+version+' · '+date+'</h3><ul>'+items.join('')+'</ul>';
  });
  return template.replace(/<section id="([\w-]+)" [^>]+>\s*<h2>.*?<\/h2>/g,(heading,id)=>{
    if(!latest.has(id)||id==='updates')return heading;
    const {version,note}=latest.get(id);
    return heading+'<p class="chapter-change"><a href="#updates">v'+version+'</a> '+escape(note)+'</p>';
  }).replace('<!--TD_HISTORY-->',()=>log.join('\n'));
}
function save(file,value){
  const name=path.join(root,file),data=JSON.stringify(value,null,2)+'\n';
  if(text(file)===data)return;
  const tmp=name+'.'+process.pid+'.tmp';
  fs.writeFileSync(tmp,data);
  fs.renameSync(tmp,name);
}
function publishBuild(file,inputs){
  const guide=text('dashboard/guide.html');
  const previous=JSON.parse(text('core/releases.json'));
  const parts=fingerprints(inputs,guide);
  const signature=digest(file.text+'\n'+guide);
  const release=nextRelease(previous,signature,parts,Date.now(),previous.next);
  const version=release.history[0].version;
  const html=renderGuide(guide,release.history);
  if(!file.text.includes('__TD_GUIDE_HTML__')||!file.text.includes('__TD_VERSION__')||!file.text.includes('__TD_BUILD_ID__'))
    throw Error('Missing release marker');
  const source=file.text.replace('__TD_GUIDE_HTML__',()=>JSON.stringify(html)).replaceAll('__TD_VERSION__',version);
  const build=digest(source).slice(0,16);
  const output=source.replaceAll('__TD_BUILD_ID__',build);
  if(/__TD_(?:GUIDE_HTML|VERSION|BUILD_ID)__/.test(output))throw Error('Unresolved release marker');
  fs.writeFileSync(path.join(__dirname,'private.deploy.mjs'),output);
  save('core/releases.json',release);
  const pkg=JSON.parse(text('package.json'));
  if(pkg.version!==version)save('package.json',{...pkg,version});
  console.log('Export CRM v'+version+' · '+build);
}
module.exports={nextRelease,renderGuide,publishBuild};
