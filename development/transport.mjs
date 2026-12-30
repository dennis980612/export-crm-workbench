import {connect} from 'cloudflare:sockets';
import {headerAddresses} from './common.mjs';

// Fixed provider endpoints, implicit TLS, one message per connection. No relaying
// of remote protocol messages to the UI, no logging of credentials or mail bodies.
const hosts={
  tencent:['imap.exmail.qq.com','smtp.exmail.qq.com','Sent Messages'],
  aliyun:['imap.qiye.aliyun.com','smtp.qiye.aliyun.com','&XfJT0ZAB-'],
  gmail:['imap.gmail.com','smtp.gmail.com','[Gmail]/Sent Mail']
};
const utf8=new TextEncoder();
const quote=v=>'"'+v.replace(/["\\]/g,'\\$&')+'"';
function requireOK(ok){
  if(!ok)throw Error('Mail protocol error');
}
async function session(hostname,port,run){
  const socket=connect({hostname,port},{secureTransport:'on'});
  socket.closed.catch(()=>{});
  let timer,closed=false;
  try{
    const read=socket.readable.getReader(),write=socket.writable.getWriter(),decoder=new TextDecoder();
    let pending='',size=0;
    async function line(){
      while(!pending.includes('\r\n')){
        const {value,done}=await read.read();
        requireOK(!done&&(size+=value.length)<262144);
        pending+=decoder.decode(value,{stream:true});
      }
      const end=pending.indexOf('\r\n'),s=pending.slice(0,end);
      pending=pending.slice(end+2);
      return s;
    }
    function send(s){
      requireOK(!closed);
      return write.write(utf8.encode(s+'\r\n'));
    }
    const work=async()=>{await socket.opened;return run(line,send);};
    return await Promise.race([work(),new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('Mail timeout')),20000);})]);
  }finally{
    closed=true;clearTimeout(timer);
    try{socket.close().catch(()=>{});}catch{}
  }
}

export async function priorContact(box,secret,person){
  const [imap,,sent]=hosts[box.provider];
  requireOK(/^[ -~]{1,256}$/.test(secret));
  return session(imap,993,async(line,send)=>{
    let serial=0;
    async function command(command,search=false,requested){
      const tag='D'+(++serial);
      await send(tag+' '+command);
      let hit;
      for(;;){
        const s=await line();
        if(s.startsWith(tag+' ')){
          requireOK(/^OK\b/i.test(s.slice(tag.length+1))&&(!search||hit!==undefined));
          if(requested)requireOK(!requested.size);
          return hit;
        }
        // IMAP SEARCH matches substrings. Read only the matching address headers
        // without changing flags, and pause on missing UIDs or incomplete responses.
        if(requested&&/^\* \d+ FETCH /i.test(s)){
          const count=s.match(/\{(\d+)\}$/);
          requireOK(count&&+count[1]<=32768&&/\bBODY\[HEADER\.FIELDS /i.test(s));
          let value='',size=0;
          while(size<+count[1]){
            const entry=await line()+'\r\n';
            value+=entry;size+=utf8.encode(entry).length;
          }
          const tail=await line(),uid=(s+' '+tail).match(/\bUID (\d+)\b/i);
          requireOK(size===+count[1]&&uid&&requested.delete(uid[1])&&tail.endsWith(')'));
          const addresses=headerAddresses(value.replace(/\r\n[ \t]+/g,' '));
          requireOK(addresses.some(a=>a.includes(person.email)));
          if(addresses.includes(person.email))hit=true;
          continue;
        }
        requireOK(s.startsWith('* ')&&!/^\* BYE/i.test(s)&&!/\{\d+\}$/.test(s));
        if(/^\* SEARCH\b/i.test(s)){
          requireOK(hit===undefined&&/^\* SEARCH(?: [1-9]\d*)*\s*$/i.test(s));
          hit=s.trim().split(/\s+/).slice(2);
        }
      }
    }
    async function matches(query,fields){
      const ids=await command('UID SEARCH '+query,true);
      if(!ids.length)return false;
      return command('UID FETCH '+ids.join(',')+' (UID BODY.PEEK[HEADER.FIELDS ('+fields+')])',false,new Set(ids));
    }
    requireOK(/^\* OK\b/i.test(await line()));
    await command('LOGIN '+quote(box.account)+' '+quote(secret));
    await command('EXAMINE "INBOX"');
    const address=quote(person.email),mid=person.parent_mid&&quote(person.parent_mid);
    if(await matches('OR FROM '+address+' OR HEADER "Reply-To" '+address+' HEADER "X-Failed-Recipients" '+address,'FROM REPLY-TO X-FAILED-RECIPIENTS'))return true;
    if(mid&&(await command('UID SEARCH OR HEADER "In-Reply-To" '+mid+' HEADER "References" '+mid,true)).length)return true;
    await command('EXAMINE '+quote(sent));
    return matches('OR TO '+address+' CC '+address+(mid?' NOT HEADER "Message-ID" '+mid:''),'TO CC');
  });
}
function encoded(text){
  const bytes=utf8.encode(text);
  let result='';
  for(let i=0;i<bytes.length;i+=57)result+=btoa(String.fromCharCode(...bytes.subarray(i,i+57)))+'\r\n';
  return result;
}
export function subject(text){
  const parts=[];
  let part='';
  for(const c of text){
    if(utf8.encode(part+c).length>42){parts.push(part);part='';}
    part+=c;
  }
  parts.push(part);
  return parts.map(s=>'=?UTF-8?B?'+encoded(s).trim()+'?=').join('\r\n ');
}
export function smtpSession(provider,run){
  requireOK(Object.hasOwn(hosts,provider));
  return session(hosts[provider][1],465,run);
}
export async function submit(box,secret,person,email,authorize){
  return smtpSession(box.provider,async(line,send)=>{
    async function status(...codes){
      for(;;){
        const match=(await line()).match(/^(\d{3})([- ])/);
        requireOK(match&&codes.includes(+match[1]));
        if(match[2]===' ')return;
      }
    }
    await status(220);
    await send('EHLO '+box.account.split('@')[1]);await status(250);
    await send('AUTH LOGIN');await status(334);
    await send(btoa(box.account));await status(334);
    await send(btoa(secret));await status(235);
    await send('MAIL FROM:<'+box.account+'>');await status(250);
    await send('RCPT TO:<'+person.email+'>');await status(250,251);
    const fields=['From: '+box.account,'To: '+person.email,'Date: '+new Date().toUTCString(),
      'Message-ID: '+person.mid,'Subject: '+subject(email.subject),
      'List-Unsubscribe: <mailto:'+box.account+'?subject=Unsubscribe>',
      'MIME-Version: 1.0','Content-Type: text/plain; charset=utf-8','Content-Transfer-Encoding: base64'];
    if(person.parent_mid)fields.push('In-Reply-To: '+person.parent_mid,'References: '+person.parent_mid);
    const message=fields.join('\r\n')+'\r\n\r\n'+encoded(email.body.replace(/\r\n?|\n/g,'\r\n'))+'.';
    await send('DATA');await status(354);
    if(!await authorize())return false;
    await send(message);await status(250);
    return true;
  });
}
