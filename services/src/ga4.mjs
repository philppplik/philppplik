// Native GA4 reader for the m.* studios. Read-only, no dependencies, free (GA4 Data API quota).
// Needs GA4_SA_JSON (service account with Viewer on the property) and GA4_PROPERTY_ID.
// Without both, the studio reports "not connected". It never shows zeros instead of missing data.
import {createSign} from 'node:crypto';

const b64u=v=>Buffer.from(v).toString('base64url');
const API='https://analyticsdata.googleapis.com/v1beta/properties/';
const TZ='Europe/Berlin';

export function parseCredentials(raw){
 if(!raw)return null;
 try{const c=typeof raw==='string'?JSON.parse(raw):raw;return c.client_email&&c.private_key?c:null;}catch{return null;}
}

export function createGA4Client({credentials,propertyId,fetcher=fetch,now=()=>Date.now(),ttl=300000}={}){
 const cred=parseCredentials(credentials);
 if(!cred||!/^\d{5,15}$/.test(String(propertyId||'')))return null;
 let token=null,tokenExp=0,cached=null;
 async function accessToken(){
  if(token&&tokenExp>now()+60000)return token;
  const iat=Math.floor(now()/1000);
  const head=b64u(JSON.stringify({alg:'RS256',typ:'JWT'}));
  const claim=b64u(JSON.stringify({iss:cred.client_email,scope:'https://www.googleapis.com/auth/analytics.readonly',aud:'https://oauth2.googleapis.com/token',iat,exp:iat+3000}));
  const sig=createSign('RSA-SHA256').update(head+'.'+claim).sign(cred.private_key,'base64url');
  const r=await fetcher('https://oauth2.googleapis.com/token',{method:'POST',headers:{'content-type':'application/x-www-form-urlencoded'},body:new URLSearchParams({grant_type:'urn:ietf:params:oauth:grant-type:jwt-bearer',assertion:head+'.'+claim+'.'+sig}),signal:AbortSignal.timeout(10000)});
  if(!r.ok)throw new Error('token');
  const j=await r.json();token=j.access_token;tokenExp=now()+(Number(j.expires_in)||3000)*1000;return token;
 }
 async function call(path,body){
  const r=await fetcher(API+propertyId+path,{method:'POST',headers:{authorization:'Bearer '+await accessToken(),'content-type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(15000)});
  if(!r.ok)throw new Error('ga4 '+r.status);
  return r.json();
 }
 const m=names=>names.map(name=>({name}));
 const d=names=>names.map(name=>({name}));
 async function fetchRaw(){
  const b1=await call(':batchRunReports',{requests:[
   {dateRanges:[{startDate:'59daysAgo',endDate:'today'}],dimensions:d(['date']),metrics:m(['activeUsers','sessions','screenPageViews','engagedSessions','newUsers','userEngagementDuration']),orderBys:[{dimension:{dimensionName:'date'}}],limit:100},
   {dateRanges:[{startDate:'28daysAgo',endDate:'today'}],dimensions:d(['dateHour']),metrics:m(['screenPageViews','activeUsers']),orderBys:[{dimension:{dimensionName:'dateHour'}}],limit:1000},
   {dateRanges:[{startDate:'6daysAgo',endDate:'today'}],dimensions:d(['pagePath']),metrics:m(['screenPageViews','activeUsers','userEngagementDuration']),orderBys:[{metric:{metricName:'screenPageViews'},desc:true}],limit:15},
   {dateRanges:[{startDate:'27daysAgo',endDate:'today'}],dimensions:d(['sessionDefaultChannelGroup']),metrics:m(['sessions','engagedSessions']),orderBys:[{metric:{metricName:'sessions'},desc:true}],limit:10},
   {dateRanges:[{startDate:'27daysAgo',endDate:'today'}],dimensions:d(['sessionSource']),metrics:m(['sessions']),orderBys:[{metric:{metricName:'sessions'},desc:true}],limit:10}]});
  const b2=await call(':batchRunReports',{requests:[
   {dateRanges:[{startDate:'27daysAgo',endDate:'today'}],dimensions:d(['deviceCategory']),metrics:m(['activeUsers']),orderBys:[{metric:{metricName:'activeUsers'},desc:true}],limit:5},
   {dateRanges:[{startDate:'27daysAgo',endDate:'today'}],dimensions:d(['country']),metrics:m(['activeUsers']),orderBys:[{metric:{metricName:'activeUsers'},desc:true}],limit:8},
   {dateRanges:[{startDate:'27daysAgo',endDate:'today'}],dimensions:d(['eventName']),metrics:m(['eventCount']),orderBys:[{metric:{metricName:'eventCount'},desc:true}],limit:25}]});
  let realtime=null;
  try{const rt=await call(':runRealtimeReport',{metrics:m(['activeUsers'])});realtime=Number(rt.rows?.[0]?.metricValues?.[0]?.value??0);}catch{realtime=null;}
  return {reports:[...(b1.reports||[]),...(b2.reports||[])],realtime};
 }
 return async function get({force=false}={}){
  if(!force&&cached&&cached.exp>now())return cached.value;
  const value=summarize(await fetchRaw(),now());
  cached={value,exp:now()+ttl};return value;
 };
}

const rowsOf=rep=>(rep?.rows||[]).map(r=>({d:r.dimensionValues.map(v=>v.value),m:r.metricValues.map(v=>Number(v.value))}));
const sum=a=>a.reduce((x,y)=>x+y,0);
const pct=(a,b)=>b>0?Math.round((a-b)/b*1000)/10:null;
const parts=(ms)=>Object.fromEntries(new Intl.DateTimeFormat('en-GB',{timeZone:TZ,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',hourCycle:'h23',minute:'2-digit'}).formatToParts(ms).map(p=>[p.type,p.value]));

export function summarize(raw,nowMs=Date.now()){
 const [daily,hourly,pages,channels,sources,devices,countries,events]=raw.reports.map(rowsOf);
 const p=parts(nowMs),todayKey=`${p.year}${p.month}${p.day}`,hourNow=Number(p.hour);
 const dayMap=new Map(daily.map(r=>[r.d[0],r.m]));
 const keys=[];for(let i=59;i>=0;i--){const t=new Date(Date.UTC(+p.year,+p.month-1,+p.day-i));keys.push(t.toISOString().slice(0,10).replaceAll('-',''));}
 const series=keys.map(k=>({day:k,users:dayMap.get(k)?.[0]??0,sessions:dayMap.get(k)?.[1]??0,views:dayMap.get(k)?.[2]??0,engaged:dayMap.get(k)?.[3]??0,newUsers:dayMap.get(k)?.[4]??0,seconds:dayMap.get(k)?.[5]??0}));
 const win=(from,to)=>series.slice(from,to);
 const agg=s=>({users:sum(s.map(x=>x.users)),sessions:sum(s.map(x=>x.sessions)),views:sum(s.map(x=>x.views)),engaged:sum(s.map(x=>x.engaged)),newUsers:sum(s.map(x=>x.newUsers)),seconds:sum(s.map(x=>x.seconds))});
 // Complete days only for period comparisons (exclude today).
 const last7=agg(win(52,59)),prev7=agg(win(45,52)),last28=agg(win(31,59)),prev28=agg(win(3,31));
 const kpi=(a,b)=>({sessions:a.sessions,sessionsDelta:pct(a.sessions,b.sessions),views:a.views,viewsDelta:pct(a.views,b.views),users:a.users,usersDelta:pct(a.users,b.users),
  engagementRate:a.sessions?Math.round(a.engaged/a.sessions*1000)/10:null,engagementRatePrev:b.sessions?Math.round(b.engaged/b.sessions*1000)/10:null,
  avgSeconds:a.users?Math.round(a.seconds/a.users):null,newUsersShare:a.users?Math.round(a.newUsers/a.users*1000)/10:null});
 // Today so far vs same weekday, last 4 weeks, cumulative by hour.
 const byDay=new Map();
 for(const r of hourly){const day=r.d[0].slice(0,8),h=Number(r.d[0].slice(8));(byDay.get(day)||byDay.set(day,new Array(24).fill(0)).get(day))[h]=r.m[0];}
 const cum=a=>{let s=0;return a.map(v=>s+=v);};
 const today=cum(byDay.get(todayKey)||new Array(24).fill(0));
 const prior=[];for(let w=1;w<=4;w++){const t=new Date(Date.UTC(+p.year,+p.month-1,+p.day-7*w)).toISOString().slice(0,10).replaceAll('-','');if(byDay.has(t))prior.push(cum(byDay.get(t)));}
 const typical=[],low=[],high=[];
 for(let h=0;h<24;h++){const v=prior.map(a=>a[h]);typical.push(v.length?Math.round(sum(v)/v.length):null);low.push(v.length?Math.min(...v):null);high.push(v.length?Math.max(...v):null);}
 const soFar=today[hourNow],usual=typical[hourNow];
 const status=usual==null||!prior.length?'zu wenig Daten':soFar<low[hourNow]?'unter üblich':soFar>high[hourNow]?'über üblich':'im Üblichen';
 const projected=usual&&typical[23]?Math.round(soFar/Math.max(usual,1)*typical[23]):null;
 const top=(rows,i=0)=>rows.map(r=>({name:r.d[0],value:r.m[i]}));
 return {
  generated:new Date(nowMs).toISOString(),timezone:TZ,realtime:raw.realtime,
  today:{hour:hourNow,soFar,typicalNow:usual,low:low[hourNow],high:high[hourNow],status,deltaVsTypical:pct(soFar,usual),projected,typicalDay:typical[23],curve:today.slice(0,hourNow+1),typicalCurve:typical,lowCurve:low,highCurve:high,sampleWeeks:prior.length},
  kpi7:kpi(last7,prev7),kpi28:kpi(last28,prev28),
  series:series.slice(-28).map(x=>({day:`${x.day.slice(0,4)}-${x.day.slice(4,6)}-${x.day.slice(6)}`,views:x.views,users:x.users,sessions:x.sessions})),
  pages:pages.map(r=>({path:r.d[0],views:r.m[0],users:r.m[1],avgSeconds:r.m[1]?Math.round(r.m[2]/r.m[1]):null})),
  channels:channels.map(r=>({name:r.d[0],sessions:r.m[0],engagementRate:r.m[0]?Math.round(r.m[1]/r.m[0]*1000)/10:null})),
  sources:top(sources),devices:top(devices),countries:top(countries),events:top(events)
 };
}
