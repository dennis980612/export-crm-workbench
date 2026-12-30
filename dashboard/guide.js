"use strict";
const sections=Array.from(document.querySelectorAll("#sections section"));
const query=new URLSearchParams(location.search);
const active=["orbit","meadow","beacon"].includes(query.get("site"))?query.get("site"):"orbit";
const business=active!=="beacon";
const $=id=>document.getElementById(id);
$("mail").querySelector('a[href="/"]').href='/?site='+active;
if(business){
  $("changeSecret").href="/mail-setup?site="+active+"&mode=replace";
}else{
  $("changeSecret").remove();
}
const links={
  ...(business?{
    triage:["/crm?site="+active+"&view=register&panel=review","打开待核对来信"],
    example:["/operations?site="+active+"&view=orders","查看订单管理"],
    mail:["/mail-setup?site="+active,"添加云端邮箱"],operations:["/operations?site="+active+"&view=orders","打开订单管理"],
    correspondence:["/cloud-mail?site="+active,"打开云端邮箱"],"crm-reminders":["/crm?site="+active+"&view=due","打开跟进日程"],
    suppliers:["/crm?site="+active+"&view=quotes&tool=suppliers","打开供应商名单"],
    crm:["/crm?site="+active,"打开客户与询盘"],followups:["/followups?site="+active,"打开跟进提醒"],
    prospects:["/prospects?site="+active,"查看开发名单"],campaigns:["/campaigns?site="+active,"查看开发信记录"],
    quotes:["/crm?site="+active+"&view=quotes","打开报价管理"],prices:["/crm?site="+active+"&view=quotes","打开报价工具"]
  }:{}),
  home:["/?site="+active,"返回工作台"],storage:["/storage?site="+active,"打开存储管理"],
  bing:["/gsc-alerts?site="+active+"&engine=bing#bingSetup","打开 Bing 设置"],
  content:["/content?site="+active+"&kind=article","打开文章管理"],
  reports:["/seo?site="+active,"查看关键词报表"],backup:["/backups?site="+active,"打开云端备份"]};
const nav=sections.map((section,i)=>{
  const a=document.createElement("a");
  a.href="#"+section.id;
  a.textContent=String(i+1).padStart(2,"0")+"　"+section.dataset.title;
  $("chapters").append(a);
  if(links[section.id]){
    const link=document.createElement("a");
    link.className="cta";
    [link.href,link.textContent]=links[section.id];
    link.target="_blank";link.rel="noopener noreferrer";
    section.append(link);
  }
  return a;
});
const search=$("guideSearch");
const compact=matchMedia("(max-width:780px)");
const toggle=$("toggleChapters");
function showChapters(expanded){
  $("chapters").hidden=compact.matches&&!expanded;
  toggle.setAttribute("aria-expanded",String(!$("chapters").hidden));
  toggle.textContent=expanded?"收起目录":"展开目录";
}
toggle.onclick=()=>showChapters($("chapters").hidden);
compact.onchange=()=>showChapters(!!search.value);
showChapters(false);
const normalized=value=>value.toLowerCase().replace(/\s+/g,"");
function filter(){
  const term=normalized(search.value);
  let count=0;
  sections.forEach((s,i)=>{
    const show=!term||normalized(s.textContent).includes(term);
    if(show)count++;
    s.hidden=nav[i].hidden=!show;
    for(const d of s.querySelectorAll("details:not(.figure)"))d.open=!!term&&normalized(d.textContent).includes(term);
  });
  $("none").hidden=!!count;
  $("matches").textContent=term?"匹配 "+count+" 个章节":"";
  $("resetSearch").hidden=!term;
  showChapters(!!term&&count>0);
}
function selectTopic(){
  const id=location.hash.slice(1);
  const section=sections.find(s=>s.id===id);
  if(section?.hidden){search.value="";filter();}
  nav.forEach((a,i)=>{
    if(sections[i]===section)a.setAttribute("aria-current","location");
    else a.removeAttribute("aria-current");
  });
  if(section){
    showChapters(false);
    section.scrollIntoView({block:"start"});
    const link=nav[sections.indexOf(section)];
    if(!compact.matches&&link.offsetParent)$("chapters").parentElement.scrollTop=link.offsetTop-105;
  }
  if(id==="guideSearch")search.focus();
}
$("chapters").onclick=e=>{
  if(e.target.hash===location.hash)selectTopic();
};
const photo=$("guidePhoto");
const full=photo.querySelector("img");
const fit=$("photoFit");
fit.onclick=()=>{
  const fitted=full.classList.toggle("fit");
  fit.textContent=fitted?"原图大小":"适应宽度";
};
$("sections").addEventListener("click",event=>{
  const trigger=event.target.closest(".enlarge");
  if(!trigger)return;
  const image=trigger.querySelector("img");
  $("photoName").textContent=image.alt;
  full.src=image.src;
  full.alt=image.alt;
  full.classList.remove("fit");
  fit.textContent="适应宽度";
  $("photoTools").hidden=Number(image.getAttribute("width"))<=innerWidth*.96;
  photo.showModal();
  full.parentElement.scrollTo(0,0);
});
photo.querySelector("button").onclick=()=>photo.close();
photo.onclick=e=>{if(e.target===photo)photo.close();};
search.oninput=filter;
$("resetSearch").onclick=()=>{search.value="";filter();search.focus();};
document.addEventListener("keydown",e=>{
  if(e.key==="Escape"&&!document.querySelector("dialog[open]")&&search.value)$("resetSearch").click();
});
window.addEventListener("hashchange",selectTopic);
selectTopic();
