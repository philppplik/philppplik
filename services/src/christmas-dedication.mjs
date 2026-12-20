import {createHash,timingSafeEqual} from 'node:crypto';
const SITE='philipp-paulik.de', HOST='link.philipp-paulik.de', PATH='/weihnachten';
const MAX_PDF=4*1024*1024;
const SHA=/^[a-f0-9]{64}$/;
export const christmasCounterSchema="CREATE TABLE IF NOT EXISTS christmas_dedication_visits (site TEXT PRIMARY KEY, visits BIGINT NOT NULL)";
const plain=Buffer.from('%PDF-');
const HASH=value=>createHash('sha256').update(value).digest();
const sec={
 'cache-control':'private, no-store, max-age=0', 'referrer-policy':'no-referrer',
 'x-robots-tag':'noindex, nofollow, noarchive', 'x-content-type-options':'nosniff',
 'cross-origin-resource-policy':'same-origin', 'x-frame-options':'DENY',
};
const miss=()=>new Response(null,{status:404,headers:sec});
const script=`(()=>{
  const token=location.hash.slice(1), button=document.getElementById('gift'), note=document.getElementById('gift-status');
  if(location.hash)history.replaceState(null,'',location.pathname);
  if(!/^[A-Za-z0-9_-]{43}$/.test(token))return;
  button.hidden=false;button.style.removeProperty('display');button.disabled=false;button.removeAttribute('aria-disabled');note.textContent='';
  fetch('/weihnachten/aufruf',{method:'POST',headers:{authorization:'Bearer '+token},cache:'no-store',redirect:'error',credentials:'omit',referrerPolicy:'no-referrer',keepalive:true}).catch(()=>{});
  button.addEventListener('click',async()=>{
    let tab=null;
    try {
      tab=window.open('about:blank','_blank');
      if(tab){tab.opener=null;tab.document.title='Gutschein wird geöffnet';tab.document.body.textContent='Der Gutschein wird geöffnet …';}
    } catch {try{tab?.close();}catch{}tab=null;}
    button.disabled=true;note.textContent='Der Gutschein wird geöffnet …';
    try {
      const r=await fetch('/weihnachten/gutschein',{method:'POST',headers:{authorization:'Bearer '+token},cache:'no-store',redirect:'error',credentials:'omit',referrerPolicy:'no-referrer'});
      if(!r.ok||r.headers.get('content-type')!=='application/pdf')throw Error('download');
      const obj=URL.createObjectURL(await r.blob());
      let handedOff=false;
      if(tab&&!tab.closed){try{tab.location.replace(obj);handedOff=true;}catch{try{tab.close();}catch{}}}
      note.textContent=handedOff?'Falls ihr den neuen Tab nicht seht: ':'Falls kein neuer Tab aufgeht: ';
      const a=document.createElement('a');a.href=obj;a.download='Mediterana-Gutschein.pdf';a.textContent='PDF herunterladen';note.append(a);
      setTimeout(()=>URL.revokeObjectURL(obj),600_000);
    } catch {
      try{tab?.close();}catch{}
      note.textContent='Der Gutschein ließ sich nicht öffnen. Versucht es erneut. Wenn das nicht hilft, scannt den QR-Code erneut und öffnet die Seite in Safari oder Chrome.';
    } finally {button.disabled=false;}
  });
})();`;
export function createChristmasDedication({store,tokenDigest,fileId,voucherDigest,designDigest}){
 if(![tokenDigest,voucherDigest,designDigest].every(v=>typeof v==='string'&&SHA.test(v))||! /^[a-f0-9]{32}$/.test(fileId||'')) return null;
 const expectedToken=Buffer.from(tokenDigest,'hex'),expectedPdf=Buffer.from(voucherDigest,'hex');
 const scriptHash=HASH(script).toString('base64');
 const policy=`default-src 'none'; connect-src 'self'; img-src data:; style-src 'unsafe-inline'; script-src 'sha256-${scriptHash}'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`;
 return async req=>{
  const u=new URL(req.url);
  if(u.origin!==`https://${HOST}`||u.search) return miss();
  if(u.pathname===PATH && ['GET','HEAD'].includes(req.method)) {
    const row=await store.get("SELECT custom_html FROM content WHERE site=? AND role='lp' AND slug='weihnachten'",SITE);
    if(typeof row?.custom_html!=='string'||HASH(row.custom_html).toString('hex')!==designDigest) return miss();
    const template=row.custom_html;
    const patched=template.replace('<button class="cta" type="button" aria-disabled="true">','<button class="cta" id="gift" type="button" hidden style="display:none" disabled aria-disabled="true">').replace('<p class="quiet">Vorschau · noch ohne Download</p>','<p class="quiet" id="gift-status" aria-live="polite">Um euer Geschenk auszupacken, scannt bitte den QR-Code auf eurer Weihnachtskarte.</p>');
    if(!patched.includes('id="gift"')||!patched.includes('id="gift-status"')||/<script\b/i.test(patched))return miss();
    return new Response(req.method==='HEAD'?null:patched.replace('</body>',`<script>${script}</script></body>`),{headers:{...sec,'content-type':'text/html; charset=utf-8','content-security-policy':policy}});
  }
  if(![PATH+'/gutschein',PATH+'/aufruf'].includes(u.pathname)||req.method!=='POST'||req.headers.get('origin')!==u.origin||req.body!==null) return miss();
  const b=req.headers.get('authorization')?.match(/^Bearer ([A-Za-z0-9_-]{43})$/)?.[1];
  if(!b || !timingSafeEqual(HASH(b),expectedToken)) return miss();
  if(u.pathname===PATH+'/aufruf'){
    await store.run('INSERT INTO christmas_dedication_visits(site,visits) VALUES(?,1) ON CONFLICT(site) DO UPDATE SET visits=christmas_dedication_visits.visits+1',SITE);
    return new Response(null,{status:204,headers:sec});
  }
  const row=await store.get('SELECT content FROM files WHERE site=? AND id=? AND shared=0 AND length(content)<=?',SITE,fileId,MAX_PDF);
  if(!row?.content)return miss();
  const pdf=Buffer.from(row.content);
  if(pdf.length>MAX_PDF||!pdf.subarray(0,plain.length).equals(plain)||!timingSafeEqual(HASH(pdf),expectedPdf))return miss();
  return new Response(pdf,{headers:{...sec,'content-type':'application/pdf','content-disposition':'attachment; filename="Mediterana-Gutschein.pdf"'}});
 };
}
