import brands from './brands.json' with {type:'json'};
const aliases=Object.entries(brands).flatMap(([key,b])=>[b.host,...b.emailDomains].map(d=>[d.toLowerCase(),key])).sort(([a],[b])=>b.length-a.length);
export function brandOf(domain){
 const host=String(domain||'').toLowerCase();
 return aliases.find(([d])=>host===d||host.endsWith('.'+d))?.[1];
}
export const ownedAddress=value=>!!brandOf(value.split('@').at(-1));
export function mention(subject,website=false){
 const value=subject.normalize('NFKC').toLowerCase();
 const matches=Object.entries(brands).filter(([,b])=>[b.name,b.host].some(label=>{
  const word=label.normalize('NFKC').toLowerCase();
  const i=value.indexOf(word);
  if(i<0||i>0&&/[a-z0-9]/.test(value[i-1]))return false;
  const rest=value.slice(i+word.length);
  return website?/^\s*(website|官网|网站)/.test(rest):!/^[a-z0-9]/.test(rest);
 }));
 return matches.length>1?'ambiguous':matches[0]?.[0];
}
