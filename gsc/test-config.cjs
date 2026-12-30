// In-memory fixtures only. No local deployment configuration is modified on disk.
const brands=require('../core/brands.json');
for(const id of ['orbit','meadow','beacon']){
  const host=id+'.example.org';
  Object.assign(brands[id],{host,article:'/articles/',product:id==='beacon'?'':'/products/',
    gsc:id==='beacon'?'https://'+host+'/':'sc-domain:'+host});
}
module.exports={name:'test-brands',setup(api){
  api.onLoad({filter:/[\\/]core[\\/]brands\.json$/},()=>({loader:'json',contents:JSON.stringify(brands)}));
}};
