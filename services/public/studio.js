const askDialog=(msg,{input=false,def='',ok='OK',cancel='Abbrechen'}={})=>new Promise(res=>{const d=document.createElement('dialog');d.className='app-modal';const f=document.createElement('form');f.method='dialog';const p=document.createElement('p');p.textContent=msg;f.append(p);let i=null;if(input){i=document.createElement('input');i.type='text';i.value=def||'';f.append(i);}const row=document.createElement('div');row.className='app-modal-actions';const c=document.createElement('button');c.type='button';c.textContent=cancel;const o=document.createElement('button');o.type='submit';o.textContent=ok;row.append(c,o);f.append(row);d.append(f);document.body.append(d);let done=false;const fin=v=>{if(done)return;done=true;d.close();d.remove();res(v);};c.addEventListener('click',()=>fin(input?null:false));f.addEventListener('submit',e=>{e.preventDefault();fin(input?i.value:true);});d.addEventListener('cancel',e=>{e.preventDefault();fin(input?null:false);});d.showModal();(i||o).focus();});
const confirmModal=msg=>askDialog(msg,{ok:'Ja'});const promptModal=(msg,def)=>askDialog(msg,{input:true,def});
const $=id=>document.getElementById(id);let csrf='';var siteName='';
const say=t=>$('status').textContent=t;
async function api(path,{method='GET',data,raw}={}){const h={};if(csrf)h['x-csrf-token']=csrf;if(data!==undefined)h['content-type']='application/json';const r=await fetch(path,{method,headers:h,body:raw!==undefined?raw:data!==undefined?JSON.stringify(data):null,credentials:'same-origin',cache:'no-store'});if(!r.ok){if(r.status===401)lock();throw new Error(r.status===401?'Bitte erneut anmelden.':r.status===429?'Zu viele Anmeldeversuche. Bitte später erneut versuchen.':'Aktion nicht möglich.');}return r.status===204?null:r.json();}
function lock(){csrf='';$('console').hidden=true;$('logout').hidden=true;$('gate').hidden=false;$('password').value='';}
function tile(title,href,detail){const a=document.createElement('article');a.className='item';const t=document.createElement('div');const s=document.createElement('strong');s.textContent=title;const d=document.createElement('div');d.className='details';d.textContent=detail;t.append(s,d);const acts=document.createElement('div');acts.className='actions';const l=document.createElement('a');l.href='#'+href;l.textContent='Öffnen';l.addEventListener('click',e=>{e.preventDefault();const b=document.querySelector('aside.shell nav button[data-panel="'+href+'"]');if(b)b.click();});acts.append(l);a.append(t,acts);return a;}
async function show(){const s=await api('/api/session');csrf=s.csrf;siteName=s.site;$('gate').hidden=true;$('console').hidden=false;$('logout').hidden=false;await loadTiles();await loadImages();await loadNewsletter();}
async function loadNewsletter(){
 const box=$('nl');if(!box)return;
 try{const n=await api('/api/newsletter/subscribers');const c=n.counts||{};box.textContent=`${c.active||0} Abonnenten · ${c.pending||0} unbestätigt · ${c.unsubscribed||0} abgemeldet. `+(n.sendEnabled?'Versand ist eingerichtet.':'Versand ist gesperrt (noch nicht freigegeben).');}catch(e){box.textContent='Newsletter-Verwaltung ist auf diesem Stand noch nicht verfügbar.';}
}
async function loadTiles(){const o=await api('/api/overview');for(const [id,k] of [['nav-lp','lp'],['nav-ads','ads'],['nav-blog','blog'],['nav-links','links'],['nav-files','files'],['nav-stats','analytics']]){const a=$(id);if(a&&o.hosts[k])a.href=o.hosts[k]+(k==='lp'||k==='ads'?'manage':'');}
 const c=x=>`${x.published} live · ${x.drafts} Entwürfe`;
 $('tiles').replaceChildren(tile('Landing Pages','lp',c(o.lp)),tile('Anzeigen','ads',c(o.ads)),tile('Blog','blog',c(o.blog)),tile('Newsletter','newsletter',`${o.news?o.news.drafts:0} Entwürfe`),tile('Kurzlinks und Tracking','links',`${o.links} Links · ${o.clicks} Weiterleitungen`),tile('Dateien','files',`${o.files} Dateien · ${o.sharedFiles} freigegeben`),tile('Besucherstatistik','stats','GA4 und Kurzlink-Klicks'));}
$('login').addEventListener('submit',e=>{e.preventDefault();const b=e.submitter;b.disabled=true;(async()=>{try{const password=$('password').value,email=$('email').value;$('password').value='';const s=await api('/api/login',{method:'POST',data:{email,password}});csrf=s.csrf;await show();say('Angemeldet.');}catch(x){say(x.message);}finally{b.disabled=false;}})();});
$('logout').addEventListener('click',async()=>{try{await api('/api/logout',{method:'POST'});}catch{}lock();say('Abgemeldet.');});
show().then(()=>{const h=location.hash.slice(1);const b=document.querySelector('aside.shell nav button[data-panel="'+h+'"]');if(b)b.click();}).catch(()=>lock());

// --- Bilder: upload, freigeben, löschen (gleiche Dateien wie static.) ---
async function loadImages(){
  let f;try{f=await api('/api/files');}catch(e){$('images').textContent='Bilder konnten nicht geladen werden: '+e.message;return;}const list=$('images');list.replaceChildren();
  const imgs=f.files.filter(x=>/\.(png|jpe?g|gif|webp|avif)$/i.test(x.name));
  if(!imgs.length){list.textContent='Noch keine Bilder.';return;}
  for(const x of imgs){
    const row=document.createElement('article');row.className='item';
    const text=document.createElement('div');const st=document.createElement('strong');st.textContent=x.name;const d=document.createElement('div');d.className='details';d.textContent=`${(x.size/1024).toLocaleString('de-DE',{maximumFractionDigits:1})} KiB · ${x.shared?'öffentlich freigegeben':'privat'}`;text.append(st,d);
    if(x.shared){const im=document.createElement('img');im.src=`https://static.${siteName}/${x.id}`;im.alt=x.name;im.className='thumb';text.append(im);}
    const acts=document.createElement('div');acts.className='actions';
    const b1=document.createElement('button');b1.type='button';b1.className='secondary';b1.textContent=x.shared?'Freigabe zurückziehen':'Freigeben';
    b1.addEventListener('click',async()=>{try{await api('/api/files/'+x.id,{method:'POST',data:{shared:!x.shared}});await loadImages();await loadTiles();say(x.shared?'Freigabe zurückgezogen. Das Bild ist jetzt privat.':'Bild freigegeben. Es kann jetzt im Blog verwendet werden.');}catch(e){say(e.message);}});
    const b2=document.createElement('button');b2.type='button';b2.className='secondary';b2.textContent='Löschen';
    b2.addEventListener('click',async()=>{if(!await confirmModal(`${x.name} löschen?`))return;try{await api('/api/files/'+x.id,{method:'DELETE'});await loadImages();await loadTiles();}catch(e){say(e.message);}});
    acts.append(b1,b2);row.append(text,acts);list.append(row);
  }
}
$('img-upload').addEventListener('submit',e=>{e.preventDefault();(async()=>{try{let file=$('img-file').files[0];if(!file||file.size>4*1024*1024)throw new Error('Bitte ein Bild bis 4 MiB auswählen.');let name=file.name;if(/\.(jpe?g|webp)$/i.test(name)){const bmp=await createImageBitmap(file);const c=document.createElement('canvas');c.width=bmp.width;c.height=bmp.height;c.getContext('2d').drawImage(bmp,0,0);const blob=await new Promise(ok=>c.toBlob(ok,'image/png'));if(!blob)throw new Error('Bild konnte nicht umgewandelt werden.');if(blob.size>4*1024*1024)throw new Error('Das Bild ist als PNG größer als 4 MiB. Bitte kleiner skalieren.');file=blob;name=name.replace(/\.[^.]+$/,'.png');}await api('/api/files?name='+encodeURIComponent(name),{method:'POST',raw:file});$('img-upload').reset();await loadImages();await loadTiles();say('Bild privat hochgeladen. Zum Verwenden im Blog freigeben.');}catch(err){say(err.message);}})();});

// --- Seitenleiste: Bereiche umschalten ---
function panel(name){for(const v of document.querySelectorAll('[data-view]'))v.hidden=v.dataset.view!==name;for(const b of document.querySelectorAll('aside.shell nav button[data-panel]')){const on=b.dataset.panel===name;b.classList.toggle('active',on);if(on)b.setAttribute('aria-current','page');else b.removeAttribute('aria-current');}const b=document.querySelector('aside.shell nav button[data-panel="'+name+'"]');if($('crumb')&&b)$('crumb').textContent=b.textContent;for(const f of document.querySelectorAll('[data-view="'+name+'"] iframe[data-src]')){if(!f.getAttribute('src'))f.src=f.dataset.src;}}
for(const b of document.querySelectorAll('aside.shell nav button[data-panel]'))b.addEventListener('click',()=>panel(b.dataset.panel));

// --- Statistik (GA4 Data API, nur lesen) ---
const nf=n=>n==null?'–':Number(n).toLocaleString('de-DE');
const dl=d=>d==null?'':(d>0?'+':'')+String(d).replace('.',',')+' %';
async function loadStats(refresh){
 const box=$('stats');if(!box)return;box.textContent='Lade …';
 let r;try{r=await api('/api/analytics'+(refresh?'?refresh=1':''));}catch(e){box.textContent='Statistik konnte nicht geladen werden: '+e.message;return;}
 if(!r.connected){box.textContent=r.reason||'Nicht verbunden.';return;}
 const d=r.data,k=d.kpi7,out=[];
 const el=(t,c,x)=>{const e=document.createElement(t);if(c)e.className=c;if(x!=null)e.textContent=x;return e;};
 const grid=el('div','kpis');
 for(const [l,v,dd] of [['Besucher',k.users,k.usersDelta],['Sitzungen',k.sessions,k.sessionsDelta],['Seitenaufrufe',k.views,k.viewsDelta],['Engagement',k.engagementRate==null?null:String(k.engagementRate).replace('.',',')+' %',null]]){const c=el('div','kpi');c.append(el('span','kl',l),el('strong','kv',typeof v==='string'?v:nf(v)),el('span','kd',dl(dd)));grid.append(c);}
 out.push(grid);
 const t=d.today;out.push(el('p','muted',`Heute bis ${t.hour} Uhr: ${nf(t.soFar)} Aufrufe (${t.status}${t.typicalNow!=null?', üblich '+nf(t.typicalNow):''}). Jetzt online: ${nf(d.realtime)}.`));
 const max=Math.max(1,...d.series.map(x=>x.views)),W=560,H=90,bw=W/d.series.length;
 const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');svg.setAttribute('viewBox',`0 0 ${W} ${H}`);svg.setAttribute('class','spark');svg.setAttribute('role','img');svg.setAttribute('aria-label','Seitenaufrufe pro Tag, letzte 28 Tage');
 d.series.forEach((x,i)=>{const h=Math.max(1,x.views/max*(H-4));const rc=document.createElementNS(ns,'rect');rc.setAttribute('x',i*bw+1);rc.setAttribute('y',H-h);rc.setAttribute('width',bw-2);rc.setAttribute('height',h);svg.append(rc);const hit=document.createElementNS(ns,'rect');hit.setAttribute('x',i*bw);hit.setAttribute('y',0);hit.setAttribute('width',bw);hit.setAttribute('height',H);hit.setAttribute('class','hit');hit.dataset.i=i;svg.append(hit);});
 const chart=el('div','chart'),tip=el('div','tip');tip.hidden=true;chart.append(svg,tip);
 const wd=['So','Mo','Di','Mi','Do','Fr','Sa'];
 svg.addEventListener('mousemove',e=>{const h=e.target.closest&&e.target.closest('rect.hit');if(!h){tip.hidden=true;return;}const x=d.series[+h.dataset.i],dt=new Date(x.day+'T12:00:00');tip.replaceChildren(el('b',null,`${wd[dt.getDay()]}, ${dt.toLocaleDateString('de-DE')}`),el('span',null,`${nf(x.views)} Aufrufe`),el('span',null,`${nf(x.users)} Besucher`),el('span',null,`${nf(x.sessions)} Sitzungen`));tip.hidden=false;const cr=chart.getBoundingClientRect();let l=e.clientX-cr.left+14;if(l>cr.width-170)l=e.clientX-cr.left-170;tip.style.left=Math.max(0,l)+'px';tip.style.top='4px';});
 svg.addEventListener('mouseleave',()=>{tip.hidden=true;});
 out.push(chart);
 const list=(title,rows,key,val)=>{const s=el('div','statlist');s.append(el('h3',null,title));if(!rows.length)s.append(el('p','muted','Keine Daten.'));const tot=rows.reduce((a,x)=>a+(+x[val]||0),0);for(const x of rows.slice(0,8)){const row=el('div','statrow');row.tabIndex=0;row.append(el('span',null,x[key]),el('b',null,nf(x[val])));const pc=tot?Math.round(x[val]/tot*100):0;const tp=el('div','tip rowtip');tp.hidden=true;tp.append(el('b',null,x[key]),el('span',null,`${nf(x[val])} · ${pc} % von ${nf(tot)}`));row.append(tp);row.addEventListener('mouseenter',()=>{tp.hidden=false;});row.addEventListener('mouseleave',()=>{tp.hidden=true;});row.addEventListener('focus',()=>{tp.hidden=false;});row.addEventListener('blur',()=>{tp.hidden=true;});s.append(row);}return s;};
 const cols=el('div','statcols');cols.append(list('Top-Seiten (7 Tage)',d.pages,'path','views'),list('Kanäle (28 Tage)',d.channels,'name','sessions'),list('Quellen',d.sources,'name','value'),list('Länder',d.countries,'name','value'));
 out.push(cols);
 const rb=el('button','secondary','Aktualisieren');rb.type='button';rb.addEventListener('click',()=>loadStats(true));out.push(rb);
 box.replaceChildren(...out);
}
for(const b of document.querySelectorAll('aside.shell nav button[data-panel=stats]'))b.addEventListener('click',()=>loadStats(false));
if(location.hash==='#analytics'){setTimeout(()=>{const b=document.querySelector('aside.shell nav button[data-panel=stats]');if(b&&!$('console').hidden)b.click();},800);}
