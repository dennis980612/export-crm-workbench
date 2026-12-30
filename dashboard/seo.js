"use strict";
const $ = id => document.getElementById(id);
const tools = {
  queries: ["搜索词", "GSC", "部分搜索词受隐私限制，明细可能不完整。", ["days"]],
  pages: ["热门页", "GSC", "对比各页面的搜索曝光、点击和平均位置。", ["days"]],
  metrics: ["历史指标", "GKP", "搜索量按市场统计，站点仅用于归档。", ["keyword", "market"]],
  ideas: ["相关词", "GKP", "按种子词查找同一市场的相关搜索。", ["keyword", "market"]],
  serp: ["搜索前十", "SerpApi", "查看 Google 自然搜索前十名。查询会使用账户额度。", ["keyword", "market", "device"]],
  speed: ["页面测速", "PageSpeed", "仅填本站路径，去掉网址参数和锚点。测速约需一两分钟。", ["path", "device"]],
  ga4: ["流量渠道", "GA4", "按渠道对比会话、互动和关键事件。", ["days"]]
};
const params = new URLSearchParams(location.search);
const sites = Array.from($("site").options, option => option.value);
const initialSite = params.get("site")?.toLowerCase();
const initialTool = params.get("tool")?.toLowerCase();
let tool = Object.hasOwn(tools, initialTool) ? initialTool : "queries";
let generation = 0;
let state = {reports: {}, status: {}};
let busy = false;
let activeReport, visibleRows = [], sortColumn = -1, direction = 0;
const numericColumns = {queries:[1,2,3,4],pages:[1,2,3,4],metrics:[1,3],ideas:[1,3],serp:[0],speed:[],ga4:[1,2,3,4]};

function updateLinks() {
  const site = $("site").value;
  const search = "?site=" + site + "&tool=" + tool;
  if (location.search !== search) history.replaceState(null, "", "/seo" + search + (location.hash==="#connect"?"#connect":""));
}

function element(tag, text) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

function svgPart(tag, attrs) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value);
  return node;
}

for (const [id, [name]] of Object.entries(tools)) {
  const button = element("button", name);
  button.dataset.tool = id;
  button.onclick = () => {
    if (tool === id) return;
    if (tool === "serp" || id === "serp") $("keyword").value = "";
    tool = id;
    updateLinks();
    resetSettings();
    render();
  };
  $("tools").append(button);
}

function lock(value) {
  busy = value;
  $("site").disabled = value;
  for (const control of document.querySelectorAll(".queryBody details button, .queryBody details input")) control.disabled = value;
  $("balance").disabled = value || !state.status.serp?.ready;
  for (const button of $("tools").children) button.disabled = value;
  for (const input of $("fields").querySelectorAll("input, textarea, select")) {
    input.disabled = value || !tools[tool][3].includes(input.id);
  }
  $("run").disabled = value || !state.status[tool]?.ready;
  $("query").setAttribute("aria-busy", value);
}

function message(text = "", error = false) {
  $("message").textContent = text;
  $("message").classList.toggle("error", error);
}

const providers={GSC:"gsc",GKP:"ads",GA4:"ga4",PageSpeed:"speed",SerpApi:"serp"};
const provider=()=>providers[tools[tool][1]];
function render() {
  const [, source, description, fields] = tools[tool];
  const status = state.status[tool] || {};
  for (const button of $("tools").children) {
    const id = button.dataset.tool;
    const s = state.status[id];
    const label = !s ? "状态未知" : s.error ? "上次查询失败" : !s.ready ? "未配置" : !s.last_success ? "待验证" : "已验证";
    button.title = tools[id][1] + " · " + label;
    button.dataset.state = label;
    button.setAttribute("aria-pressed", id === tool);
  }
  const label = $("tools").querySelector('[aria-pressed="true"]').dataset.state;
  $("status").textContent = $("status").dataset.state = label;
  $("query").dataset.tool = tool;
  $("toolTitle").textContent = {GSC:"Google Search Console",GKP:"Google 关键词规划师",GA4:"Google Analytics 4"}[source] || source;
  $("scope").textContent = description;
  const google=["gsc","ads","ga4"].includes(provider());
  $("googleSetup").hidden=!google;
  $("googleRemove").hidden=!status.connected;
  $("googleLabel").textContent=(status.connected?"更换或断开":"连接")+" "+source+" 授权";
  $("googleHelp").textContent=({
    gsc:"使用 webmasters.readonly 授权。验证所有已配置的站点后开始同步。",
    ads:"使用 adwords 授权。保存前将试查一次 example 的关键词历史指标，不创建广告。",
    ga4:"使用 analytics.readonly 授权及当前站点的数字属性 ID。会检查最近 90 天的本站访问记录。"
  })[provider()]||"";
  for(const id of ["googleCustomer","googleManager","googleProperty"]){
    const show=provider()===(id==="googleProperty"?"ga4":"ads");
    $(id).parentElement.hidden=!show;$(id).required=show&&id!=="googleManager";
  }
  $("configure").hidden = google;
  $("keyLabel").textContent="配置 "+source+" 密钥";
  $("keyHelp").textContent=tool==="speed"?"会对本站首页测速一次，验证成功后保存。":"保存前会在线核对账户余额，不执行关键词搜索。";
  $("removeKey").hidden=!status.connected;
  $("balance").hidden=tool!=="serp";
  $("propertySetup").hidden=tool!=="ga4"||!status.connected;
  $("unlinkProperty").hidden=!status.ready;
  if(tool==="ga4"&&status.connected&&!status.ready)$("propertySetup").open=true;
  if(!google&&!status.ready)$("configure").open=true;
  if(google&&location.hash==="#connect")$("googleSetup").open=true;
  for (const input of $("fields").querySelectorAll("input, textarea, select")) {
    input.parentElement.hidden = !fields.includes(input.id);
  }
  $("keywordLabel").textContent = tool === "serp" ? "搜索词" : "关键词 · 每行一个，最多 10 个";
  $("keyword").rows = tool === "serp" ? 1 : 2;
  $("runText").textContent = tool === "serp" ? "查询一次 · 使用额度" : "开始查询";
  if(status.enabled===false)message("请先在站点配置中填写有效域名"+(provider()==="gsc"?"及 GSC 资源":"")+"，重新部署后再连接。");
  else if (status.error) message(status.error + (status.last_success ? " 显示的是 " + status.last_success + " 保存的结果。" : ""), true);
  else if (!status.ready && state.status[tool]) message(tool === "serp" ? "请先配置密钥。" : "尚未配置，请检查云端授权和站点关联。");
  else message();
  renderReport(state.reports[tool]);
  lock(busy);
}

// Keep the original CSV values untouched. Unknown month formats stay as plain text.
const monthNames="JAN FEB MAR APR MAY JUN JUL AUG SEP OCT NOV DEC".split(" ");
function monthLabel(year,month) {
  return year.slice(2)+"."+String(monthNames.indexOf(month)+1).padStart(2,"0");
}
function monthChart(cell, text) {
  const months = text.split(" · ").map(s => /^(\d{4}) ([A-Z]{3}) (\d+|—)$/.exec(s));
  if (months.some(m => !m || !monthNames.includes(m[2]))) return;
  const max = Math.max(1, ...months.map(m => Number(m[3]) || 0));
  const chart = element("div", "");
  chart.className = max >= 100000 ? "volumes wide" : "volumes";
  for (const [,year,month,value] of months) {
    const column = element("div", "");
    const count = value === "—" ? value : Number(value).toLocaleString("en-US");
    const m = monthLabel(year,month).slice(-2);
    const height = 40 * (Number(value) || 0) / max;
    const svg = svgPart("svg", {viewBox:"0 0 20 40","aria-hidden":"true"});
    svg.append(svgPart("rect", {x:1, y:40-height, width:18, height}));
    column.title = year + " 年 " + m + " 月　" + count;
    column.append(element("b", count), svg, element("small", year.slice(2) + "." + m));
    chart.append(column);
  }
  cell.className = "month-cell";
  cell.replaceChildren(chart);
}

const resultArea = $("results").parentElement;
const scrollCheck = new ResizeObserver(() => {
  const scrolls = resultArea.scrollHeight > resultArea.clientHeight || resultArea.scrollWidth > resultArea.clientWidth;
  resultArea.tabIndex = scrolls ? 0 : -1;
});
scrollCheck.observe(resultArea);
scrollCheck.observe($("results"));

function renderReport(report) {
  if (report && (report.site !== $("site").value || report.tool !== tool ||
      !Array.isArray(report.columns) || !Array.isArray(report.rows) ||
      !report.rows.every(row=>Array.isArray(row) && row.length===report.columns.length))) {
    message("云端结果格式异常，请手动重新查询。",true);
    report = null;
  }
  if (activeReport !== report) resetView();
  activeReport = report;
  const table = $("results");
  table.replaceChildren();
  resultArea.hidden = !report?.rows.length;
  table.dataset.tool = tool;
  $("summary").hidden = !report;
  $("rowCount").hidden = !report;
  $("label").textContent = report && ["serp","speed"].includes(tool) ? report.title : "云端结果";
  visibleRows = [];
  $("csv").disabled = $("csvVisible").disabled = $("localTools").hidden = !report?.rows.length;
  $("gscFocus").hidden = $("gscStats").hidden = !["queries","pages"].includes(tool);
  $("gscRange").hidden = $("gscFocus").hidden || !report?.rows.length;
  $("gscStats").textContent = "";
  $("emptyResult").hidden = false;
  $("emptyResult").textContent = report ? "本次查询成功，未返回可显示的结果。" : "此站点尚无该工具的查询记录。";
  if (!report) {
    $("rowCount").textContent = $("created").textContent = $("metadata").textContent = "";
    return;
  }
  $("rowCount").textContent = "0 条";
  $("created").textContent = "更新于 " + report.created;
  $("metadata").textContent = report.note || "";
  if (!report.rows.length) return;
  const head = table.createTHead().insertRow();
  report.columns.forEach((column, index) => {
    const th = element("th", column);
    th.scope = "col";
    if (numericColumns[tool].includes(index)) {
      const button = element("button", column);
      button.dataset.sort = index;
      button.onclick = () => {
        const first = tool === "serp" || index === 4 ? 1 : -1;
        direction = sortColumn !== index ? first : direction === first ? -first : 0;
        sortColumn = direction ? index : -1;
        showRows();
      };
      th.replaceChildren(button);
    }
    head.append(th);
  });
  table.createTBody();
  showRows();
}

function resetView() {
  $("resultSearch").value = "";
  $("gscFocus").value = "all";
  $("minViews").value = $("maxRate").value = "";
  sortColumn = -1;
  direction = 0;
}

function compareRows(a,b) {
  const number = r => Number(String(r[sortColumn] ?? "").replace(/,|%/g,"").trim() || "—");
  const x=number(a), y=number(b);
  if (!Number.isFinite(x) || !Number.isFinite(y)) return Number.isFinite(y) - Number.isFinite(x);
  return (x-y)*direction;
}

function matchesSearch(row, search) {
  if (!search) return true;
  if (row.some(v=>String(v??"").toLowerCase().includes(search))) return true;
  if (tool!=="metrics" && tool!=="ideas") return false;
  const alias={HIGH:"高",MEDIUM:"中",LOW:"低"}[row[2]];
  if (search===alias) return true;
  if (/^\d{1,3}(,\d{3})+$/.test(search)) {
    const raw=search.replaceAll(",","");
    if ([row[1],row[4]].some(v=>String(v??"").includes(raw))) return true;
  }
  if (/^\d{2}\.\d{2}$/.test(search)) {
    return [...String(row[4]??"").matchAll(/(\d{4}) ([A-Z]{3}) /g)].some(m=>monthLabel(m[1],m[2])===search);
  }
  return false;
}
function pageLinks(cell,value) {
  const site=$("site").value;
  let url;
  try{url=new URL(value);}catch{return;}
  const config=window.tdBrands?.[site];
  if(!config||url.protocol!=="https:"||url.username||url.password||url.port||
     ![config.host,"www."+config.host].includes(url.hostname)||url.search||url.hash)return;
  const open=element("a","查看页面 ↗");
  open.href=url.href;
  const links=element("div","");
  links.className="page-links";
  links.append(open);
  const path=url.pathname;
  const kind=["article","product"].find(k=>config[k]&&path.startsWith(config[k])&&path.length>config[k].length);
  if(kind&&/^\/[a-z0-9_/-]+$/i.test(path)){
    const lookup=element("a","在内容库定位 ↗");
    lookup.href="/content?"+new URLSearchParams({site,kind,path});
    links.append(lookup);
  }
  for(const a of links.children){a.target="_blank";a.rel="noopener noreferrer";}
  cell.append(links);
}
function showRows() {
  if (!activeReport?.rows.length) return;
  const table = $("results"), body = table.tBodies[0];
  const search = $("resultSearch").value.trim().toLowerCase();
  const focus = $("gscFocus").value;
  const views=$("minViews"),ctr=$("maxRate");
  const valid=views.validity.valid&&ctr.validity.valid;
  visibleRows = activeReport.rows.filter(row => {
    if(!valid)return false;
    if(views.value!==""&&!(row[2]>=views.valueAsNumber))return false;
    if(ctr.value!==""&&!(row[2]>0&&row[1]*100<=row[2]*ctr.valueAsNumber))return false;
    if (focus==="zero" && !(row[2]>0 && row[1]===0)) return false;
    if (focus==="near" && !(row[4]>=4 && row[4]<=20)) return false;
    if (focus==="clicked" && !(row[1]>0)) return false;
    return matchesSearch(row,search);
  });
  if (direction) visibleRows.sort(compareRows);
  for (const button of table.tHead.querySelectorAll("button")) {
    const order = +button.dataset.sort === sortColumn ? (direction===1 ? "ascending" : "descending") : "none";
    button.parentElement.setAttribute("aria-sort", order);
    button.title = {none:"点击排序",ascending:"当前升序",descending:"当前降序"}[order];
  }
  const n = visibleRows.length;
  $("rowCount").textContent = (n===activeReport.rows.length ? n : n+" / "+activeReport.rows.length)+" 条";
  $("resetView").disabled = !search && !direction && focus==="all" && !views.value && !ctr.value && valid;
  $("csvVisible").disabled = !n;
  $("emptyResult").hidden = Boolean(n);
  resultArea.hidden = !n;
  $("emptyResult").textContent = valid?"当前条件无匹配项。可重置视图查看全部结果。":"最低曝光需为非负整数，最高点击率需为 0 到 100。";
  if (!$("gscStats").hidden && n) {
    const sum = i => visibleRows.reduce((acc,r) => acc+Number(r[i]),0);
    const clicks=sum(1), views=sum(2);
    $("gscStats").textContent = "当前行合计　"+clicks.toLocaleString("en-US")+" 点击　"+
      views.toLocaleString("en-US")+" 曝光　点击率 "+(views ? (100*clicks/views).toFixed(2)+"%" : "—");
  } else $("gscStats").textContent = "";
  body.replaceChildren();
  table.parentElement.scrollTop = 0;
  const maxExposure = ["queries","pages"].includes(tool) ? Math.max(0,...visibleRows.map(row => row[2])) : 0;
  for (const row of visibleRows) {
    const tr = body.insertRow();
    row.forEach((value, i) => {
      const cell = tr.insertCell();
      cell.dataset.label = activeReport.columns[i];
      cell.textContent = value ?? "—";
      if(i===0&&tool==="pages")pageLinks(cell,value);
      if (i > 0 && /^\d{4,}$/.test(value)) cell.textContent = Number(value).toLocaleString("en-US");
      if (i === 2 && maxExposure > 0) {
        const viz = svgPart("svg", {viewBox:"0 0 100 6",preserveAspectRatio:"none","aria-hidden":"true"});
        viz.append(svgPart("rect", {width:100*value/maxExposure,height:6}));
        const wrap = element("span", "");
        wrap.className = "impressions";
        wrap.append(viz, element("span", cell.textContent));
        cell.replaceChildren(wrap);
      }
      if (tool !== "metrics" && tool !== "ideas") return;
      if (i === 4 && typeof value === "string") monthChart(cell, value);
      if (i === 2 && ["HIGH","MEDIUM","LOW"].includes(value)) {
        const badge = element("span", {HIGH:"高", MEDIUM:"中", LOW:"低"}[value]);
        badge.className = "competition " + value;
        badge.title = value;
        cell.replaceChildren(badge);
      }
    });
  }
}

$("resultSearch").oninput = showRows;
$("gscFocus").onchange = showRows;
$("minViews").oninput=$("maxRate").oninput=showRows;
$("lookCloser").onclick=()=>{
  $("gscFocus").value="near";
  $("minViews").value="20";
  $("maxRate").value="2";
  sortColumn=2;direction=-1;
  showRows();
};
$("resetView").onclick = () => {resetView(); showRows(); $("resultSearch").focus();};

async function request(path, body) {
  let response, result;
  try {
    response = await fetch(path, body ? {
      method: "POST",cache:"no-store",redirect:"error",
      headers: {"Content-Type":"application/json", "X-ExportCRM":"1"},
      body: JSON.stringify(body)
    } : {});
    result = await response.json();
  } catch {
    throw new Error("无法读取云端服务的响应，请先核对已保存的记录。");
  }
  if (!response.ok) throw new Error(result.error || "请求失败，请稍后重试。");
  return result;
}

function resetSettings() {
  for (const settings of document.querySelectorAll(".queryBody details")) {
    settings.open = false;
    settings.querySelector("form").reset();
  }
}

async function load() {
  const version = ++generation;
  if (!sites.includes($("site").value)) $("site").value = sites[0];
  const site = $("site").value;
  updateLinks();
  lock(true);
  $("feedback").hidden = false;
  $("feedback").textContent = "正在读取云端记录…";
  resetSettings();
  $("query").reset();
  state = {reports: {}, status: {}};
  render();
  try {
    const result = await request("/api/seo?site=" + site);
    if (version !== generation) return;
    if (!result?.status || !result.reports) throw new Error();
    state = result;
    $("feedback").hidden = true;
    render();
    return true;
  } catch {
    if (version !== generation) return;
    state = {reports: {}, status: {}};
    render();
    $("feedback").hidden = false;
    $("feedback").textContent = "无法读取云端记录，请核对登录状态后刷新页面。";
  } finally {
    if (version === generation) lock(false);
  }
}

$("site").onchange = load;
window.addEventListener("pagehide", resetSettings);
async function update(path, fields, progress) {
  if (busy) return;
  const version = generation;
  lock(true);
  message(progress);
  try {
    const result = await request(path, fields);
    if (version !== generation) return;
    if (path !== "/api/serp-balance" && !(await load())) return;
    message(result.message);
  } catch (error) {
    if (version === generation) message(error.message, true);
  } finally {
    if (version === generation) lock(false);
  }
}

function manage(action,fields={}) {
  return update("/api/seo",{site:$("site").value,provider:provider(),action,confirmed:true,...fields},
    action==="connect"?"正在验证授权，请稍候…":"正在解除连接…");
}
$("googleForm").onsubmit = event => {
  event.preventDefault();
  const fields={client_id:$("googleClient").value.trim(),client_secret:$("googleSecret").value.trim(),
    refresh_token:$("googleRefresh").value.trim()};
  if(provider()==="ads")Object.assign(fields,{
    customer_id:$("googleCustomer").value.trim(),login_customer_id:$("googleManager").value.trim()});
  if(provider()==="ga4")fields.property=$("googleProperty").value.trim();
  event.target.reset();
  if(!confirm("确认验证并保存 "+tools[tool][1]+" 的共享凭据？"+(provider()==="ga4"?"更换账户后会重设各站属性关联并清空旧 GA4 查询缓存。":"成功后将替换原连接。")))return;
  manage("connect",fields);
};
$("googleRemove").onclick=$("removeKey").onclick=()=>{
  if(confirm("确认从本工作台断开所有站点的 "+tools[tool][1]+" 连接？保留历史报表。"))manage("disconnect");
};
$("unlinkProperty").onclick=()=>{
  if(confirm("解除本站属性并清除本站旧 GA4 查询缓存？其他站点不受影响。"))manage("unlink");
};
$("credentials").onsubmit = event => {
  event.preventDefault();
  const key = $("serpKey").value.trim();
  $("serpKey").value = "";
  if (!key) return message("请输入有效密钥。", true);
  if(!confirm("确认验证并保存 "+tools[tool][1]+" 密钥？已配置的密钥会被替换，三站共用。"))return;
  if(tool==="speed")return manage("connect",{key});
  update("/api/serp-key", {key,confirmed:true}, "正在保存密钥…");
};
$("propertyForm").onsubmit = event => {
  event.preventDefault();
  update("/api/ga-property", {site:$("site").value, property:$("property").value.trim()}, "正在关联 GA4 属性…");
};
$("balance").onclick = () => update("/api/serp-balance", {}, "正在查询 SerpApi 余额…");

$("query").onsubmit = async event => {
  event.preventDefault();
  if (busy || !state.status[tool]?.ready) return;
  const version = generation;
  const body = {site: $("site").value, tool};
  for (const field of tools[tool][3]) body[field] = field === "days" ? Number($(field).value) : $(field).value.trim();
  if (body.keyword !== undefined) {
    const words = body.keyword.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    if (!words.length) return message("请输入关键词。", true);
    if (tool === "serp" && words.length !== 1) return message("请每次只查询一个搜索词。", true);
    if (words.length > 10) return message("每次最多输入 10 个关键词。", true);
    if (words.some(word => word.length>150)) return message("每个关键词最多 150 个字符。", true);
    if (tool === "serp" && !confirm("将在线查询一次 Google 自然结果，可能消耗 SerpApi 额度。\n"+
        words[0]+" · "+$("market").selectedOptions[0].text+" · "+$("device").selectedOptions[0].text+"\n确认查询？")) return;
    if (tool === "serp") body.confirmed = true;
    body.keyword = words.join("\n");
  }
  lock(true);
  message("正在查询 " + tools[tool][1] + "…");
  try {
    const report = await request("/api/seo", body);
    if (version !== generation) return;
    state.reports[tool] = report;
    state.status[tool] = {...state.status[tool],ready:true, last_success:report.created, error:""};
    render();
    message(report.rows.length ? "已更新并保存到云端。" : "查询完成。已保存本次 0 行结果。");
  } catch (error) {
    if (version !== generation) return;
    state.status[tool].error = error.message;
    render();
  } finally {
    if (version === generation) lock(false);
  }
};

function downloadCSV(current) {
  const report = activeReport;
  const rows = current ? visibleRows : report?.rows;
  if (!rows?.length) return;
  const quote = value => {
    let text = String(value ?? "");
    if (typeof value === "string" && /^\s*[=+@-]/.test(text)) text = "'" + text;
    return '"' + text.replaceAll('"', '""') + '"';
  };
  const content = [report.columns, ...rows].map(row => row.map(quote).join(",")).join("\r\n");
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob(["\ufeff", content], {type:"text/csv;charset=utf-8"}));
  link.download = [report.site, report.tool, report.created.slice(0,10)].join("-") + (current ? "-view.csv" : ".csv");
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 2000);
}

$("csv").onclick = () => downloadCSV(false);
$("csvVisible").onclick = () => downloadCSV(true);

$("site").value = initialSite || sites[0];
load();

