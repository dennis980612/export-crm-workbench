// Bind a link to the indexed message, without putting its Message-ID in the URL.
export async function mailAnchor(site,box,folder,uid,mid,date){
  const bytes=new TextEncoder().encode(JSON.stringify([site,box,folder,uid,mid||'',date]));
  const digest=await crypto.subtle.digest('SHA-256',bytes);
  return uid+'.'+Array.from(new Uint8Array(digest),n=>n.toString(16).padStart(2,'0')).join('');
}
