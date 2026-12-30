// Opened only from the selected message. No message body or attachment is submitted.
const titles={customer:'登记客户',new:'新建询盘',attach:'关联已有询盘'};
const stages={new:'新询盘',waiting:'待补资料',review:'评审中',quoted:'已报价',sample:'打样中',won:'已成交',lost:'已关闭'};
const normalize=s=>String(s||'').trim().normalize('NFKC').toLowerCase().replace(/\s+/g,' ');
function el(tag,text,id){
  const n=document.createElement(tag);
  if(text)n.textContent=text;
  if(id)n.id=id;
  return n;
}
export function openMailCRM(source,brand,subject,current){
  if(document.getElementById('mailCRM'))return;
  const {site,mode}=source;
  const dialog=el('dialog','','mailCRM'),head=el('div'),close=el('button','关闭','mailCRMClose');
  dialog.setAttribute('aria-labelledby','mailCRMHeading');
  head.className='mailCRMHead';
  head.append(el('h2',titles[mode]+' · '+brand,'mailCRMHeading'),close);
  const choose=el('select','','mailCRMEmail'),label=el('label','客户邮箱');
  label.hidden=true;label.append(choose);
  const note=el('p','','mailCRMInfo'),content=el('div','','mailCRMContent');
  note.setAttribute('role','status');
  dialog.append(head,el('p',subject||'（无主题）'),label,note,content);
  document.body.append(dialog);
  let writing=false,dirty=false,selected='';
  function leave(){
    if(!writing&&(!dirty||confirm('关闭将放弃当前未保存的资料，确定关闭？')))dialog.close();
  }
  close.onclick=leave;
  dialog.oncancel=e=>{e.preventDefault();leave();};
  dialog.onclose=()=>dialog.remove();
  dialog.showModal();

  async function request(body){
    if(!current())throw Error('当前邮箱或列表已经切换，请重新打开原邮件。');
    const res=await fetch('/api/register',{method:'POST',cache:'no-store',redirect:'manual',
      headers:{'Content-Type':'application/json','X-ExportCRM':'1'},
      body:JSON.stringify({...source,op:'mailCRM',email:selected,...body})});
    if(res.type==='opaqueredirect'||[401,403].includes(res.status))throw Error('登录已过期，请重新登录。');
    const data=await res.json().catch(()=>null);
    if(!res.ok||data?.site!==site)throw Error(data?.error||'无法核对记录，请刷新后再试。');
    return data;
  }
  function showResult(data){
    dirty=false;
    const d=data.deal_id,c=data.customer_id;
    const result=el('div','','mailCRMResult');
    const msg=d?data.existing?'已关联到询盘 #'+d:mode==='attach'?'已关联已有询盘':'已新建询盘':
      data.existing?'此邮箱已登记，已找到原客户':'客户已登记';
    note.textContent=selected;
    const link=el('a',d?'查看询盘 ↗':'查看客户档案 ↗');
    link.href='/crm?site='+site+(d?'&view=deals&deal='+d:'&view=customers&customer='+c);
    link.target='_blank';link.rel='noopener';
    result.append(el('strong',msg),el('p',data.title||data.contact?.name||'已保存到 '+brand+'，未发送邮件。'),link);
    content.replaceChildren(result);link.focus();
  }
  function editor(data){
    const form=el('form'),fields=el('fieldset'),save=el('button','','mailCRMSave'),warning=el('p');
    const who=data.contact,known=data.known;
    const err=el('p');err.setAttribute('role','alert');err.hidden=true;
    form.autocomplete='off';fields.className='mailCRMFields';
    note.textContent=known?'使用已有客户 · '+[who.name,who.company,who.email].filter(Boolean).join(' · '):
      selected+' · 当前品牌尚未登记此邮箱';
    function field(caption,id,value='',type='text',required=false){
      const l=el('label',caption+(required?' *':''));
      const n=el(type==='select'?'select':'input','','mailCRM'+id);
      if(type!=='select'){n.type=type;n.maxLength=255;n.value=value;}
      n.required=required;l.append(n);fields.append(l);return n;
    }
    let name,company,phone,country,title,next,due,deal,role;
    if(!known){
      name=field('联系人','Name',who.name,'text',true);
      company=field('公司','Company',who.company);
      phone=field('电话','Phone',who.phone);phone.maxLength=100;
      country=field('国家 / 地区','Country',who.country);country.maxLength=100;
    }
    if(mode==='new'){
      title=field('询盘标题','Title',data.title,'text',true);title.parentElement.className='full';
      next=field('下一步','Next','回复并核对客户需求','text',true);
      due=field('跟进日期（北京时间）','Due',new Date(Date.now()+8*3600000).toISOString().slice(0,10),'date',true);
    }
    if(mode==='attach'){
      const search=field('搜索询盘','Search','','search');
      search.placeholder='公司、联系人、标题、询盘编号或订单号';
      deal=field('选择已有询盘','Deal','','select',true);
      const choices=data.deals.sort((a,b)=>Number(b.member)-Number(a.member));
      search.oninput=()=>{
        check.checked=false;
        const term=normalize(search.value);
        deal.replaceChildren(new Option('请核对并选择询盘',''));
        for(const d of choices){
          const text=[d.member?'该联系人':'','#'+d.id,d.number,d.title,d.company,d.name,stages[d.stage]].filter(Boolean).join(' · ');
          if(normalize(text).includes(term))deal.add(new Option(text,d.id));
        }
        update();
      };
    }
    if(mode!=='customer'){
      role=field('联系人职责','Role','','select');
      for(const [k,v] of Object.entries({other:'其他',procurement:'采购',technical:'技术',finance:'财务',decision:'决策',logistics:'物流'}))
        role.add(new Option(v,k));
    }
    const verify=el('label'),check=el('input'),tip=el('span');
    check.type='checkbox';verify.className='mailCRMCheck';verify.append(check,tip);
    function update(){
      let reason='';
      if(deal){
        const d=data.deals.find(x=>x.id===Number(deal.value));
        role.parentElement.hidden=!d||d.member;
        warning.textContent=!d?(data.deals.length?'关联不会修改原主联系人、阶段、报价或跟进日期。':'此品牌暂无询盘，请先选择「新建询盘」。'):
          ['#'+d.id,d.number,d.company,d.name,d.title,stages[d.stage]].filter(Boolean).join(' · ');
        if(d&&!d.member)reason='我已核实客户归属，确认将此人加入这条询盘';
      }
      if(title){
        const other=data.deals.find(d=>normalize(d.title)===normalize(title.value));
        warning.textContent=other?'已有同名询盘 #'+other.id+'，若是原项目请使用「关联已有询盘」。':
          '将登记一条独立需求，阶段为「新询盘」。';
        if(other)reason='这是另一条独立需求，仍要新建';
      }
      verify.hidden=!reason;tip.textContent=reason;
      save.disabled=!!(deal&&!deal.value)||!verify.hidden&&!check.checked;
    }
    if(title)title.oninput=()=>{check.checked=false;update();};
    if(deal){
      deal.onchange=()=>{check.checked=false;update();};
      fields.querySelector('input[type=search]').oninput();
    }
    check.onchange=update;
    save.type='submit';save.className='primary';
    save.textContent=mode==='customer'?'确认登记客户':(known?'确认':'登记客户并')+(mode==='attach'?'关联询盘':'新建询盘');
    form.oninput=()=>{dirty=true;};
    form.append(fields,warning,verify,err,save);
    content.replaceChildren(form);
    update();
    form.onsubmit=async e=>{
      e.preventDefault();
      if(writing||save.disabled)return;
      writing=true;form.inert=close.disabled=choose.disabled=true;
      err.hidden=true;note.textContent='正在保存到 '+brand+'…';
      try{
        const result=await request({confirmed:true,revision:data.revision,customer_id:who.id||null,
          name:name?.value,company:company?.value,phone:phone?.value,country:country?.value,
          title:title?.value,next_step:next?.value,due:due?.value,role:role?.value,
          deal_id:deal?Number(deal.value):undefined,addContact:!!deal&&check.checked,separate:!!title&&check.checked});
        if(dialog.open)showResult(result);
      }catch(error){
        note.textContent=selected;
        err.hidden=false;err.textContent=error instanceof TypeError?'网络中断，保存结果待核对，请重新打开邮件确认。':error.message;
      }finally{writing=false;form.inert=close.disabled=choose.disabled=false;}
    };
  }
  async function lookup(){
    choose.disabled=true;content.replaceChildren();note.textContent='正在核对当前品牌的客户与询盘…';
    try{
      const data=await request({});
      if(!dialog.open)return;
      selected=data.email||'';
      if(data.emails.length>1){
        choose.replaceChildren(new Option('请选择本次往来的客户',''),...data.emails.map(a=>new Option(a,a)));
        label.hidden=false;choose.value=selected;
      }
      if(!selected){note.textContent='这封邮件涉及多人，请选择一位客户。';return;}
      if(data.existing)showResult(data);else editor(data);
    }catch(e){
      note.textContent=e instanceof TypeError?'网络中断，请关闭后重试。':e.message;
      const review=el('a','打开本品牌客户登记表 ↗');
      review.href='/crm?site='+site+'&view=register';review.target='_blank';review.rel='noopener';
      content.append(review);
    }
    finally{choose.disabled=false;}
  }
  choose.onchange=()=>{
    if(dirty&&!confirm('切换联系人会清空尚未保存的输入，确认切换？')){choose.value=selected;return;}
    dirty=false;selected=choose.value;lookup();
  };
  lookup();
}
