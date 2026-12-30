export const defaults=Object.freeze({dropPct:30,risePct:50,minImpressions:50,minClicks:5,positionLoss:3});
const limits={
  dropPct:['下降百分比',100],risePct:['增长百分比',1000],minImpressions:['最低曝光',100000],
  minClicks:['最低点击',100000],positionLoss:['排名下降位数',100]
};
export function settings(input){
  if(!input||typeof input!=='object'||Array.isArray(input)||Object.keys(input).some(k=>!Object.hasOwn(limits,k)))
    throw Error('请提交完整的五项预警规则。');
  const result={};
  for(const [key,[label,max]] of Object.entries(limits)){
    const n=input[key];
    if(!Object.hasOwn(input,key)||!Number.isInteger(n)||n<1||n>max)throw Error(label+'须为 1 至 '+max+' 的整数。');
    result[key]=n;
  }
  return result;
}

function index(rows){
  const result=new Map();
  for(const row of rows){
    if(!Array.isArray(row?.keys)||row.keys.length!==1)continue;
    const [key]=row.keys;
    if(typeof key!=='string'||!key.trim())continue;
    const {impressions,clicks,position}=row;
    // A single GSC dimension must have one unambiguous observation per key.
    if(result.has(key)||!Number.isSafeInteger(impressions)||!Number.isSafeInteger(clicks)||
       impressions<0||clicks<0||clicks>impressions)result.set(key,null);
    else result.set(key,{impressions,clicks,position:impressions&&Number.isFinite(position)&&position>=1?position:null});
  }
  return result;
}
const priority={high:0,medium:1,opportunity:2};

export function compare(dimension,previous,current,config=defaults){
  if(!['page','query'].includes(dimension))throw Error('仅支持页面或搜索词比较。');
  if(!Array.isArray(previous)||!Array.isArray(current))throw Error('请提供上期和本期的搜索数据。');
  const {dropPct,risePct,minImpressions,minClicks,positionLoss}=settings(config);
  const now=index(current),events=[];
  for(const [key,before] of index(previous)){
    const after=now.get(key);
    if(!before||!after||before.impressions<minImpressions)continue;
    const add=(kind,level,reasons)=>events.push({kind,level,dimension,key,before,after,reasons});
    if(dimension==='page'&&after.impressions===0){
      add('zero','high',['本期曝光为零']);
      continue;
    }
    const drops=[],rises=[];
    function change(metric,label){
      const base=before[metric],diff=after[metric]-base;
      // Compare before formatting so rounded percentages cannot trigger alerts.
      if(dimension==='page'&&-diff*100>=base*dropPct)drops.push(label+'下降 '+(-diff*100/base).toFixed(1)+'%');
      if(diff*100>=base*risePct)rises.push(label+'增长 '+(diff*100/base).toFixed(1)+'%');
    }
    change('impressions','曝光');
    const clicksEligible=before.clicks>=minClicks;
    if(clicksEligible)change('clicks','点击');
    if(drops.length){
      const lostClicks=clicksEligible&&(before.clicks-after.clicks)*100>=before.clicks*dropPct;
      add('drop',lostClicks?'high':'medium',drops);
      continue;
    }
    if(dimension==='query'&&after.impressions>=minImpressions&&before.position!==null&&after.position!==null){
      const loss=after.position-before.position;
      const leftTopTen=before.position<=10&&after.position>10;
      const risks=[];
      if(leftTopTen)risks.push('平均排名跌出前 10');
      if(loss>=positionLoss-1e-9)risks.push('平均排名下降 '+loss.toFixed(1)+' 位');
      if(risks.length){
        add('rank',leftTopTen?'high':'medium',risks);
        continue;
      }
      if(before.position>20&&after.position>=11&&after.position<=20)rises.push('平均排名升至第 11–20 位');
    }
    if(rises.length)add('rise','opportunity',rises);
  }
  return events.sort((a,b)=>priority[a.level]-priority[b.level]||
    b.before.clicks-a.before.clicks||b.before.impressions-a.before.impressions||a.key.localeCompare(b.key));
}
