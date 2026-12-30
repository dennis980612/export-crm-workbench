// Build the private CRM from its own UI and shared browser-side modules.
const fs=require('node:fs'),path=require('node:path');
const read=file=>fs.readFileSync(path.resolve(__dirname,file),'utf8').replace(/\r\n/g,'\n');
function include(text,marker,file){
  if(text.split(marker).length!==2)throw Error('Missing or duplicate '+marker);
  return text.replace(marker,()=>read(file));
}
function write(file,source){
  const target=path.join(__dirname,file);
  if(process.argv.includes('--check')){
    if(read(file)!==source)throw Error('Rebuild required: '+file);
  }else if(!fs.existsSync(target)||fs.readFileSync(target,'utf8')!==source)fs.writeFileSync(target,source);
}

let page=include(read('workspace.html'),'<!-- @register -->','../../register/index.html');
page=include(page,'<!-- @reminders -->','reminders.html');
write('index.html',include(page,'<!-- @quote-history -->','../../reader/history.html'));

const orderUI=[read('../../operations/math.mjs'),read('../../operations/forms.js').replace(/^import .*?;\n/,''),read('orders.js')]
  .join('\n').replaceAll('export ','');
const mime=read('../../cloudmail/mime.mjs');
const start=mime.indexOf('export function dimensions'),end=mime.indexOf('export function ocrFile',start);
if(start<0||end<=start)throw Error('Missing image dimensions helper');
write('app.js',[
  include(read('workspace.js'),'/* @cloud-api */','cloud.js'),
  'const orderPanel=(()=>{\n'+orderUI+'\nreturn {index,customer,inquiry,number};})();',
  ...['participants.js','relationships.js','../../register/app.js','register.js','reminders.js','start.js'].map(read),
  include(read('quote-tools.js'),'<!-- @book-fx -->','book-fx.html'),
  read('../../reader/history.js'),read('../exchange.mjs').replaceAll('export ',''),
  read('suppliers.js'),read('profit.js'),read('quote-images.js'),
  mime.slice(start,end).replaceAll('export ',''),read('quote-compress.js'),read('export-loader.js')
].join('\n'));
write('style.css',['../../navigation/base.css','workspace.css','cloud.css','participants.css','reminders.css','../../operations/forms.css','orders.css',
  'profit.css','quote-tools.css','suppliers.css','quote-images.css','quote-compress.css','export.css'].map(read).join('\n'));
