// Lay out the preview and PDF from the same A4 point coordinates.
async function renderQuotePDF(doc){
  const W=595.28,H=841.89,L=35,R=W-L,width=R-L,limit=H-41;
  const blue='#193b5c',ink='#1c2b3d',grey='#566879',grid='#bdcddd',shade='#eef3f7',white='#ffffff';
  const clean=x=>String(x??'').replace(/\r\n?/g,'\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]/g,' ').trim();
  const date=s=>s?new Date(s+'T00:00:00Z').toLocaleDateString('en-GB',{day:'numeric',month:'long',year:'numeric',timeZone:'UTC'}):'';
  const comma=s=>String(s).replace(/^\d+/,digits=>digits.replace(/\B(?=(\d{3})+$)/g,','));
  const amount=s=>doc.currency+' '+comma(s);
  const pi=doc.kind==='pi',title=pi?'PROFORMA INVOICE':'QUOTATION';
  const sheet=document.createElement('canvas').getContext('2d');
  const font=(size,bold)=>(bold?'bold ':'')+size+'px Arial, "Microsoft YaHei", sans-serif';
  let badge;
  const logoURL=window.tdBrandImage?.(doc.site);
  if(logoURL){
    const img=new Image();img.src=logoURL;
    try{await img.decode()}catch{throw Error('品牌 Logo 未能加载，请刷新重试或移除无效图片。')}
    const canvas=document.createElement('canvas');
    canvas.width=img.naturalWidth;canvas.height=img.naturalHeight;
    const ctx=canvas.getContext('2d');
    ctx.fillStyle=white;ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(img,0,0);
    const scale=Math.min(65/canvas.width,23/canvas.height);
    const bytes=atob(canvas.toDataURL('image/jpeg',.92).split(',')[1]);
    const encoded=Array.from(bytes,s=>s.charCodeAt(0).toString(16).padStart(2,'0')).join('')+'>';
    badge={canvas,w:canvas.width*scale,h:canvas.height*scale,encoded};
  }
  const pages=[];
  let page,y;
  function measure(s,size,bold){
    sheet.font=font(100,bold);
    return sheet.measureText(s).width*size/100;
  }
  function write(s,x,top,size=7.6,bold=false,color=ink,align='left'){
    if(!s)return;
    page.push({s,x:align==='right'?x-measure(s,size,bold):x,y:top+size,size,bold,color});
  }
  function box(x,top,w,h,fill,stroke=grid,border=.45){
    page.push({x,y:top,w,h,fill,stroke,border});
  }
  function rule(top,color=blue,h=.65){box(L,top,width,h,color,null);}
  function wrap(input,w,size=7.6,bold=false,color=ink){
    const result=[];
    for(const paragraph of clean(input).split('\n')){
      let line='';
      for(const word of paragraph.trim().split(/\s+/)){
        const joined=line?line+' '+word:word;
        if(measure(joined,size,bold)<=w-1){line=joined;continue;}
        if(line)result.push({s:line,size,bold,color});
        line='';
        for(const letter of word){
          if(line&&measure(line+letter,size,bold)>w-1){result.push({s:line,size,bold,color});line='';}
          line+=letter;
        }
      }
      result.push({s:line,size,bold,color});
    }
    return result;
  }
  function lines(rows,x,top,step=10){
    rows.forEach((l,i)=>write(l.s,x,top+i*step,l.size,l.bold,l.color));
  }
  const version=doc.revision?'Rev. '+doc.revision:'';
  function begin(){
    if(pages.length>=30)throw Error('内容超过 30 页，请缩短说明或分成多份报价。');
    page=[];pages.push(page);
    const first=pages.length===1;
    if(first&&badge)page.push({badge:true,x:L,y:20,w:badge.w,h:badge.h});
    const gap=first&&badge?badge.w+8:0;
    const size=Math.min(first?20:14,(286-gap)/Math.max(1,measure(doc.brand,1,true)));
    write(doc.brand,L+gap,24,size,true,blue);
    write(title,R,25,first?15:12,true,blue,'right');
    const left=first?[doc.tagline,doc.sellerName,[doc.sellerEmail&&'Email: '+doc.sellerEmail,doc.sellerWeb&&'Website: '+doc.sellerWeb].filter(Boolean).join('  |  ')]:[doc.buyerName];
    const right=[(pi?'PI No.: ':'Quotation No.: ')+doc.number];
    if(first)right.push('Date: '+date(doc.issued_on),'Currency: '+doc.currency,
      doc.valid_until&&'Valid until: '+date(doc.valid_until),doc.po&&'Customer PO: '+doc.po);
    right.push([version,doc.flags].filter(Boolean).join('  /  '));
    const a=left.filter(Boolean).flatMap(s=>wrap(s,282,7.35,false,grey));
    const b=right.filter(Boolean).flatMap((s,i,all)=>wrap(s,226,7.35,i===all.length-1,blue));
    const start=first?47:42;
    lines(a,L,start,9);
    b.forEach((l,i)=>write(l.s,R,start+i*9,l.size,l.bold,l.color,'right'));
    y=start+Math.max(a.length,b.length)*9+5;rule(y,blue,1.1);y+=5;
  }
  function space(h){
    if(y+h>limit)begin();
    if(y+h>limit)throw Error('单项内容太长，无法在 A4 页面完整排版。请缩短文字后重试。');
  }
  function section(s){
    write(s,L+1,y+3,8.8,true,blue);y+=16;
  }
  function cell(w,text,{size=8,bold=false,fill=white,color=ink,right=false}={}){
    return {w,fill,right,rows:wrap(text,w-8,size,bold,color)};
  }
  const step=10.25;
  const rowHeight=cells=>Math.max(...cells.map(c=>c.rows.length))*step+7;
  function row(cells,h=rowHeight(cells)){
    let x=L;
    for(const c of cells){
      box(x,y,c.w,h,c.fill);
      const top=y+3.2;
      c.rows.forEach((l,i)=>write(l.s,c.right?x+c.w-4:x+4,top+i*step,l.size,l.bold,l.color,c.right?'right':'left'));
      x+=c.w;
    }
    y+=h;
  }
  const head=(w,s)=>cell(w,s,{size:6.95,bold:true,color:grey,fill:shade});
  const half=width/2;
  function party(name,parts){
    const c=cell(half,name,{bold:true});
    for(const p of parts.filter(Boolean))c.rows.push(...wrap(p,half-8,7.3));
    return c;
  }
  begin();
  const parties=[party(doc.buyerName,[doc.buyerAddress,doc.buyerContact&&doc.buyerContact!==doc.buyerName&&'Attn: '+doc.buyerContact,
    doc.buyerPhone&&'Tel: '+doc.buyerPhone,doc.buyerEmail&&'Email: '+doc.buyerEmail]),
    party(doc.sellerName,[doc.sellerAddress,doc.sellerContact&&'Contact: '+doc.sellerContact,doc.sellerEmail&&'Email: '+doc.sellerEmail])];
  if(y+rowHeight(parties)+18>limit)throw Error('请缩短买卖双方地址或抬头。');
  row([head(half,'BUYER / BILL TO / SHIP TO'),head(half,'SELLER / SUPPLIER')]);
  row(parties);
  const savings=doc.items.some(item=>+item.discount>0),taxed=doc.items.some(item=>+item.tax>0);
  const widest=(entries,min,max)=>Math.min(max,Math.max(min,...entries.map(v=>measure(v,8,false)+10)));
  const qtyW=widest(doc.items.map(l=>l.qty+' '+l.unit),54,85);
  const unitW=widest(doc.items.map(l=>amount(l.unit_price)),77,115);
  const totalW=widest(doc.items.map(l=>amount(l.total)),83,119);
  const columns=[25,width-25-qtyW-unitW-totalW,qtyW,unitW,totalW];
  function tableHead(){
    section('PRODUCT DETAILS'+(pages.length>1?'  /  CONTINUED':''));
    row(['No.','Description / Specification','Qty','Unit Price','Amount'].map((s,i)=>
      cell(columns[i],s,{size:7.25,bold:true,color:white,fill:blue,right:i>=3})),18);
  }
  const qty=wrap(exportQuantities(doc.items),width-120,7.6,true);
  const words=wrap('Amount in words: '+doc.words,width-8,7,false,grey);
  const totalsHeight=46+qty.length*9+words.length*9+(taxed||savings?16:0);
  doc.items.forEach((p,i)=>{
    const fill=i%2?'#f7f9fc':white;
    const desc=cell(columns[1],p.name,{bold:true,fill});
    if(p.description)desc.rows.push(...wrap(p.description,desc.w-8,7.25));
    const details=[+p.discount>0&&'Discount: '+p.discount+'%',+p.tax>0&&'Tax: '+p.tax+'%'].filter(Boolean).join('   /   ');
    if(details)desc.rows.push(...wrap(details,desc.w-8,7,false,grey));
    const cells=[cell(columns[0],i+1,{fill}),desc,cell(qtyW,p.qty+' '+p.unit,{fill}),
      cell(unitW,amount(p.unit_price),{fill,right:true}),cell(totalW,amount(p.total),{fill,right:true})];
    while(cells.some(c=>c.rows.length)){
      const need=Math.min(rowHeight(cells)+(i===doc.items.length-1?totalsHeight:0),620);
      if(!i||y+need>limit){
        if(y+34+need>limit)begin();
        tableHead();
      }
      const take=Math.floor((limit-y-7)/step);
      if(take<1)throw Error('请缩短单据抬头。');
      row(cells.map(c=>({...c,rows:c.rows.splice(0,take)})));
    }
  });
  const sum=amount(doc.total),totalSize=Math.min(14,280/measure(sum,1,true));
  space(totalsHeight);
  write('Total Quantity',L+3,y+4,7.5,true);
  qty.forEach((l,i)=>write(l.s,R-3,y+4+i*9,7.6,true,ink,'right'));
  y+=qty.length*9+8;
  if(taxed||savings){
    rule(y,grid);
    write('Net after discount: '+amount(doc.net),L+3,y+4,7.5);
    write('Tax: '+amount(doc.tax_amount),R-3,y+4,7.5,false,ink,'right');
    y+=16;
  }
  rule(y);
  write(pi?'TOTAL AMOUNT PAYABLE':'TOTAL QUOTED AMOUNT',L+3,y+8,9.2,true,blue);
  write(sum,R-3,y+3,totalSize,true,blue,'right');
  y+=21;lines(words,L+3,y,9);y+=words.length*9+1;

  function terms(heading,groups){
    const rows=[];
    const key=(w,s)=>cell(w,s,{size:7.0,bold:true,fill:shade,color:blue});
    for(const group of groups){
      const fields=group.filter(pair=>clean(pair[1]));
      if(!fields.length)continue;
      const cells=[];
      for(const [name,value] of fields){
        cells.push(key(82,name),cell(width/fields.length-82,value));
      }
      rows.push(cells);
    }
    for(const [i,cells] of rows.entries()){
      let split=false;
      while(cells.some(c=>c.rows.length)){
        const first=!i&&!split;
        const need=Math.min(520,rowHeight(cells));
        const next=y+need+(first?16:0)>limit;
        if(next)begin();
        if(next||first)section(heading+(first?'':'  /  CONTINUED'));
        const n=Math.floor((limit-y-7)/step);
        if(n<1)throw Error('请缩短单据抬头。');
        row(cells.map(c=>({...c,rows:c.rows.splice(0,n)})));
        split=true;
      }
    }
  }
  if(pi)terms('DELIVERY & COMMERCIAL TERMS',[
    [['Delivery schedule',doc.delivery],['Payment terms',doc.payment]],
    [['Price terms',doc.incoterm],['Additional details',doc.details]],
    [['Terms',doc.terms]]
  ]);
  if(pi&&doc.bank){
    const b=doc.bank;
    terms('BANK DETAILS'+(b.swift?'  /  SWIFT':''),
      [[['Beneficiary',b.beneficiary],['Beneficiary No.',b.account]],[['SWIFT / BIC',b.swift],['Payment method',b.method]],
       [['Bank name',b.name],['Country',b.country]],[['Bank address',b.address]]]);
  }
  for(const text of [pi&&doc.bank?.instructions&&'Payment instructions: '+doc.bank.instructions,doc.notes&&'Note: '+doc.notes].filter(Boolean)){
    for(const l of wrap(text,width-6,7.2,false,grey)){
      space(11);write(l.s,L+3,y+2,l.size,false,l.color);y+=9.5;
    }
  }
  if(pi){
    const sign=[doc.sellerName,doc.buyerName].map(name=>cell(half,name));
    const namesHeight=Math.max(...sign.map(c=>c.rows.length));
    for(const c of sign){
      while(c.rows.length<namesHeight+2)c.rows.push({s:''});
      c.rows.push({s:'Authorized Signature: ___________________________',size:7.5,color:ink},
        {s:''},{s:''},{s:'Company Stamp: ______________________________',size:7.5,color:ink});
    }
    space(rowHeight(sign)+25);y+=6;
    row([head(half,'FOR THE SELLER / SUPPLIER'),head(half,'FOR THE BUYER')]);
    row(sign);
  }
  for(const [i,p] of pages.entries()){
    page=p;rule(H-25,grid);
    const footer=[doc.brand,doc.number,version].filter(Boolean).join('  /  ');
    write(footer,L,H-21,Math.min(6.8,(width-68)/measure(footer,1)),false,grey);
    write('Page '+(i+1)+' of '+pages.length,R,H-21,6.8,false,grey,'right');
  }

  const images=pages.map(ops=>{
    const image=document.createElement('canvas');
    const scale=pages.length>8?1.25:2;
    image.width=Math.ceil(W*scale);image.height=Math.ceil(H*scale);
    const c=image.getContext('2d');
    c.scale(scale,scale);c.fillStyle=white;c.fillRect(0,0,W,H);
    for(const op of ops){
      if(op.badge){c.drawImage(badge.canvas,op.x,op.y,op.w,op.h);continue;}
      if(op.s){
        c.font=font(op.size,op.bold);c.fillStyle=op.color;c.fillText(op.s,op.x,op.y);
      }else{
        if(op.fill){c.fillStyle=op.fill;c.fillRect(op.x,op.y,op.w,op.h);}
        if(op.stroke){c.strokeStyle=op.stroke;c.lineWidth=op.border;c.strokeRect(op.x,op.y,op.w,op.h);}
      }
    }
    return image;
  });

  // PDF numbers, operators and font resources are generated locally. Customer
  // strings enter content streams solely as hexadecimal character codes.
  const objects=[null,'<< /Type /Catalog /Pages 2 0 R >>',''];
  const add=body=>objects.push(body)-1;
  const ref=id=>id+' 0 R';
  const stream=data=>add('<< /Length '+data.length+' >>\nstream\n'+data+'\nendstream');
  const num=n=>String(Math.round(n*1000)/1000);
  const rgb=h=>h.slice(1).match(/../g).map(x=>num(parseInt(x,16)/255)).join(' ');
  const hex=n=>n.toString(16).padStart(2,'0');
  const fonts=['Helvetica','Helvetica-Bold'].map((face,i)=>'/F'+i+' '+ref(add(
    '<< /Type /Font /Subtype /Type1 /BaseFont /'+face+' /Encoding /WinAnsiEncoding >>')));
  // Subset additional scripts from the browser's local fonts. Glyph masks do
  // not require the recipient to have the same CJK fonts installed.
  const extras=new Map(),groups=[];
  function glyph(s,bold){
    const k=(bold?'b':'r')+s;
    if(extras.has(k))return extras.get(k);
    if(extras.size>2000)throw Error('特殊字符过多，请拆分报价。');
    const canvas=document.createElement('canvas');
    canvas.width=128;canvas.height=112;
    const ctx=canvas.getContext('2d',{willReadFrequently:true});
    ctx.font=font(80,bold);ctx.fillText(s,8,84);
    const pixels=ctx.getImageData(0,0,128,112).data;
    let data='';
    for(let offset=3;offset<pixels.length;){
      let b=0;
      for(let bit=0;bit<8;bit++,offset+=4)b=b*2+(pixels[offset]>=96?1:0);
      data+=hex(b);
    }
    const w=num(measure(s,1000,bold));
    const id=stream(w+' 0 -100 -350 1500 1050 d1\nq 1600 0 0 1400 -100 -350 cm\nBI /W 128 /H 112 /BPC 1 /IM true /D [1 0] /F /AHx ID\n'+data+'>\nEI\nQ');
    if(!groups.length||groups.at(-1).length===96)groups.push([]);
    const group=groups.at(-1);
    let unicode='';
    for(let i=0;i<s.length;i++)unicode+=s.charCodeAt(i).toString(16).padStart(4,'0');
    const result={face:groups.length+1,code:hex(group.length+1),id,w,unicode};
    extras.set(k,result);group.push(result);
    return result;
  }
  function textOp(o){
    let face,run='',content='',prefix='';
    function flush(){
      if(!run)return;
      const x=o.x+measure(prefix,o.size,o.bold);
      content+='BT /F'+face+' '+num(o.size)+' Tf '+num(x)+' '+num(H-o.y)+' Td <'+run+'> Tj ET\n';
    }
    let sub='';
    for(const ch of o.s){
      const cp=ch.codePointAt(0),latin=cp>=32&&cp<127||cp>=160&&cp<=255;
      const g=latin?{face:o.bold?1:0,code:hex(cp)}:glyph(ch,o.bold);
      if(g.face!==face){flush();prefix+=sub;sub='';run='';face=g.face;}
      sub+=ch;run+=g.code;
    }
    flush();return rgb(o.color)+' rg\n'+content;
  }
  const contents=pages.map(ops=>stream(ops.map(o=>{
    if(o.badge)return 'q '+[o.w,0,0,o.h,o.x,H-o.y-o.h].map(num).join(' ')+' cm /Logo Do Q\n';
    if(o.s)return textOp(o);
    const rect=[o.x,H-o.y-o.h,o.w,o.h].map(num).join(' ')+' re ';
    return (o.fill?rgb(o.fill)+' rg '+rect+'f\n':'')+(o.stroke?rgb(o.stroke)+' RG '+num(o.border)+' w '+rect+'S\n':'');
  }).join('')));
  groups.forEach((g,i)=>{
    const map=stream('/CIDInit /ProcSet findresource begin\n12 dict begin\nbegincmap\n'+
      '/CIDSystemInfo << /Registry (Adobe) /Ordering (UCS) /Supplement 0 >> def\n/CMapName /ExportCRM'+i+' def\n/CMapType 2 def\n'+
      '1 begincodespacerange\n<00> <ff>\nendcodespacerange\n'+g.length+' beginbfchar\n'+
      g.map(a=>'<'+a.code+'> <'+a.unicode+'>').join('\n')+'\nendbfchar\nendcmap\nCMapName currentdict /CMap defineresource pop\nend\nend');
    const ft=add('<< /Type /Font /Subtype /Type3 /FontBBox [-100 -350 1500 1050] /FontMatrix [0.001 0 0 0.001 0 0] '+
      '/CharProcs << '+g.map(a=>'/c'+a.code+' '+ref(a.id)).join(' ')+' >> /Resources << >> '+
      '/Encoding << /Type /Encoding /Differences [1 '+g.map(a=>'/c'+a.code).join(' ')+'] >> '+
      '/FirstChar 1 /LastChar '+g.length+' /Widths ['+g.map(a=>a.w).join(' ')+'] /ToUnicode '+ref(map)+' >>');
    fonts.push('/F'+(2+i)+' '+ref(ft));
  });
  const logo=badge?add('<< /Type /XObject /Subtype /Image /Width '+badge.canvas.width+' /Height '+badge.canvas.height+
    ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter [/ASCIIHexDecode /DCTDecode] /Length '+badge.encoded.length+' >>\nstream\n'+badge.encoded+'\nendstream'):0;
  const resources=ref(add('<< /Font << '+fonts.join(' ')+' >> '+(logo?'/XObject << /Logo '+ref(logo)+' >>':'')+' >>'));
  const kids=contents.map(id=>ref(add('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 '+W+' '+H+'] /Resources '+resources+' /Contents '+ref(id)+' >>')));
  objects[2]='<< /Type /Pages /Count '+kids.length+' /Kids ['+kids.join(' ')+'] >>';
  let pdf='%PDF-1.4\n',offsets='0000000000 65535 f \n';
  for(let id=1;id<objects.length;id++){
    offsets+=String(pdf.length).padStart(10,'0')+' 00000 n \n';
    pdf+=id+' 0 obj\n'+objects[id]+'\nendobj\n';
  }
  pdf+='xref\n0 '+objects.length+'\n'+offsets+'trailer\n<< /Size '+objects.length+' /Root 1 0 R >>\nstartxref\n'+pdf.length+'\n%%EOF\n';
  return {blob:new Blob([pdf],{type:'application/pdf'}),pages:images};
}
