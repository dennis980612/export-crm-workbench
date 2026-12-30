import brands from '../core/brands.json' with {type:'json'};

export const properties=Object.keys(brands);
export const liveSites=properties.filter(id=>brands[id].host&&!brands[id].host.endsWith('.invalid'));
export const gscSites=liveSites.filter(id=>validProperty(brands[id]));
function validProperty({host,gsc}){
  if(typeof gsc!=='string'||!gsc)return false;
  if(gsc.startsWith('sc-domain:'))return gsc==='sc-domain:'+host;
  try{
    const u=new URL(gsc);
    return u.href===gsc&&['https:','http:'].includes(u.protocol)&&!u.port&&!u.username&&!u.password&&!u.search&&!u.hash&&
      (u.hostname===host||u.hostname==='www.'+host);
  }catch{return false;}
}
export function queryURL(site){
  if(!gscSites.includes(site))throw Object.assign(Error('本站未设置有效的 Search Console 资源。'),{gscSafe:true});
  return 'https://searchconsole.googleapis.com/webmasters/v3/sites/'+encodeURIComponent(brands[site].gsc)+'/searchAnalytics/query';
}
export function belongs(key,site){
  if(!/^https?:\/\//i.test(key)||/[\s\\\x00-\x1f]/.test(key))return false;
  try{
    const u=new URL(key),{host,gsc}=brands[site];
    if(!gscSites.includes(site)||u.port||u.username||u.password)return false;
    return gsc.startsWith('sc-domain:')?(u.hostname===host||u.hostname.endsWith('.'+host)):u.href.startsWith(gsc);
  }catch{return false;}
}
