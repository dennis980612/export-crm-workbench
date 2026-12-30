const encode=s=>new TextEncoder().encode(s);
export const decode64=data=>Uint8Array.from(atob(data),c=>c.charCodeAt(0));
export const encode64=data=>btoa(String.fromCharCode(...data));
export async function master(env){
  return crypto.subtle.importKey('raw',decode64(env.ARCHIVE_MASTER_V1),'AES-GCM',false,['encrypt','decrypt']);
}
export async function protect(env,name,value){
  const iv=crypto.getRandomValues(new Uint8Array(12));
  const body=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:encode('desk/v1/'+name)},await master(env),encode(value));
  return encode64(new Uint8Array([...iv,...new Uint8Array(body)]));
}
export async function vault(env,name){
  const r=await env.DB.prepare('SELECT sealed FROM desk_vault WHERE purpose=?').bind(name).first();
  if(!r)return '';
  return unseal(env,name,r.sealed);
}
export async function unseal(env,name,sealed){
  const data=decode64(sealed);
  const value=await crypto.subtle.decrypt({name:'AES-GCM',iv:data.subarray(0,12),additionalData:encode('desk/v1/'+name)},await master(env),data.subarray(12));
  return new TextDecoder().decode(value);
}
