import {check,changed,validId,field,validEmail,local,digest,preview,approval,consume,exclusions} from './common.mjs';

const aliases={
  email:['email','mail','emailaddress','mailaddress','邮箱','电子邮件','电子邮箱','邮箱地址','联系邮箱','收件人邮箱','客户邮箱','联系人邮箱','邮件地址'],
  name:['name','fullname','firstname','contact','contactname','姓名','名字','联系人','联系人姓名','客户姓名','收件人姓名','称呼'],
  company:['company','companyname','organization','organisation','公司','公司名称','企业','企业名称','机构','机构名称','单位','单位名称']
};
const extra=/^(?:国家|地区|区域|行业|官网|网站|产品|匹配|电话|备注|地址|网址|country|website|industry|phone|address|notes?|product)/i;
function cells(raw){
  check(typeof raw==='string'&&raw.trim()&&!raw.includes('\0')&&new TextEncoder().encode(raw).length<=2097152,'请提供 2 MiB 以内的 CSV 或粘贴表格。');
  const text=raw.replace(/^\ufeff/,'').replace(/\r\n?/g,'\n');
  const first=text.trimStart().split('\n',1)[0].replace(/"[^"]*"/g,'');
  const sep=first.includes('\t')?'\t':first.split(';').length>first.split(',').length?';':',';
  const rows=[];let row=[],value='',quoted=false,closed=false,line=1,start=1;
  for(let i=0;i<=text.length;i++){
    const ch=text[i]??'\n';
    if(quoted){
      if(ch==='"'){
        if(text[i+1]==='"'){value+='"';i++;}
        else{quoted=false;closed=true;}
      }else value+=ch;
    }else if(ch===sep||ch==='\n'){
      row.push(value.trim());value='';closed=false;
      check(row.length<=256,'每行最多 256 列。');
      if(ch==='\n'){
        if(row.some(Boolean))rows.push({line:start,cols:row});
        check(rows.length<=10001,'每次最多导入 10,000 行。');
        start=line+1;row=[];
      }
    }else if(ch==='"'&&!value.trim()&&!closed){quoted=true;value='';}
    else{
      check(!closed||ch===' ','第 '+line+' 行引号格式异常。');
      value+=ch;
    }
    if(ch==='\n')line++;
  }
  check(!quoted&&rows.length,'请检查表头与双引号。');
  return rows;
}

function addresses(cell){
  if(!cell.includes('@')||/^\s*=/.test(cell)||/[\x00-\x1f]/.test(cell))return [];
  const words=cell.toLowerCase().replace(/(?:[a-z]{1,12}:\/\/|\bwww\.)[^\s|<>]+/g,' ')
    .split(/[\s|,，;；、<>（）()\[\]【】"]+/).map(s=>s.replace(/^(?:mailto|e-?mail|邮箱|电子邮箱)[:：]/,''));
  return [...new Set(words.filter(validEmail))];
}
function columns(list){
  const first=list[0].cols,header=!first.some(s=>s.includes('@'));
  const labels=first.map(s=>s.toLowerCase().replace(/[\s_-]/g,''));
  const suggested={};
  for(const [key,names] of Object.entries(aliases)){
    const matches=labels.flatMap((s,i)=>header&&names.includes(s)?[i]:[]);
    suggested[key]=matches.length===1?matches[0]:null;
  }
  if(suggested.email==null){
    let possible=labels.flatMap((s,i)=>header&&/^(联系方式|联系信息|联系办法|contactinfo|contactdetails)$/.test(s)?[i]:[]);
    if(!possible.length){
      possible=first.flatMap((_,i)=>(!header||!extra.test(labels[i]))&&list.some(r=>r.cols.length===first.length&&addresses(r.cols[i]).length)?[i]:[]);
    }
    if(possible.length===1){
      for(const k of ['name','company'])if(suggested[k]===possible[0])suggested[k]=null;
      suggested.email=possible[0];
    }
  }
  return {header,fields:first.map(s=>s.slice(0,80)),suggested};
}

export function parseList(input,compose=false){
  const list=cells(input.text),auto=columns(list);
  const {header,email,name,company}=input.mapping??{header:auto.header,...auto.suggested};
  const width=auto.fields.length,selected=[email,name,company].filter(n=>n!=null);
  check(typeof header==='boolean'&&email!=null&&selected.every(n=>Number.isInteger(n)&&n>=0&&n<width)&&new Set(selected).size===selected.length,
    '请选择邮箱列，姓名及公司列可以留空，匹配列不可重复。');
  const max=compose?500:10000;
  check(list.length-Number(header)<=max,'每次最多 '+max+' 行。');
  const labels=auto.fields.map((s,i)=>header?s:'第 '+(i+1)+' 列');
  const seen=new Set(),rows=[],issues=[];
  for(const {line,cols} of list.slice(Number(header))){
    const invalid=(reason,kind='invalid')=>issues.push({line,email:cols[email]?.slice(0,254)||'',reason,kind});
    if(cols.length!==width){invalid('列数不一致，请检查分隔符及引号。');continue;}
    const candidates=addresses(cols[email]);
    if(!candidates.length){invalid('邮箱列没有可识别的完整地址。');continue;}
    const address=candidates.length===1?candidates[0]:input.choices?.[line];
    if(!candidates.includes(address)){
      issues.push({line,kind:'multiple',company:cols[company]||'',candidates,reason:'同一格含多个邮箱，请选择一个或跳过。'});continue;
    }
    if(seen.has(address)){invalid('邮箱重复，保留首条有效记录。','duplicate');continue;}
    const contact={email:address,name:cols[name]||'',company:cols[company]||''};
    if([contact.name,contact.company].some(v=>v.length>120||/[\x00-\x1f\x7f]/.test(v))){invalid('姓名或公司过长或含有换行。');continue;}
    if(input.keep_details===true){
      contact.note=cols.flatMap((v,i)=>v&&((i===email&&v.toLowerCase()!==address)||(!selected.includes(i)&&extra.test(labels[i])))?
        [(i===email?'原联系方式':labels[i])+'：'+v]:[]).join('\n');
      if(contact.note.length>2000){invalid('附加资料超过 2,000 字。');continue;}
    }
    seen.add(address);rows.push({...contact,line});
  }
  return {rows,issues,matched:{email:labels[email],name:labels[name],company:labels[company]}};
}

export async function book(env,op,input){
  const {site}=input,db=env.DB;
  if(op==='columns')return columns(cells(input.text));
  if(op==='update'){
    const {id,revision,email}=input;
    check(validId(id)&&Number.isInteger(revision)&&revision>=0&&validEmail(email));
    const changedRow=await db.prepare('UPDATE dev_prospect_book SET name=?,company=?,segment=?,note=?,revision=revision+1 WHERE site=? AND id=? AND email=? AND revision=?')
      .bind(field(input.name,120),field(input.company,120),field(input.segment,60),field(input.note,2000,false,true),site,id,email,revision).run();
    check(changedRow.meta.changes===1,changed,409);
    return {message:'已更新联系人资料。'};
  }
  if(op==='list'||op==='selected'){
    const {ids}=input;
    if(op==='selected')check(Array.isArray(ids)&&ids.length>0&&ids.length<=500&&ids.every(validId)&&new Set(ids).size===ids.length);
    const clause=op==='list'?'':' AND id IN (SELECT value FROM json_each(?))';
    const args=op==='list'?[site]:[site,JSON.stringify(ids)];
    const [data,reason]=await Promise.all([
      db.prepare('SELECT id,email,name,company,created,segment,note,revision FROM dev_prospect_book WHERE site=?'+clause+' ORDER BY id DESC').bind(...args).all(),
      exclusions(env,site)
    ]);
    if(op==='list')return {site,rows:data.results.map(r=>({...r,reason:reason(r.email)}))};
    const selected=new Map(data.results.map(r=>[r.id,r]));
    check(selected.size===ids.length&&data.results.every(r=>!reason(r.email)),changed,409);
    const csv=v=>'"'+v.replaceAll('"','""')+'"';
    return {text:'email,name,company\r\n'+ids.map(id=>{
      const {email,name,company}=selected.get(id);
      return [email,name,company].map(csv).join(',');
    }).join('\r\n')};
  }
  check(op==='preview'||op==='import');
  const segment=field(input.segment??'',60);
  const {rows,issues,matched}=parseList(input);
  const emails=new Set((await db.prepare('SELECT email FROM dev_prospect_book WHERE site=?').bind(site).all()).results.map(r=>r.email.toLowerCase()));
  const fresh=[];
  for(const {line,...r} of rows){
    if(emails.has(r.email))issues.push({line,email:r.email,kind:'existing',reason:'本品牌已有该邮箱，保留原记录。'});
    else fresh.push(r);
  }
  const hash=await digest([site,segment,fresh]);
  if(op==='preview')return {rows:fresh,issues,matched,token:await preview(db,site,'csv',hash)};
  const permit=await approval(db,site,'csv',input);
  check(permit.digest===hash&&fresh.length,changed,409);
  const writes=[],created=local();
  for(let i=0;i<fresh.length;i+=300){
    writes.push(db.prepare("INSERT INTO dev_prospect_book(site,email,name,company,created,segment,note) "+
      "SELECT ?,json_extract(value,'$.email'),json_extract(value,'$.name'),json_extract(value,'$.company'),?,?,coalesce(json_extract(value,'$.note'),'') "+
      "FROM json_each(?) WHERE EXISTS (SELECT 1 FROM dev_previews WHERE site=? AND kind='csv' AND token=?)")
      .bind(site,created,segment,JSON.stringify(fresh.slice(i,i+300)),site,input.token));
  }
  const result=await db.batch([...writes,consume(db,site,'csv',input.token)]);
  check(result.at(-1).meta.changes===1,changed,409);
  return {count:fresh.length,message:'已导入 '+fresh.length+' 位联系人，未安排发信。'};
}
