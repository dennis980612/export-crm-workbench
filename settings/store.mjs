import brands from '../core/brands.json' with {type:'json'};
const sites=Object.keys(brands);
export function merged(row){
 const revision=row?.revision||0;
 const config=row?JSON.parse(row.settings):{name:'外贸跟单台',profiles:{}};
 return {revision,name:config.name,brands:Object.fromEntries(sites.map(key=>[key,{...brands[key],...config.profiles[key]}])),
  logos:config.logos||[]};
}
export async function loadAppearance(db){
 try{return merged(await db.prepare('SELECT revision,settings FROM workspace_preferences WHERE id=1').first())}
 catch{return merged(null)}
}
