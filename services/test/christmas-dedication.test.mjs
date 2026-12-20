import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {createChristmasDedication} from '../src/christmas-dedication.mjs';
const BASE='https://link.philipp-paulik.de', PATH='/weihnachten';
const sample=Buffer.from('%PDF-1.7\nsynthetic fixture; not an actual voucher\n');
const code='Z'.repeat(43), id='b'.repeat(32);
const hash=value=>createHash('sha256').update(value).digest('hex');
const design='<!doctype html><html><body><button class="cta" type="button" aria-disabled="true">Öffnen</button><p class="quiet">Vorschau · noch ohne Download</p></body></html>';
function build({publicFile=false,alteredFile=false,wrongDraft=false}={}) {
  const hits=[];
  const route=createChristmasDedication({tokenDigest:hash(code),fileId:id,voucherDigest:hash(sample),designDigest:hash(design),store:{async get(sql,site,fileId){
    hits.push(sql);
    assert.equal(site,'philipp-paulik.de');
    if(sql.startsWith('SELECT custom_html'))return {custom_html:wrongDraft?design+'x':design};
    assert.match(sql,/shared=0/);assert.equal(fileId,id);
    if(publicFile)return undefined;
    return {content:alteredFile?Buffer.concat([sample,Buffer.from('x')]):sample};
  },async run(sql,...args){assert.match(sql,/christmas_dedication_visits/);assert.deepEqual(args,['philipp-paulik.de']);hits.push(sql);}}});
  const visit=(path,options)=>route(new Request(BASE+path,options));
  const download=(extra={})=>visit(PATH+'/gutschein',{method:'POST',headers:{origin:BASE,authorization:'Bearer '+code},...extra});
  return {hits,route,visit,download};
}
test('public URL only delivers the design; fragment never used in requests',async()=>{
  const x=build(), r=await x.visit(PATH); const txt=await r.text();
  assert.equal(r.status,200);
  assert.match(r.headers.get('cache-control'),/no-store/);
  assert.equal(r.headers.get('referrer-policy'),'no-referrer');
  assert.match(r.headers.get('content-security-policy'),/frame-ancestors 'none'/);
  assert.match(txt,/id="gift"[^>]*hidden style="display:none" disabled aria-disabled/);
  assert.match(txt,/<p[^>]*id="gift-status"[^>]*>[^<]*scannt bitte den QR-Code auf eurer Weihnachtskarte/);assert.ok(!txt.includes(code));assert.ok(!txt.includes(sample.toString()));
  assert.equal((await x.visit(PATH+'/gutschein')).status,404);
  assert.equal((await x.visit(PATH+'?t='+code)).status,404);
  assert.equal(x.hits.length,1,'without token no file lookup');
  assert.equal((await x.route(new Request('https://m.philipp-paulik.de'+PATH))).status,404);
});
test('exact origin and private file required, invalid inputs never retrieve PDF bytes',async()=>{
  const x=build();
  for(const args of [{headers:{origin:BASE}},{headers:{origin:BASE,authorization:'Bearer '+'a'.repeat(43)}},{headers:{origin:'https://outside.example.test',authorization:'Bearer '+code}},{body:'invalid'}]) assert.equal((await x.download(args)).status,404);
  assert.equal(x.hits.length,0);
  assert.equal((await build({publicFile:true}).download()).status,404);
  assert.equal((await build({alteredFile:true}).download()).status,404);
  assert.equal((await build({wrongDraft:true}).visit(PATH)).status,404);
});
test('recipient download returns exact fixture attachment with no-cache headers',async()=>{
  const x=build(), r=await x.download();assert.equal(r.status,200);assert.equal(r.headers.get('content-type'),'application/pdf');assert.match(r.headers.get('content-disposition'),/^attachment;/);assert.deepEqual(Buffer.from(await r.arrayBuffer()),sample);
});

 test('aggregate tracks only valid recipient visits, not the private PDF download',async()=>{
  const x=build();
  await x.visit(PATH); await x.download();
  assert.equal((await x.visit(PATH+'/aufruf',{method:'POST',headers:{origin:BASE}})).status,404);
  assert.equal(x.hits.filter(s=>s.includes('christmas_dedication_visits')).length,0);
  const ok=await x.visit(PATH+'/aufruf',{method:'POST',headers:{origin:BASE,authorization:'Bearer '+code}});
  assert.equal(ok.status,204);assert.equal(x.hits.filter(s=>s.includes('christmas_dedication_visits')).length,1);
 });
