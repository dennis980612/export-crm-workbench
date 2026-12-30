import {parseMime} from './mime.mjs';
import {decodeWords} from './words.mjs';

self.onmessage=({data})=>{
  try{
    const {buffer,mid,truncated}=data;
    const {attachments,warning,detail}=parseMime(new Uint8Array(buffer),mid,decodeWords,truncated,false,true,true,12);
    const files=attachments.map(({name,bytes})=>new File([bytes],name,{type:'application/octet-stream'}));
    self.postMessage({files,warning,detail});
  }catch{
    self.postMessage({files:[],warning:'邮件结构异常，请在原邮箱核对。'});
  }
};
