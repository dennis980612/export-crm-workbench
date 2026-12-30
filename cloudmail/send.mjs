import {smtpSession,subject} from '../development/transport.mjs';

class SendError extends Error {
  constructor(code){super(code);this.code=code;}
}
export const validRecipient=v=>typeof v==='string'&&v.length<=254&&!v.startsWith('.')&&!v.includes('..')&&!v.includes('.@')&&
  /^[a-z0-9!#$%&'*+/=?^_\x60{|}~.-]{1,64}@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/i.test(v);
export const validMessageId=v=>typeof v==='string'&&v.length<=500&&/^<[!-;=?A-~]+@[!-;=?A-~]+>$/.test(v);
function checkMail(ok){
  if(!ok)throw new SendError('INVALID');
}
function validate(box,secret,{to,cc,bcc,subject,body,mid,parent,files}){
  checkMail(validRecipient(box.account)&&['tencent','aliyun','gmail'].includes(box.provider)&&
    typeof secret==='string'&&/^[ -~]{1,256}$/.test(secret));
  checkMail([to,cc,bcc].every(Array.isArray)&&to.length&&to.length+cc.length+bcc.length<=20);
  const recipients=[...to,...cc,...bcc];
  checkMail(recipients.every(validRecipient)&&new Set(recipients.map(a=>a.toLowerCase())).size===recipients.length);
  checkMail(typeof subject==='string'&&subject.trim()&&subject.length<=200&&!/[\x00-\x1f\x7f]/.test(subject)&&
    typeof body==='string'&&body.length<=30000&&validMessageId(mid)&&(parent===''||validMessageId(parent))&&
    Array.isArray(files)&&files.length<=10&&(body.trim()||files.length));
  let total=0;
  for(const file of files){
    checkMail(typeof file?.name==='string'&&file.name.trim()&&file.name.length<=200&&
      !/[/\\\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/.test(file.name)&&
      file.bytes instanceof Uint8Array&&file.bytes.length&&(total+=file.bytes.length)<=8*1024*1024);
  }
  return recipients;
}

// RFC 2231 continuations. Keep each Unicode code point in a single segment.
function disposition(name){
  const segments=[];
  let current='';
  for(const c of name){
    const escaped=encodeURIComponent(c).replace(/['()*!]/g,v=>'%'+v.charCodeAt(0).toString(16));
    if(current.length+escaped.length>150){segments.push(current);current='';}
    current+=escaped;
  }
  segments.push(current);
  return 'Content-Disposition: attachment;\r\n '+segments.map((part,i)=>
    'filename*'+(segments.length>1?i+'*':'')+'='+(i?'':"UTF-8''")+part).join(';\r\n ');
}

// 57 bytes encode to 76 characters. Encode entire blocks, not individual lines.
async function sendBytes(send,bytes){
  const chunk=57*2048;
  for(let start=0;start<bytes.length;start+=chunk){
    const part=bytes.subarray(start,start+chunk);
    let encoded='';
    if(part.toBase64)encoded=part.toBase64();
    else{
      for(let i=0;i<part.length;i+=12288)
        encoded+=btoa(String.fromCharCode(...part.subarray(i,i+12288)));
    }
    let lines=encoded.slice(0,76);
    for(let i=76;i<encoded.length;i+=76)lines+='\r\n'+encoded.slice(i,i+76);
    await send(lines);
  }
}

async function sendPayload(send,account,mail){
  const headers=['From: '+account,'To: '+mail.to.join(',\r\n ')];
  if(mail.cc.length)headers.push('Cc: '+mail.cc.join(',\r\n '));
  headers.push('Date: '+new Date().toUTCString(),'Message-ID: '+mail.mid,'Subject: '+subject(mail.subject));
  if(mail.parent)headers.push('In-Reply-To: '+mail.parent,'References: '+mail.parent);
  headers.push('MIME-Version: 1.0');
  const boundary='td-'+crypto.randomUUID();
  if(mail.files.length)headers.push('Content-Type: multipart/mixed; boundary="'+boundary+'"','','--'+boundary);
  headers.push('Content-Type: text/plain; charset=utf-8','Content-Transfer-Encoding: base64','');
  await send(headers.join('\r\n'));
  await sendBytes(send,new TextEncoder().encode(mail.body.replace(/\r\n?|\n/g,'\r\n')));
  for(const {name,bytes} of mail.files){
    await send('--'+boundary+'\r\nContent-Type: application/octet-stream\r\n'+
      disposition(name)+'\r\nContent-Transfer-Encoding: base64\r\n');
    await sendBytes(send,bytes);
  }
  if(mail.files.length)await send('--'+boundary+'--');
}

export async function sendMail(box,secret,mail,authorize){
  let submitted=false;
  try{
    const recipients=validate(box,secret,mail);
    return await smtpSession(box.provider,async(line,send)=>{
      async function expect(code,reason='REJECTED'){
        let first;
        for(;;){
          const match=(await line()).match(/^(\d{3})([- ]|$)/);
          if(!match||first&&first!==match[1])throw Error();
          first=match[1];
          if(match[2]==='-')continue;
          if(+first===code||reason==='RECIPIENT'&&+first===251)return;
          if(/^[45]/.test(first))throw new SendError(reason);
          throw Error();
        }
      }
      await expect(220);
      await send('EHLO '+box.account.split('@')[1]);await expect(250);
      await send('AUTH LOGIN');await expect(334,'AUTH');
      await send(btoa(box.account));await expect(334,'AUTH');
      await send(btoa(secret));await expect(235,'AUTH');
      await send('MAIL FROM:<'+box.account+'>');await expect(250);
      for(const address of recipients){
        await send('RCPT TO:<'+address+'>');await expect(250,'RECIPIENT');
      }
      await send('DATA');await expect(354);
      if(await authorize()!==true)return false;
      await sendPayload(send,box.account,mail);
      // A lost response after the terminator may mean acceptance. Never auto-retry.
      submitted=true;
      await send('.');await expect(250);
      return true;
    });
  }catch(error){
    if(error instanceof SendError)throw error;
    throw new SendError(submitted?'UNKNOWN':'CONNECT');
  }
}
