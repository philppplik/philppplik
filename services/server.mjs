// Wasmer Edge entry for the philipp-paulik.de tools. Wraps the same Fetch handler that ran on
// Netlify (netlify/functions/tools.mjs) in a Node http server. Database: Wasmer Postgres (DB_* env).
import http from 'node:http';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import pg from 'pg';
import {readSession} from './src/sessions.mjs';
import {PostgresStore,schema} from './src/postgres.mjs';
import {createService} from './src/service.mjs';
import {createGA4Client} from './src/ga4.mjs';
import {analyticsProxy,setUnlockEnabled} from './src/analytics-proxy.mjs';
import {createGaData} from './src/ga-data.mjs';
import {createContentService,contentSchema,vpathsSchema} from './src/content.mjs';
import {createNewsletter,newsletterSchema} from './src/newsletter.mjs';
import {createResendMailer} from './src/resend-mailer.mjs';
import {maintain} from './src/maintenance.mjs';
import {createChristmasDedication,christmasCounterSchema} from './src/christmas-dedication.mjs';
const SITE='philipp-paulik.de';
const ROLES=['analytics','static','l','blog','lp','ads','m'];
const verifier=JSON.parse(process.env.TOOLS_VERIFIER||'null');
if(!verifier||!/^[a-f0-9]{32}$/.test(verifier.salt)||!/^[a-f0-9]{128}$/.test(verifier.hash))throw new Error('Invalid TOOLS_VERIFIER');
const pool=new pg.Pool({host:process.env.DB_HOST,port:Number(process.env.DB_PORT),database:process.env.DB_NAME,user:process.env.DB_USERNAME,password:process.env.DB_PASSWORD,
 // TLS on; the Wasmer DB certificate comes from a private CA, so chain verification is off.
 ssl:{rejectUnauthorized:false},max:3,connectionTimeoutMillis:10000,idleTimeoutMillis:10000});
pool.on('error',()=>console.warn('Database idle connection dropped'));
const giftEnabled=[process.env.CHRISTMAS_TOKEN_DIGEST,process.env.CHRISTMAS_PRIVATE_FILE_ID,process.env.CHRISTMAS_PRIVATE_PDF_DIGEST,process.env.CHRISTMAS_DRAFT_DIGEST].every(Boolean);
if(process.env.DB_INIT==='true')for(const s of [schema,contentSchema,vpathsSchema,newsletterSchema,...(giftEnabled?[christmasCounterSchema]:[])])await pool.query(s);
const store=new PostgresStore(pool),assets={},contentAssets={},cwd=process.cwd();
for(const [name,type] of [['content.css','text/css'],['content.js','text/javascript'],['richtext.js','text/javascript']])contentAssets['/'+name]={body:readFileSync(join(cwd,'public',name),'utf8'),type};
contentAssets['/inter-tight.woff2']={body:readFileSync(join(cwd,'public','inter-tight.woff2')),type:'font/woff2'};
const content=createContentService({store,site:SITE,authenticate:async req=>!!await readSession(req,store,SITE),managementHTML:readFileSync(join(cwd,'public/content.html'),'utf8'),managementAssets:contentAssets,vendorDir:join(cwd,'public','vendor')});
assets['/inter-tight.woff2']={body:readFileSync(join(cwd,'public','inter-tight.woff2')),type:'font/woff2'};
for(const [name,type] of [['manage.css','text/css'],['studio.css','text/css'],['manage.js','text/javascript'],['studio.js','text/javascript']])assets['/'+name]={body:readFileSync(join(cwd,'public',name),'utf8'),type};
const gaData=createGaData({password:process.env.GA_DASHBOARD_PASSWORD});setUnlockEnabled(!!gaData);
const newsFrom=process.env.NEWSLETTER_FROM||'';
const newsletter=createNewsletter({store,site:SITE,mailer:createResendMailer({apiKey:process.env.RESEND_API_KEY||'',from:newsFrom}),allowSend:process.env.NEWSLETTER_ALLOW_SEND==='1',from:newsFrom,publicBase:process.env.NEWSLETTER_PUBLIC_BASE||'https://m.philipp-paulik.de',webhookSecret:process.env.RESEND_WEBHOOK_SECRET||''});
const ga4=createGA4Client({credentials:process.env.GA4_SA_JSON,propertyId:process.env.GA4_PROPERTY_ID});
const handler=createService({ga4,store,enabled:true,modern:true,clickCounting:true,sites:{[SITE]:{enabled:true,verifier}},studioHTML:readFileSync(join(cwd,'public/studio.html'),'utf8'),managementHTML:readFileSync(join(cwd,'public/manage.html'),'utf8'),managementAssets:assets,analytics:analyticsProxy,gaData,content,newsletter,newsletterPublic:false});
const gift=createChristmasDedication({store,tokenDigest:process.env.CHRISTMAS_TOKEN_DIGEST,fileId:process.env.CHRISTMAS_PRIVATE_FILE_ID,voucherDigest:process.env.CHRISTMAS_PRIVATE_PDF_DIGEST,designDigest:process.env.CHRISTMAS_DRAFT_DIGEST});
const probeHost=process.env.PROBE_HOST; // only for testing on *.wasmer.app
let lastMaintenance=0;
http.createServer(async(rq,rs)=>{
 try{
  let host=String(rq.headers.host||'').split(':')[0].toLowerCase();
  if(host==='link.'+SITE){
    if(!gift||rq.headers['transfer-encoding']||Number(rq.headers['content-length']||0)!==0||!rq.url.startsWith('/')){rs.writeHead(404,{'cache-control':'private, no-store'});return rs.end();}
    const res=await gift(new Request('https://'+host+rq.url,{method:rq.method,headers:rq.headers}));
    rs.writeHead(res.status,Object.fromEntries(res.headers));return rs.end(Buffer.from(await res.arrayBuffer()));
  }
  if(gift&&host==='m.'+SITE&&rq.method==='GET'&&rq.url==='/api/weihnachten-zugriffe'){
    const headers={'cache-control':'private, no-store','content-type':'application/json; charset=utf-8','x-robots-tag':'noindex','x-content-type-options':'nosniff','x-frame-options':'DENY'};
    const auth=await readSession(new Request('https://'+host+rq.url,{headers:rq.headers}),store,SITE);
    if(!auth){rs.writeHead(401,headers);return rs.end(JSON.stringify({error:'Studio-Anmeldung erforderlich.'}));}
    const row=await store.get('SELECT visits FROM christmas_dedication_visits WHERE site=?',SITE);
    rs.writeHead(200,headers);return rs.end(JSON.stringify({weihnachtslinkAufrufe:Number(row?.visits||0)}));
  }
  if(probeHost&&host.endsWith('.wasmer.app')){const want=String(rq.headers['x-probe-host']||'');host=want&&want.endsWith('.'+SITE)&&/^[a-z]+\.[a-z.-]+$/.test(want)?want:probeHost;}
  if(!ROLES.some(r=>host===r+'.'+SITE)){rs.writeHead(404,{'content-type':'text/plain'});return rs.end('Not found');}
  const headers=new Headers();for(const[k,v]of Object.entries(rq.headers)){if(['host','x-probe-host','x-forwarded-host','x-forwarded-proto','x-forwarded-port'].includes(k))continue;headers.set(k,Array.isArray(v)?v.join(', '):v);}
  const body=['GET','HEAD'].includes(rq.method)?undefined:await new Promise((ok,no)=>{const c=[];rq.on('data',d=>c.push(d));rq.on('end',()=>ok(Buffer.concat(c)));rq.on('error',no);});
  if(rq.url.startsWith('/api/')&&Date.now()-lastMaintenance>3600000){lastMaintenance=Date.now();await maintain(store);}
  const res=await handler(new Request('https://'+host+rq.url,{method:rq.method,headers,body}));
  const out={};res.headers.forEach((v,k)=>{out[k]=v;});
  const sc=res.headers.getSetCookie?.();if(sc?.length)out['set-cookie']=sc;
  rs.writeHead(res.status,out);rs.end(Buffer.from(await res.arrayBuffer()));
 }catch(e){console.error('request failed',e?.code||e?.name);rs.writeHead(503,{'content-type':'text/plain'});rs.end('Dienst vorübergehend nicht erreichbar. Bitte später erneut versuchen.');}
}).listen(Number(process.env.PORT||8080),'0.0.0.0');
