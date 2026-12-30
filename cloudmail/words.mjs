export function decodeWords(text){
  return text.replace(/\?=[ \t]+(?==\?)/g,'?=')
    .replace(/=\?([^\s?]{1,40})\?([qb])\?([^?\r\n]{1,2048})\?=/gi,(word,charset,format,data)=>{
      try{
        const raw=format.toUpperCase()==='B'?atob(data):
          data.replaceAll('_',' ').replace(/=([0-9a-f]{2})/gi,(_,hex)=>String.fromCharCode(parseInt(hex,16)));
        return new TextDecoder(charset).decode(Uint8Array.from(raw,c=>c.charCodeAt(0)));
      }catch{return word;}
    }).replace(/[\x00-\x1f\x7f-\x9f\u202a-\u202e\u2066-\u2069]/g,' ').trim();
}
