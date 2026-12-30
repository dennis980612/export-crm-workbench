'use strict';
(()=>{
  if(document.getElementById('tdAllOpen'))return;
  const make=(tag,text)=>{
    const node=document.createElement(tag);
    if(text)node.textContent=text;
    return node;
  };
  const config=JSON.parse(decodeURIComponent(document.body.dataset.workspace||'{}'));
  const productName=config.name||'外贸跟单台';
  const sites={orbit:'Orbit',meadow:'Meadow',beacon:'Beacon'};
  window.tdBrands=config.brands||{};
  for(const key of Object.keys(sites))if(window.tdBrands[key])sites[key]=window.tdBrands[key].name;
  const image=key=>config.logos?.includes(key)?'/settings-assets/'+key+'.png?rev='+config.revision:'';
  window.tdBrandImage=image;
  for(const opt of document.querySelectorAll('option[value]')){
    if(Object.hasOwn(sites,opt.value)&&['Orbit','Meadow','Beacon'].includes(opt.textContent.trim()))opt.textContent=sites[opt.value];
  }
  function current(){
    const q=new URLSearchParams(location.search);
    const detail=location.hash==='#data';
    const candidates=[document.getElementById('site')?.value,
      document.getElementById(detail?'tableSite':'panelSite')?.value,
      detail&&q.get('detail'),q.get('site'),document.body.dataset.site,document.documentElement.dataset.site];
    return candidates.find(k=>Object.hasOwn(sites,k))||'orbit';
  }
  const icons=/*TD_ICONS*/{};
  function icon(name){
    const ns='http://www.w3.org/2000/svg';
    const svg=document.createElementNS(ns,'svg');
    svg.setAttribute('viewBox','0 0 24 24');
    svg.setAttribute('aria-hidden','true');
    for(const d of icons[name]||[]){
      const p=document.createElementNS(ns,'path');
      p.setAttribute('d',d);
      svg.append(p);
    }
    return svg;
  }
  function control(id,name,symbol){
    const b=make('button');
    b.id=id;b.type='button';b.title=name;b.setAttribute('aria-label',name);
    b.append(icon(symbol));
    return b;
  }
  const trigger=control('tdAllOpen','搜索功能与业务记录','search');
  trigger.append(make('span','搜索与全部功能'),make('kbd','Ctrl K'));
  trigger.setAttribute('aria-haspopup','dialog');
  trigger.setAttribute('aria-expanded','false');
  trigger.setAttribute('aria-controls','tdAll');
  trigger.setAttribute('aria-keyshortcuts','Control+k Meta+k');
  const panel=make('dialog');
  panel.id='tdAll';
  panel.setAttribute('aria-labelledby','tdAllTitle');
  const head=make('div'),title=make('h2','全部功能'),select=make('select'),close=make('button','关闭');
  title.id='tdAllTitle';
  select.id='tdAllSite';
  select.setAttribute('aria-label','要打开的站点');
  for(const [key,name] of Object.entries(sites))select.add(new Option(name,key));
  const search=make('input');
  search.id='tdAllSearch';
  search.type='search';
  search.enterKeyHint='go';
  search.setAttribute('aria-controls','tdAllLinks');
  search.autocomplete='off';
  const featureHint='搜索功能，如客户、报价、CSV';
  search.placeholder=featureHint;
  search.maxLength=120;
  search.setAttribute('aria-label','搜索全部功能');
  close.type='button';
  head.append(title,select,search,close);
  const links=make('div');
  links.id='tdAllLinks';
  const empty=make('p','没有匹配的功能，请换个关键词或选择其他站点。');
  empty.id='tdAllEmpty';
  const help=make('div'),count=make('span');
  help.id='tdAllHelp';count.setAttribute('role','status');
  help.append(count,make('span','↑ ↓ 选择　Enter 打开　Esc 关闭'));
  const tabs=make('div'),features=make('button','功能入口'),records=make('button','业务记录');
  tabs.id='tdFindMode';tabs.setAttribute('role','group');tabs.setAttribute('aria-label','搜索范围');
  features.type=records.type='button';records.id='tdRecords';
  tabs.append(features,records);
  panel.append(head,tabs,links,empty,help);
  document.body.append(panel);
  const operations={overview:'经营概览',sales:'销售分析',customers:'客户分析',orders:'订单管理',finance:'收支与利润'};
  const aliases={
    '经营概览':'经营汇总 月报 业绩 销售额','销售分析':'销售漏斗 转化率 渠道分析',
    '客户分析':'客户贡献 复购 国家','订单管理':'订单 补录 成交','收支与利润':'毛利 收款 应收 回款 采购 成本 运费',
    '报价记录':'报价 报价管理 报价单 导出报价单 导出PDF PI 形式发票 Quotation Proforma Invoice 打印报价',
    '读取报价单':'读取PDF 导入报价 识别报价 Excel PO 采购单','价格库与利润':'利润率 成本 成本价 毛利',
    '询盘项目':'客户与询盘 新建报价 新建询盘','邮件跟进提醒':'跟进提醒 二次跟进 未回复',
    '供应商名单':'采购成本 供应商管理 汇率 人民币 USD EUR CNY 美元 欧元',
    '搜索表现':'GSC Search Console 三站总览','数据明细':'GSC 数据管理','SEO 预警':'GSC GSC预警 Google 波动 提醒 页面骤降 关键词排名 归零 异常 机会','Bing 设置':'必应 Bing Webmaster API Key IndexNow 收录 抓取','文章管理':'HTML CSS JSON-LD SEO 发布 检查官网更新 导入文章',
    '产品管理':'产品发布 检查官网更新 产品同步','云端备份':'R2 恢复','存储管理':'储存 空间 附件 文件 清理 下载 删除 容量 R2 D1','操作手册':'帮助 使用说明',
    '模型管理':'全局设置 附件 OCR AI 模型 免费额度 每日用量 用量统计 切换模型 测试模型 Cloudflare Workers AI Clairic Flash Neurons Gemma SEA-LION',
    'AI 助手':'AI AI助手 智能助手 对话 问答 邮件总结 翻译 回复草稿 订单 利润 转化率 未回复',
    '客户登记表':'邮件识别 CRM 线索 垃圾邮件 回收站','客户档案':'客户 CRM 分级 联系人','商机看板':'CRM','今日及逾期跟进':'到期询盘 设置提醒 提醒日期 跟进日期 跟进日程 改期 待跟进',
    '导入客户与询盘':'CSV 历史','云端邮箱':'邮箱 收件箱 已发送 写信 发邮件 回复 转发 草稿 附件','添加云端邮箱':'添加邮箱 邮箱设置 IMAP',
    '更换授权码':'邮箱密码','业务邮件':'邮箱 业务索引','开发名单':'联系人','导入开发名单':'CSV 上传名单 Excel',
    '定时开发信':'写信 随机间隔 草稿 模板','发送记录':'排程 发送计划','外链投稿':'编辑 投稿进度',
    '搜索词':'GSC SEO 关键词与SERP','热门页':'GSC SEO','关键词历史指标':'GKP 关键词规划师 SEO',
    '相关关键词':'GKP 关键词规划师 SEO','搜索前十 · SERP':'SerpApi SEO','页面测速':'PageSpeed SEO','流量渠道 · GA4':'Analytics'
  };
  const normalize=text=>text.toLowerCase().replace(/[\s-]+/g,'');
  function engineParam(){
    const engine=new URLSearchParams(location.search).get('engine');
    return ['bing','compare'].includes(engine)?'&engine='+engine:'';
  }
  function sections(id){
    const solo=id==='beacon';
    const query='?site='+id;
    const crm='/crm'+query+'&view=';
    const tools=crm+'quotes&tool=';
    const seo='/seo'+query+'&tool=';
    const full=!document.documentElement.dataset.scope||document.documentElement.dataset.scope==='full';
    const business=!solo&&full;
    return [
      ['站点与内容',[
        ['搜索表现','/'+query+engineParam()],['数据明细','/'+query+engineParam()+'#data'],
        ['文章管理','/content'+query+'&kind=article'],
        !solo&&['产品管理','/content'+query+'&kind=product'],
        ['外观与品牌','/settings'+query],['模型管理','/models'+query],['存储管理','/storage'+query],['云端备份','/backups'+query],['操作手册','/guide'+query]
      ]],
      business&&['经营汇总',Object.entries(operations).map(([view,name])=>[name,'/operations'+query+'&view='+view])],
      business&&['客户与询盘',[
        ['AI 助手','/assistant'+query],
        ['客户登记表',crm+'register'],['客户档案',crm+'customers'],['询盘项目',crm+'deals'],
        ['商机看板',crm+'kanban'],['今日及逾期跟进',crm+'due'],['导入客户与询盘',crm+'customers&tool=import']
      ]],
      business&&['业务邮件',[
        ['云端邮箱','/cloud-mail'+query],['添加云端邮箱','/mail-setup'+query],
        ['更换授权码','/mail-setup'+query+'&mode=replace'],
        ['业务邮件','/mail'+query],['邮件跟进提醒','/followups'+query],['业务进展','/pipeline'+query]
      ]],
      ['搜索与流量',[
        ['SEO 预警','/gsc-alerts'+query+(engineParam()==='&engine=bing'?engineParam():'')],
        ['Bing 设置','/gsc-alerts'+query+'&engine=bing#bingSetup'],
        ['搜索词',seo+'queries'],['热门页',seo+'pages'],['关键词历史指标',seo+'metrics'],
        ['相关关键词',seo+'ideas'],['搜索前十 · SERP',seo+'serp'],
        ['页面测速',seo+'speed'],['流量渠道 · GA4',seo+'ga4']
      ]],
      business&&['报价管理',[
        ['报价记录',crm+'quotes'],['读取报价单',tools+'read'],['扫描历史报价',tools+'history'],
        ['价格库与利润',tools+'prices'],['供应商名单',tools+'suppliers'],['报价提醒',tools+'alerts']
      ]],
      business&&['开发与投稿',[
        ['开发名单','/prospects'+query],['导入开发名单','/prospects'+query+'#import','CSV'],
        ['定时开发信','/campaigns'+query],['发送记录','/campaigns'+query+'#queue'],
        ['客户开发看板','/outreach'+query+'&kind=prospect'],['外链投稿','/outreach'+query+'&kind=editor']
      ]]
    ].filter(Boolean);
  }
  let results=[],options=[],groups=[],business=false,delay,controller;
  function stopFind(){
    clearTimeout(delay);controller?.abort();controller=null;
  }
  function changeMode(enabled){
    stopFind();
    tabs.hidden=!sections(select.value).some(([label])=>label==='客户与询盘');
    business=enabled&&!tabs.hidden;
    features.setAttribute('aria-pressed',String(!business));
    records.setAttribute('aria-pressed',String(business));
    links.classList.toggle('td-records',business);
    search.placeholder=business?'搜公司、姓名、邮箱、电话、询盘或单号':featureHint;
    search.setAttribute('aria-label',business?'搜索当前品牌的客户、询盘和报价':'搜索全部功能');
    search.autocomplete='off';search.value='';
    empty.textContent='没有匹配的功能，请换个关键词或选择其他站点。';
    if(business)findRecords();else render();
  }
  features.onclick=()=>{if(business)changeMode(false);search.focus();};
  records.onclick=()=>{if(!business)changeMode(true);search.focus();};
  function findRecords(){
    stopFind();
    const id=select.value,query=search.value.trim();
    links.replaceChildren();results=[];links.hidden=true;empty.hidden=false;
    links.classList.add('td-filtered');
    empty.textContent=query?'正在查找…':'输入公司、联系人、邮箱、电话、询盘名称、订单号或报价单号';
    count.textContent=sites[id]+' · 只查本品牌';
    if(!query)return;
    delay=setTimeout(async()=>{
      const request=controller=new AbortController();
      try{
        const r=await fetch('/api/crm/search?site='+id,{method:'POST',cache:'no-store',redirect:'error',signal:request.signal,
          headers:{'Content-Type':'application/json','X-ExportCRM':'1'},body:JSON.stringify({query})});
        if(!r.ok)throw Error();
        const data=await r.json();
        if(request.signal.aborted)return;
        if(data.site!==id)throw Error();
        let more=false;
        for(const [view,param,label] of [['customers','customer','客户'],['deals','deal','询盘'],['quotes','quote','报价']]){
          const rows=data[view];more||=rows.length>6;
          for(const row of rows.slice(0,6)){
            const a=make('a'),body=make('span');
            const title=row.number?row.number+' · V'+row.revision:row.title||row.name||row.company||row.email;
            const detail=view==='customers'?[row.company,row.email,row.phone]:[row.company||row.name,row.ref,row.number&&row.title];
            body.append(make('b',title),make('small',detail.filter(v=>v&&v!==title).join(' · ')));
            a.append(body);a.dataset.group=label;
            a.href='/crm?site='+id+'&view='+view+'&'+param+'='+row.id;results.push(a);
          }
        }
        links.replaceChildren(...results);links.hidden=!results.length;links.scrollTop=0;
        links.classList.toggle('td-multiple',results.length>1);
        empty.hidden=!!results.length;empty.textContent='当前品牌没有匹配记录。请核对站点或换个关键词。';
        count.textContent=sites[id]+' · '+(more?'每类最多显示 6 条':'匹配 '+results.length+' 条')+(results.length>1?' · 请选择记录':'');
      }catch{
        if(!request.signal.aborted)empty.textContent='查询失败，请检查连接后重新输入。';
      }
    },260);
  }
  function filterLinks(){
    links.classList.remove('td-multiple');
    const term=normalize(search.value);
    links.classList.toggle('td-filtered',!!term);
    if(term){
      // Rank actions ahead of their section names. "PI" must not match SerpApi.
      const tokens=search.value.trim().toLowerCase().split(/\s+/);
      const partial=t=>!(/^[a-z]{1,2}$/.test(t));
      const rank=({name,keywords,group})=>{
        if(name===term)return -2;
        if(keywords.includes(term))return name.startsWith(term)?-1:0;
        if(partial(term)&&name.includes(term))return 1;
        if(tokens.every(t=>[name,...keywords].some(k=>k===t||partial(t)&&k.includes(t))))return 2;
        return partial(term)&&group.includes(term)?3:4;
      };
      results=options.map(o=>({a:o.a,score:rank(o)})).filter(x=>x.score<4)
        .sort((a,b)=>a.score-b.score).map(x=>x.a);
      links.replaceChildren(...results);
    }else{
      for(const {a,section} of options)section.append(a);
      results=options.map(o=>o.a);
      links.replaceChildren(...groups);
    }
    links.hidden=!results.length;
    empty.hidden=!!results.length;
    count.textContent=sites[select.value]+' · '+(term?'匹配 ':'共 ')+results.length+' 项';
    links.scrollTop=0;
  }
  function render(){
    const id=select.value;
    if(!Object.hasOwn(sites,id))return;
    groups=[];options=[];
    for(const [label,items] of sections(id)){
      const section=make('section');
      section.append(make('h3',label));
      for(const [name,path,hint] of items.filter(Boolean)){
        const a=make('a',name);
        a.dataset.group=label;
        const keywords=[hint,...(aliases[name]||'').split(' ')].filter(Boolean).map(normalize);
        options.push({a,section,name:normalize(name),keywords,group:normalize(label)});
        a.href=path;
        if(hint)a.append(make('small',hint));
        if(a.href===location.href)a.setAttribute('aria-current','page');
      }
      groups.push(section);
    }
    filterLinks();
  }
  const shell=make('div'),top=make('div'),rail=make('aside'),nav=make('div'),brand=make('a');
  shell.id='tdShell';top.id='tdTop';rail.id='tdRail';nav.id='tdLinks';
  nav.setAttribute('role','navigation');nav.setAttribute('aria-label','工作台导航');
  const logo=make('img');
  logo.src=image('logo')||document.querySelector('link[rel="icon"][href^="/nav-assets/mark.svg"]')?.href||'/nav-assets/mark.svg';logo.alt='';logo.width=logo.height=27;
  const favicon=document.querySelector('link[rel=icon]');
  if(favicon&&(image('icon')||image('logo'))){favicon.type='image/png';favicon.href=image('icon')||image('logo');}
  brand.id='tdBrand';brand.title=productName;brand.setAttribute('aria-label',productName+' 三站总览');
  brand.append(logo,make('span',productName));
  const menu=control('tdMenu','展开导航','menu-2');
  menu.setAttribute('aria-controls','tdRail');
  const collapse=control('tdCollapse','收起侧栏','layout-sidebar-left-collapse');
  collapse.setAttribute('aria-controls','tdRail');
  const dismiss=control('tdDismiss','关闭导航','x');
  const identity=make('div');identity.id='tdIdentity';identity.append(brand,collapse,dismiss);
  const workspace=make('label'),scope=make('select');
  workspace.id='tdWorkspace';scope.id='tdScope';
  scope.setAttribute('aria-label','切换工作台站点');
  workspace.append(icon('box'),scope,icon('chevron-down'));
  for(const [id,name] of Object.entries(sites))scope.add(new Option(name,id));
  const scrim=make('div');scrim.id='tdScrim';scrim.hidden=true;
  const release=make('a','v__TD_VERSION__');
  release.id='tdVersion';
  release.title=productName+' 版本与更新记录';
  release.setAttribute('aria-label',productName+' '+release.textContent+' · 查看更新记录');
  release.target='_blank';release.rel='noopener noreferrer';
  rail.append(identity,workspace,nav,release);
  const crumbs=make('div'),section=make('span'),page=make('strong');
  const mobileLogo=logo.cloneNode();
  mobileLogo.width=mobileLogo.height=23;
  crumbs.id='tdCrumbs';crumbs.append(mobileLogo,icon('folder'),section,icon('chevron-right'),page);
  const tools=make('div');tools.id='tdTools';
  const route=location.pathname.replace(/\/$/,'')||'/';
  if(route==='/guide'){
    const id=current();
    const assistant=document.querySelector('#assistant a[href^="/assistant"]');
    if(assistant){
      if(id==='beacon')assistant.replaceWith('AI 助手（请切换到业务品牌）');
      else assistant.href='/assistant?site='+id;
    }
    const models=document.querySelector('#models a[href="/models"]');
    if(models)models.href='/models?site='+id;
  }
  const allOption=new Option('三站分栏','');
  scope.onchange=()=>{
    const id=scope.value;
    const homeSelect=route==='/'&&document.getElementById(location.hash==='#data'?'tableSite':'panelSite');
    if(homeSelect&&[...homeSelect.options].some(o=>o.value===id)){
      homeSelect.value=id;
      homeSelect.dispatchEvent(new Event('change',{bubbles:true}));
      if(narrow.matches)drawer(false,true);
      return;
    }
    // Only carry the section across brands, never a customer, account, draft or action ID.
    const common=['/','/seo','/gsc-alerts','/content','/guide','/backups','/storage','/settings','/models'];
    const path=id==='beacon'&&!common.includes(route)?'/':route;
    const to=new URL(path,location.origin);
    to.searchParams.set('site',id);
    if(path==='/gsc-alerts'){
      const params=new URLSearchParams(location.search);
      if(params.get('days')==='28')to.searchParams.set('days','28');
      if(params.get('engine')==='bing'){
        to.searchParams.set('engine','bing');
        if(['#pages','#daily','#queries','#crawl','#bingSetup','#indexSetup'].includes(location.hash))to.hash=location.hash;
      }
    }
    if(path==='/seo'){
      const tool=new URLSearchParams(location.search).get('tool');
      if(['queries','pages','metrics','ideas','serp','speed','ga4'].includes(tool))to.searchParams.set('tool',tool);
    }
    if(path==='/content')to.searchParams.set('kind',id!=='beacon'&&active()==='产品管理'?'product':'article');
    if(path==='/crm')to.searchParams.set('view',document.querySelector('#views [aria-pressed=true]')?.dataset.view||'customers');
    if(path==='/operations')to.searchParams.set('view',operationView());
    if(path==='/outreach')to.searchParams.set('kind',active()==='外链投稿'?'editor':'prospect');
    scope.value=current();
    location.assign(to.href);
  };
  const mode=make('div');mode.id='tdStatus';
  const modeName=document.getElementById('demo-note')?'本机演示':route==='/crm'?'云端 CRM':'云端运行';
  mode.append(icon('cloud'),make('span',modeName));
  const sync=route==='/'&&document.getElementById('sync');
  if(sync)tools.append(sync);
  const logout=make('a');
  logout.href='/logout';logout.title='退出登录';logout.setAttribute('aria-label',logout.title);
  logout.append(icon('logout'));
  const assistant=make('a');assistant.id='tdAssistant';
  assistant.title='AI 助手';assistant.setAttribute('aria-label','AI 助手');
  assistant.append(icon('chat-stars'),make('span','AI 助手'));
  const guide=make('a'),inGuide=route==='/guide';
  guide.id='tdPageHelp';
  guide.title=inGuide?'搜索手册':'本页帮助';
  guide.setAttribute('aria-label',guide.title);
  guide.append(icon('book-2'),make('span',guide.title));
  if(inGuide)guide.href='#guideSearch';
  else{guide.target='_blank';guide.rel='noopener noreferrer';}
  tools.append(mode,assistant,trigger,guide,logout);
  top.append(menu,crumbs,tools);
  shell.append(top,scrim,rail);
  const destinations=[
    ['经营汇总','chart-dots',[
      ['经营概览','layout-dashboard'],['销售分析','chart-dots'],['客户分析','users'],
      ['订单管理','list-details'],['收支与利润','file-invoice']
    ]],
    ['客户管理','users',[
      ['客户档案','address-book'],['询盘项目','users','客户与询盘'],['客户登记表','list-details'],
      ['商机看板','layout-kanban'],['今日及逾期跟进','checkup-list','跟进日程'],['报价记录','file-invoice','报价管理']
    ]],
    ['邮箱','mail',[
      ['云端邮箱','mail'],['邮件跟进提醒','checkup-list','跟进提醒'],['业务进展','chart-dots'],['业务邮件','list-details'],['添加云端邮箱','adjustments','邮箱设置']
    ]],
    ['客户开发','send',[
      ['开发名单','list-details'],['客户开发看板','layout-kanban'],['定时开发信','send'],['发送记录','checkup-list'],['外链投稿','pencil-plus']
    ]],
    ['网站管理','box',[
      ['文章管理','article'],['产品管理','box'],['SEO 预警','bell-ringing'],['关键词与 SERP','chart-dots'],['数据明细','table']
    ]],
    ['系统设置','adjustments',[
      ['外观与品牌','adjustments'],['模型管理','adjustments'],['存储管理','folder'],['云端备份','cloud-lock'],['操作手册','book-2']
    ]]
  ];
  function operationView(){
    const view=document.querySelector('#opTabs [aria-pressed=true]')?.dataset.view||new URLSearchParams(location.search).get('view');
    return Object.hasOwn(operations,view)?view:'overview';
  }
  function helpTopic(name){
    if((route==='/'||route==='/gsc-alerts')&&engineParam())return 'bing';
    if(route==='/')return location.hash==='#data'?'reports':'home';
    if(route==='/crm'){
      if(name==='客户登记表')return 'triage';
      if(name==='跟进日程')return 'crm-reminders';
      if(name==='报价管理'){
        const tool=new URLSearchParams(location.search).get('tool');
        return tool==='suppliers'?'suppliers':['prices','alerts'].includes(tool)?'prices':'quotes';
      }
      return 'crm';
    }
    if(route==='/mail-setup')return document.querySelector('#replace[aria-pressed=true]')?'purpose':'mail';
    if(route==='/followups'&&location.hash==='#crm-dates')return 'crm-reminders';
    return ({'/operations':'operations','/cloud-mail':'correspondence','/mail':'followups',
      '/followups':'followups','/outreach':'followups','/pipeline':'crm','/prospects':'prospects',
      '/campaigns':'campaigns','/content':'content','/seo':'reports','/gsc-alerts':'reports',
      '/assistant':'assistant','/settings':'customize','/models':'models','/storage':'storage','/backups':'backup'})[route]||'home';
  }
  function active(){
    const q=new URLSearchParams(location.search);
    const view=document.querySelector('#views [aria-pressed=true]')?.dataset.view||q.get('view');
    if(route==='/crm')return ({register:'客户登记表',kanban:'商机看板',quotes:'报价管理',due:'跟进日程',customers:'客户档案'})[view]||'客户与询盘';
    if(route==='/operations')return operations[operationView()];
    if(route==='/content')return (document.querySelector('#tabs [aria-pressed=true]')?.dataset.kind||q.get('kind'))==='product'?'产品管理':'文章管理';
    if(route==='/outreach')return q.get('kind')==='prospect'?'客户开发看板':'外链投稿';
    const labels={'/assistant':'AI 助手','/seo':'关键词与 SERP','/gsc-alerts':'SEO 预警','/prospects':'开发名单','/campaigns':location.hash==='#queue'?'发送记录':'定时开发信','/cloud-mail':'云端邮箱','/mail':'业务邮件',
      '/mail-setup':'邮箱设置','/pipeline':'业务进展','/followups':'跟进提醒','/guide':'操作手册','/backups':'云端备份','/storage':'存储管理','/settings':'外观与品牌','/models':'模型管理'};
    return labels[route]||(location.hash==='#data'?'数据明细':'三站总览');
  }
  const reduce=matchMedia('(prefers-reduced-motion: reduce)');
  let last='';
  function update(){
    const id=current(),name=active();
    const panelSelect=route==='/'&&location.hash!=='#data'&&document.getElementById('panelSite');
    const allSites=panelSelect&&panelSelect.value===''&&!Object.hasOwn(sites,new URLSearchParams(location.search).get('site'));
    const key=[id,name,allSites,document.documentElement.dataset.scope,engineParam()].join('|');
    if(panelSelect&&!allOption.parentNode)scope.prepend(allOption);
    if(!panelSelect)allOption.remove();
    const tabTitle=name+' · '+(allSites||route==='/models'?'':sites[id]+' · ')+productName;
    if(document.title!==tabTitle)document.title=tabTitle;
    const desired=allSites?'':id;
    if(scope.value!==desired)scope.value=desired;
    if(!inGuide)guide.href='/guide?site='+id+'#'+helpTopic(name);
    if(key===last)return;
    const hadFocus=nav.contains(document.activeElement);
    last=key;
    const groups=sections(id);
    const urls=new Map(groups.flatMap(([,items])=>items.filter(Boolean)));
    const group=destinations.find(([,,items])=>items.some(([k,,label])=>(label||k)===name));
    section.textContent=route==='/models'?'全局设置':group?.[0]||'工作台';page.textContent=name;
    assistant.hidden=!urls.has('AI 助手');
    if(assistant.hidden)assistant.removeAttribute('href');
    else assistant.href=urls.get('AI 助手');
    brand.href=allSites?'/':'/?site='+id;
    release.href='/guide?site='+id+'#updates';
    const footer=document.getElementById('deskRelease');
    if(footer){footer.href=release.href;footer.textContent=productName+' '+release.textContent;}
    if(allSites)urls.set('搜索表现',engineParam()?'/'+engineParam().replace('&','?'):'/');
    if(urls.has('搜索词'))urls.set('关键词与 SERP','/seo?site='+id);
    function link([key,symbol,label=key]){
      const a=make('a');a.href=urls.get(key);a.dataset.td=key;
      a.title=label;a.setAttribute('aria-label',label);
      if(label===name||label==='工作台'&&name==='三站总览'){
        a.setAttribute('aria-current','page');
        a.append(make('i'));
      }
      a.append(icon(symbol),make('span',label));
      return a;
    }
    const contents=document.createDocumentFragment();
    contents.append(link(['搜索表现','layout-dashboard','工作台']));
    const prof=window.tdBrands[id],mods=prof?.modules||[];
    const order=['operations','crm','mail','development','web','seo','assistant'];
    const layout=mods.length?mods.map(({id:key,title,show})=>{
      const i=order.indexOf(key);
      if(!show||i<0)return null;
      if(key==='assistant')return [title,'chat-stars',[['AI 助手','chat-stars']]];
      if(key==='seo')return [title,'chart-dots',destinations[4][2].slice(2)];
      return [title,destinations[i][1],i===4?destinations[i][2].slice(0,2):destinations[i][2]];
    }).filter(Boolean).concat([destinations[5]]):destinations;
    if(mods.find(m=>m.id==='assistant')?.show===false)assistant.hidden=true;
    if(prof?.color)shell.style.setProperty('--brand-color',prof.color);
    const brandMark=document.getElementById('brandMark');
    if(brandMark)brandMark.remove();
    workspace.firstElementChild.hidden=false;
    if(!allSites&&image(id)){
      const img=make('img');img.id='brandMark';img.alt='';img.src=image(id);
      workspace.firstElementChild.hidden=true;workspace.prepend(img);
    }
    for(const [title,symbol,items] of layout){
      const visible=items.filter(([k])=>urls.has(k));
      if(!visible.length)continue;
      const folder=make('details'),summary=make('summary');
      folder.name='td-navigation';
      if(items===destinations[5][2])folder.id='tdFoot';
      summary.title=title;summary.setAttribute('aria-label',title);
      summary.append(icon(symbol),make('span',title),icon('chevron-down'));
      summary.onclick=e=>{
        if(compact&&!narrow.matches){
          e.preventDefault();collapse.click();folder.open=true;
        }
        requestAnimationFrame(()=>{
          if(!folder.open)return;
          const top=summary.getBoundingClientRect().top-nav.getBoundingClientRect().top;
          const bottom=folder.getBoundingClientRect().bottom-nav.getBoundingClientRect().bottom;
          nav.scrollTop+=Math.min(top,Math.max(0,bottom));
        });
      };
      folder.open=visible.some(([k,,label])=>(label||k)===name);
      folder.append(summary,...visible.map(link));
      contents.append(folder);
    }
    if(id==='beacon'){
      const hint=make('p','本站管理文章和搜索数据。切换到 '+sites.orbit+' 或 '+sites.meadow+' 可查看客户、邮件和产品。');
      hint.id='tdScopeHint';contents.append(hint);
    }
    nav.replaceChildren(contents);
    const selected=nav.querySelector('[aria-current]');
    if(selected){
      const area=nav.getBoundingClientRect(),row=selected.getBoundingClientRect();
      if(row.bottom>area.bottom)nav.scrollTop+=row.bottom-area.bottom;
      else if(row.top<area.top)nav.scrollTop-=area.top-row.top;
      if(hadFocus)selected.focus({preventScroll:true});
    }
  }
  const narrow=matchMedia('(max-width:1120px)');
  let compact=false;
  try{compact=localStorage.getItem('td.rail')==='compact';}catch{}
  function setWidth(){
    document.body.classList.toggle('td-compact',compact);
    collapse.replaceChildren(icon(compact?'layout-sidebar-left-expand':'layout-sidebar-left-collapse'));
    collapse.title=compact?'展开侧栏':'收起侧栏';
    collapse.setAttribute('aria-label',collapse.title);
    collapse.setAttribute('aria-expanded',String(!compact));
  }
  function drawer(open,restore=false){
    shell.classList.toggle('td-open',open);
    menu.setAttribute('aria-expanded',String(open));
    scrim.hidden=!open;
    rail.inert=narrow.matches&&!open;
    if(open){
      rail.setAttribute('role','dialog');rail.setAttribute('aria-modal','true');
      rail.setAttribute('aria-label','工作台导航');
      dismiss.focus({preventScroll:true});
    }else{
      rail.removeAttribute('role');rail.removeAttribute('aria-modal');rail.removeAttribute('aria-label');
      if(restore)menu.focus({preventScroll:true});
    }
  }
  collapse.onclick=()=>{
    document.body.classList.add('td-resize');
    compact=!compact;setWidth();
    try{localStorage.setItem('td.rail',compact?'compact':'wide');}catch{}
  };
  menu.onclick=()=>drawer(true);
  dismiss.onclick=scrim.onclick=()=>drawer(false,true);
  rail.addEventListener('click',e=>{
    const a=e.target.closest('a');
    if(!a||e.ctrlKey||e.metaKey||e.shiftKey||e.altKey||e.button!==0)return;
    const url=new URL(a.href);
    if(narrow.matches)drawer(false,true);
    // Stay on the loaded CRM when switching tabs. Keep the real URL for new tabs.
    if(route==='/crm'&&url.pathname==='/crm'&&!url.searchParams.has('tool')&&url.searchParams.get('site')===current()){
      const tab=document.querySelector('#views [data-view="'+url.searchParams.get('view')+'"]');
      if(tab&&tab.getAttribute('aria-pressed')!=='true'&&!tab.disabled){
        e.preventDefault();
        tab.click();
        update();
        if(!reduce.matches)document.querySelector('#registerPane:not([hidden]),#crmGrid:not([hidden])')?.animate(
          [{opacity:.65,transform:'translateY(3px)'},{opacity:1,transform:'none'}],{duration:170,easing:'ease-out'});
      }
    }
  });
  narrow.addEventListener('change',()=>{
    const inRail=rail.contains(document.activeElement);
    const onMobileControl=[menu,dismiss].includes(document.activeElement);
    drawer(false,narrow.matches&&inRail);
    if(!narrow.matches&&onMobileControl)collapse.focus({preventScroll:true});
  });
  window.addEventListener('keydown',e=>{
    if(scrim.hidden)return;
    if(e.key==='Escape'){e.preventDefault();e.stopImmediatePropagation();drawer(false,true);}
    if(e.key==='Tab'){
      const first=brand,last=release;
      if(e.shiftKey&&document.activeElement===first){e.preventDefault();last.focus();}
      else if(!e.shiftKey&&document.activeElement===last){e.preventDefault();first.focus();}
    }
  },true);
  const startup=document.getElementById('tdStartup');
  if(startup)startup.replaceWith(shell);
  else document.body.prepend(shell);
  document.body.dataset.tdPage=route.slice(1)||'home';
  setWidth();drawer(false);update();
  const observer=new MutationObserver(update);
  observer.observe(document.documentElement,{attributes:true,attributeFilter:['data-scope','data-site']});
  for(const el of document.querySelectorAll('#views,#tabs,#opTabs,#replace'))observer.observe(el,{attributes:true,subtree:true,attributeFilter:['aria-pressed','aria-selected']});
  for(const event of ['DOMContentLoaded','panel-site','hashchange','pageshow','popstate'])window.addEventListener(event,update);
  window.addEventListener('change',e=>{
    if(['site','panelSite','tableSite'].includes(e.target.id))update();
  });
  let opener;
  function openMenu(from){
    if(panel.open){search.focus();return;}
    if(!scrim.hidden){drawer(false);from=menu;}
    if(document.querySelector('dialog[open]')||document.getElementById('registerPane')?.shadowRoot?.querySelector('dialog[open]'))return;
    opener=from;
    select.value=current();
    changeMode(false);
    panel.showModal();
    if(from!==trigger||matchMedia('(pointer:fine)').matches)search.focus();
    trigger.setAttribute('aria-expanded','true');
  }
  trigger.onclick=()=>openMenu(trigger);
  window.addEventListener('keydown',e=>{
    if((e.ctrlKey||e.metaKey)&&e.key.toLowerCase()==='k'&&!e.isComposing&&!e.altKey&&!e.shiftKey){
      e.preventDefault();e.stopImmediatePropagation();openMenu(document.activeElement);
    }
  },true);
  select.onchange=()=>changeMode(business);
  search.oninput=e=>{if(!business)filterLinks();else if(!e.isComposing)findRecords();else stopFind();};
  search.oncompositionend=()=>{if(business)findRecords();};
  panel.onkeydown=e=>{
    e.stopPropagation();
    if(e.isComposing||e.target===select)return;
    if(e.key==='Escape'){e.preventDefault();panel.close();return;}
    if(e.key==='Enter'&&e.target===search){
      e.preventDefault();
      if(business&&results.length>1)results[0].focus();
      else results[0]?.click();
    }
    if(e.key==='ArrowDown'||e.key==='ArrowUp'){
      e.preventDefault();
      const i=results.indexOf(e.target);
      if(e.key==='ArrowDown')(results[i+1]||results[0])?.focus();
      else (e.target===search&&results.at(-1)||results[i-1]||search).focus();
    }
  };
  panel.onclick=e=>{
    if(e.target===panel||e.target===close||e.target.closest('a'))panel.close();
  };
  panel.onclose=()=>{
    stopFind();
    if(business){links.replaceChildren();results=[];search.value='';}
    trigger.setAttribute('aria-expanded','false');
    (opener?.isConnected&&opener!==document.body&&opener.getClientRects().length?opener:trigger).focus({preventScroll:true});
  };
})();
