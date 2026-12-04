{
const $=s=>document.getElementById(s);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const safeUrl=u=>/^https:\/\//.test(String(u||''))?String(u):'';
const ago=t=>{const m=Math.round((Date.now()-t)/60000);if(m<1)return'ahora';if(m<60)return'hace '+m+' min';const h=Math.round(m/60);if(h<24)return'hace '+h+' h';const d=Math.round(h/24);return d<30?'hace '+d+' d':new Date(t).toLocaleDateString('es-AR')};
const MAX=50*1024*1024;
const CFG=window.NHP_CONFIG||{url:'https://yujckgbnjfdcrrfzfbip.supabase.co',anonKey:'sb_publishable_8CN0Rm0Uq1IP32SlVbFI_g_G75TKqR9'};
let sb=null,me=null,meEmail='',owner=false,ready=false,view=null;
const S={prof:{},cfg:{approved:[],rejected:[]},admins:new Set(),posts:{},likes:{},cms:{},preds:{}};

/* ---------- helpers ---------- */
const approved=()=>S.cfg.approved;
const isApproved=u=>approved().includes(u);
const isAdm=u=>S.admins.has(u);
const members=()=>approved().filter(u=>S.prof[u]);
const nameOf=u=>S.prof[u]?.name||'Alguien';
const avatar=(u,cls='')=>{const p=S.prof[u];
  const src=safeUrl(p?.avatar);
  if(src)return`<img class="av ${cls}" src="${esc(src)}" alt="">`;
  const ini=(p?.name||'?').trim().split(/\s+/).map(w=>w[0]).slice(0,2).join('').toUpperCase();
  return`<span class="av ${cls}">${esc(ini)}</span>`};
const visibleAuthors=()=>approved();
const allPosts=()=>visibleAuthors().flatMap(u=>(S.posts[u]||[]).map(p=>({...p,u,key:u+':'+p.id}))).sort((a,b)=>(b.ts||0)-(a.ts||0));
const likeCount=k=>Object.values(S.likes).filter(l=>l?.posts?.[k]).length;
const iLike=k=>!!S.likes[me]?.posts?.[k];
const commentsFor=t=>visibleAuthors().flatMap(u=>(S.cms[u]||[]).filter(c=>c.target===t).map(c=>({...c,u}))).sort((a,b)=>(a.ts||0)-(b.ts||0));
const canPost=()=>isApproved(me);
const writeErr=e=>{const m=String(e?.message||e||'');
  if(/row-level security|permission|not authorized|Unauthorized/i.test(m))return'No tenés permiso para hacer eso todavía.';
  if(/exceeded|too large|Payload/i.test(m))return'El archivo es demasiado pesado.';
  return'No se pudo guardar. Probá de nuevo.'};
const chk=r=>{if(r?.error)throw r.error;return r};
const pubUrl=path=>sb.storage.from('media').getPublicUrl(path).data.publicUrl;
const ext=f=>(f.name.split('.').pop()||'bin').toLowerCase().replace(/[^a-z0-9]/g,'').slice(0,5)||'bin';
const uid=()=>crypto.randomUUID?crypto.randomUUID():Date.now().toString(36)+Math.random().toString(36).slice(2);
async function putFile(f,prefix){const path=`${me}/${prefix}${uid()}.${ext(f)}`;
  chk(await sb.storage.from('media').upload(path,f,{contentType:f.type,upsert:false}));return path}

/* ---------- gate ---------- */
function gate(state,msg){
  const g=$('gate'),b=$('gateBody');
  if(!state){g.hidden=true;document.body.style.overflow='';return}
  g.hidden=false;document.body.style.overflow='hidden';
  const out=me?'<button class="btn o sm" type="button" data-act="out" style="margin-top:6px">Cerrar sesión</button>':'';
  if(state==='config')b.innerHTML='<h2>Falta configurar</h2><p>Completá <b>config.js</b> con la URL y la clave pública de tu proyecto de Supabase (mirá el README).</p>';
  else if(state==='slow')b.innerHTML='<h2>Conectando…</h2><p>No pudimos llegar a los datos. Revisá tu conexión y recargá la página.</p>'+out;
  else if(state==='pending')b.innerHTML=`<h2>Solicitud enviada</h2><p>Hola <b>${esc(S.prof[me]?.name)}</b>. El admin tiene que aprobar tu registro. Apenas lo haga, entrás automáticamente.</p><div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn o" id="gEdit" type="button">Corregir mis datos</button>${out}</div>`;
  else if(state==='rejected')b.innerHTML='<h2>Sin acceso</h2><p>El admin no aprobó este registro. Si es un error, hablalo con él.</p>'+out;
  else if(state==='auth'){
    const sign=msg==='signup';
    b.innerHTML=`<h2>${sign?'Creá tu cuenta':'Ingresá'}</h2><p>${sign?'Con tu mail y una contraseña. Después completás tu perfil y el admin te aprueba.':'Entrá con tu mail y contraseña.'}</p>
    <form id="auF"><div class="fld"><span>Mail</span><input id="auE" type="email" required autocomplete="email"></div>
    <div class="fld"><span>Contraseña</span><input id="auP" type="password" required minlength="6" autocomplete="${sign?'new-password':'current-password'}"></div>
    <div class="err" id="auErr"></div><button class="btn" id="auGo" style="width:100%">${sign?'Crear cuenta':'Entrar'}</button></form>
    <p style="margin:16px 0 0;text-align:center">${sign?'¿Ya tenés cuenta?':'¿No tenés cuenta?'} <a href="#" id="auSw" style="color:#f7d774;font-weight:800">${sign?'Ingresá':'Registrate'}</a></p>`;
    $('auSw').onclick=e=>{e.preventDefault();gate('auth',sign?'login':'signup')};
    $('auF').onsubmit=async e=>{e.preventDefault();$('auGo').disabled=true;$('auErr').textContent='';
      const email=$('auE').value.trim(),password=$('auP').value;
      try{
        if(sign){const r=chk(await sb.auth.signUp({email,password,options:{emailRedirectTo:location.origin+location.pathname}}));
          if(!r.data.session){b.innerHTML=`<h2>Revisá tu mail</h2><p>Te mandamos un link a <b>${esc(email)}</b> para confirmar la cuenta. Después volvé acá e ingresá.</p><button class="btn" type="button" id="auBack">Ya confirmé, ingresar</button>`;$('auBack').onclick=()=>gate('auth','login');return}}
        else chk(await sb.auth.signInWithPassword({email,password}));
      }catch(err){const m=String(err.message||'');
        $('auErr').textContent=/Invalid login/i.test(m)?'Mail o contraseña incorrectos.':/not confirmed/i.test(m)?'Primero confirmá tu mail con el link que te llegó.':/already registered/i.test(m)?'Ese mail ya tiene cuenta. Ingresá.':/Password/i.test(m)?'La contraseña tiene que tener al menos 6 caracteres.':'No se pudo. Probá de nuevo.';
        $('auGo').disabled=false}};
  }
  else if(state==='register'){
    const p=S.prof[me]||{};
    b.innerHTML=`<h2>Tu perfil</h2><p>Completá tu perfil. El admin revisa cada registro antes de darte acceso.</p>
    <form id="regF"><div class="fld"><span>Nombre y apellido</span><input id="rName" required maxlength="60" autocomplete="name" value="${esc(p.name)}"></div>
    <div class="pick"><span id="rAvP">${avatar(me,'l')}</span><label for="rAv">Elegir foto de perfil</label><input type="file" id="rAv" accept="image/*" hidden></div>
    <div class="fld"><span>Descripción (opcional)</span><textarea id="rBio" maxlength="300">${esc(p.bio)}</textarea></div>
    <div class="err" id="rErr"></div><button class="btn" id="rGo" style="width:100%">Enviar registro</button></form>${out}`;
    let file=null;
    $('rAv').onchange=e=>{file=e.target.files[0];if(file)$('rAvP').innerHTML=`<img class="av l" src="${URL.createObjectURL(file)}" alt="">`};
    $('regF').onsubmit=async e=>{e.preventDefault();const n=$('rName').value.trim();
      if(n.split(/\s+/).length<2){$('rErr').textContent='Poné nombre y apellido.';return}
      $('rGo').disabled=true;$('rErr').textContent='';
      try{let av=p.avatar||null;if(file)av=pubUrl(await putFile(file,'avatar-'));
        chk(await sb.from('profiles').upsert({id:me,name:n,bio:$('rBio').value.trim(),avatar_url:av,...(owner?{status:'approved'}:{})}));
        $('gateBody').innerHTML='';await loadAll();
      }catch(err){$('rErr').textContent=writeErr(err);$('rGo').disabled=false}};
  }
  const ge=$('gEdit');if(ge)ge.onclick=()=>gate('register');
}

/* ---------- data ---------- */
let loading=null,again=false;
async function loadAll(){
  if(loading){again=true;return loading}
  loading=(async()=>{
    const q=t=>sb.from(t).select('*');
    const [ad,pr,po,li,co,pd]=await Promise.all([q('admins'),q('profiles'),q('posts').order('created_at',{ascending:false}).limit(1000),q('likes'),q('comments').order('created_at').limit(3000),q('preds')]);
    for(const r of [ad,pr,po,li,co,pd])if(r.error)throw r.error;
    S.admins=new Set(ad.data.map(r=>r.user_id));
    S.prof={};S.cfg={approved:[],rejected:[]};
    for(const r of pr.data){S.prof[r.id]={name:r.name,bio:r.bio,avatar:r.avatar_url,status:r.status};
      if(r.status==='approved')S.cfg.approved.push(r.id);if(r.status==='rejected')S.cfg.rejected.push(r.id)}
    S.posts={};const author={};
    for(const r of po.data){author[r.id]=r.user_id;(S.posts[r.user_id]??=[]).push({id:r.id,kind:r.kind,path:r.path,url:pubUrl(r.path),caption:r.caption,ts:Date.parse(r.created_at)})}
    S.likes={};for(const r of li.data){if(!author[r.post_id])continue;((S.likes[r.user_id]??={posts:{}}).posts)[author[r.post_id]+':'+r.post_id]=true}
    S.cms={};for(const r of co.data)(S.cms[r.user_id]??=[]).push({id:r.id,target:r.target,text:r.body,ts:Date.parse(r.created_at)});
    S.preds={};for(const r of pd.data)S.preds[r.user_id]={picks:r.picks||{}};
    owner=S.admins.has(me);ready=true;render();
  })();
  try{await loading}catch(e){console.warn(e);if(!ready)gate('slow')}finally{loading=null;if(again){again=false;loadAll()}}
}
let tmr=null,selfFix=false;const soon=()=>{clearTimeout(tmr);tmr=setTimeout(loadAll,350)};
function route(){
  if(!ready)return;
  if(owner&&!S.prof[me]){if(!$('regF'))gate('register')}
  else if(owner&&S.prof[me].status!=='approved'){if(!selfFix){selfFix=true;setStatus(me,'approved')}gate(null)}
  else if(owner)gate(null);
  else if(S.prof[me]?.status==='rejected')gate('rejected');
  else if(isApproved(me))gate(null);
  else if(S.prof[me]){if(!$('regF'))gate('pending')}
  else if(!$('regF'))gate('register');
  const mb=$('meBtn');mb.hidden=!isApproved(me);
  mb.innerHTML=`${avatar(me,'s')} Mi perfil`;
  $('admBtn').hidden=!owner;
  $('outBtn').hidden=!me;
  $('fab').hidden=!canPost();
}

/* ---------- render ---------- */
function render(){
  if(!ready)return;
  const ps=allPosts();
  $('miraCount').textContent=ps.length?ps.length+' publicaciones':'';
  $('mira').innerHTML=ps.length?ps.map(tile).join(''):'<div class="empty" style="grid-column:1/-1"><b>Todavía no hay nada</b>Sé el primero en subir algo.</div>';
  const ms=members();
  $('comCount').textContent=ms.length+(ms.length===1?' perfil':' perfiles');
  $('people').innerHTML=ms.length?ms.map(u=>`<button class="pc" data-prof="${esc(u)}">${avatar(u)}<span><b>${esc(nameOf(u))}</b><small>${(S.posts[u]||[]).length} publicaciones</small></span></button>`).join(''):'<div class="empty"><b>Sin perfiles todavía</b>Cuando el admin apruebe registros, aparecen acá.</div>';
  renderPA();pkLobby();route();refresh();pushUI();NHP.emit('render');
}
const media=(p,ctl)=>p.kind==='video'?`<video src="${esc(safeUrl(p.url))}" ${ctl?'controls playsinline':'muted preload="metadata"'}></video>`:`<img src="${esc(safeUrl(p.url))}" alt="" loading="lazy">`;
const tile=p=>`<button class="tile" data-post="${esc(p.key)}" aria-label="Publicación de ${esc(nameOf(p.u))}">${media(p)}${p.kind==='video'?'<span class="vid">▶ Video</span>':''}<span class="ov"><span>${esc(nameOf(p.u))}</span><span>♥ ${likeCount(p.key)}</span></span></button>`;

/* ---------- sheet views ---------- */
const sheet=$('sheet');
function open(v){view=v;refresh(true);if(!sheet.open){try{sheet.showModal()}catch(_){sheet.setAttribute('open','')}}}
$('shX').onclick=()=>sheet.close();
sheet.addEventListener('click',e=>{if(e.target===sheet)sheet.close()});
sheet.addEventListener('close',()=>{view=null});
function refresh(force){
  if(!view||(!sheet.open&&!force))return;
  const B=$('shB');const ci0=B.querySelector('.cf input'),keep=ci0?.value,foc=document.activeElement===ci0;
  if(view.t==='post')B.innerHTML=postView(view.k);
  else if(view.t==='prof')B.innerHTML=profView(view.u);
  else if(view.t==='admin')adminView(B);
  else return; // up / edit / info no se re-dibujan
  const ci=B.querySelector('.cf input');if(ci&&keep)ci.value=keep;if(ci&&foc)ci.focus();
}
function commentBlock(target){
  const cs=commentsFor(target);
  return`<div class="cms">${cs.length?cs.map(c=>`<div class="cm">${avatar(c.u,'s')}<div><b>${esc(nameOf(c.u))}</b> <span class="muted">${esc(ago(c.ts))}</span><p>${esc(c.text)}</p>${(owner||c.u===me)?`<button class="del" data-delc="${esc(c.u)}|${esc(c.id)}">borrar</button>`:''}</div></div>`).join(''):'<p class="muted">Todavía no hay comentarios.</p>'}</div>
  ${canPost()?`<form class="cf" data-target="${esc(target)}"><input maxlength="400" placeholder="Escribí un comentario…" aria-label="Comentario"><button class="btn sm">Enviar</button></form>`:''}`;
}
function postView(k){
  const p=allPosts().find(x=>x.key===k);if(!p)return'<p>Esta publicación ya no existe.</p>';
  return`<div class="post"><div class="pm">${media(p,true)}</div>
  <div class="pi"><button class="auth" data-prof="${esc(p.u)}">${avatar(p.u,'s')}<span>${esc(nameOf(p.u))}</span></button>
  ${p.caption?`<p style="margin:0;white-space:pre-wrap">${esc(p.caption)}</p>`:''}<span class="muted">${esc(ago(p.ts))}</span>
  <div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap"><button class="likeb ${iLike(k)?'on':''}" data-like="${esc(k)}" ${canPost()?'':'disabled'}><span class="h">${iLike(k)?'❤️':'🤍'}</span>${likeCount(k)} me gusta</button>
  ${(owner||p.u===me)?`<button class="btn r sm" data-delp="${esc(k)}">Borrar publicación</button>`:''}</div>
  <div class="h4">COMENTARIOS</div>${commentBlock('post:'+k)}</div></div>`;
}
function profView(u){
  const p=S.prof[u];if(!p)return'<p>Este perfil no existe.</p>';
  const ps=allPosts().filter(x=>x.u===u);
  return`<div class="prof">${avatar(u,'l')}<div><h3>${esc(p.name)}</h3><div class="stats"><span>${ps.length} publicaciones</span><span>♥ ${ps.reduce((a,x)=>a+likeCount(x.key),0)}</span></div>
  ${p.bio?`<p>${esc(p.bio)}</p>`:'<p class="muted">Sin descripción.</p>'}
  ${u===me?'<div style="margin-top:12px;display:flex;gap:8px;flex-wrap:wrap"><button class="btn sm" data-act="edit">Editar perfil</button><button class="btn o sm" data-act="up">＋ Publicar</button></div>':`<div style="margin-top:12px"><button class="btn sm" data-dm="${esc(u)}">✉️ Mandar mensaje</button></div>`}</div></div>
  <div class="h4">PUBLICACIONES</div>${ps.length?`<div class="mg">${ps.map(tile).join('')}</div>`:'<p class="muted">Todavía no publicó nada.</p>'}
  <div class="h4">MURO</div>${commentBlock('profile:'+u)}`;
}
let mails={};
async function adminView(B){
  const all=Object.keys(S.prof).filter(u=>u!==me);
  const pend=all.filter(u=>S.prof[u].status==='pending');
  const rej=all.filter(u=>S.prof[u].status==='rejected');
  try{const r=await sb.rpc('admin_emails');if(!r.error)mails=Object.fromEntries(r.data.map(x=>[x.id,x.email]))}catch(_){}
  if(view?.t!=='admin')return;
  const row=(u,acts)=>`<tr><td>${avatar(u,'s')}</td><td><b>${esc(S.prof[u].name)}</b><br><span class="muted">${esc(mails[u]||'')}</span></td><td><div class="acts">${acts}</div></td></tr>`;
  B.innerHTML=`<div class="adm"><h3 style="font:900 32px/1 Cinzel,serif;color:#f7d774;margin:0 0 6px">👑 Panel de admin</h3>
  <p class="muted">Solo vos ves este panel. Para el resto sos un usuario más. Aprobás quién entra, sacás gente y podés borrar cualquier publicación o comentario desde la publicación misma.</p>
  <div class="h4">FECHA DE LA GALA PA 2026</div>
  <form id="galaF" style="display:flex;gap:8px;flex-wrap:wrap;align-items:end"><div class="fld" style="margin:0"><span>Día y hora (hora de Argentina)</span><input type="datetime-local" id="galaIn" value="${esc(NHP.galaLocal())}" required></div><button class="btn sm">Guardar fecha</button><span class="muted" id="galaMsg"></span></form>
  <div class="h4">SOLICITUDES PENDIENTES <span class="badge">${pend.length}</span></div>
  ${pend.length?`<table>${pend.map(u=>row(u,`<button class="btn sm" data-ap="${esc(u)}">Aprobar</button><button class="btn r sm" data-rj="${esc(u)}">Rechazar</button>`)).join('')}</table>`:'<p class="muted">No hay solicitudes.</p>'}
  <div class="h4">MIEMBROS <span class="badge">${members().filter(u=>u!==me).length}</span></div>
  ${members().filter(u=>u!==me).length?`<table>${members().filter(u=>u!==me).map(u=>row(u,`<button class="btn o sm" data-prof="${esc(u)}">Ver</button><button class="btn r sm" data-rj="${esc(u)}">Quitar acceso</button>`)).join('')}</table>`:'<p class="muted">Nadie aprobado todavía.</p>'}
  ${rej.length?`<div class="h4">RECHAZADOS</div><table>${rej.map(u=>row(u,`<button class="btn o sm" data-ap="${esc(u)}">Restaurar</button>`)).join('')}</table>`:''}
  <div class="err" id="aErr"></div></div>`;
  $('galaF').onsubmit=async e=>{e.preventDefault();const v=$('galaIn').value;if(!v)return;
    const r=await sb.rpc('admin_set_setting',{p_key:'gala_at',p_value:v+':00-03:00'});
    $('galaMsg').textContent=r.error?'No se pudo guardar: '+r.error.message:'✓ Guardada. Todos ven el contador nuevo.';if(!r.error)NHP.emit('settings')};
}
let pendingFile=null;
function uploadView(file){
  view={t:'up'};const B=$('shB');
  B.innerHTML=`<h3 style="font:400 34px/1 Anton,sans-serif;text-transform:uppercase;margin:0 0 14px;color:#fff">Nueva publicación</h3>
  <div id="upPrev"><label for="fileIn" class="drop" style="margin:0 0 14px"><span class="plus">+</span>Elegí una foto o un video (hasta 50 MB)</label></div>
  <form id="upF"><div class="fld"><span>Descripción (opcional)</span><textarea id="upCap" maxlength="500" placeholder="Contá algo…"></textarea></div>
  <div class="err" id="upErr"></div><button class="btn" id="upGo" style="width:100%" disabled>Publicar</button></form>`;
  let f=null;
  const setFile=x=>{if(!x)return;if(!/^(image|video)\//.test(x.type)){$('upErr').textContent='Solo fotos o videos.';return}
    if(x.size>MAX){$('upErr').textContent='El archivo pesa más de 50 MB.';return}
    f=x;$('upErr').textContent='';const u=URL.createObjectURL(x);
    $('upPrev').innerHTML=(x.type.startsWith('video')?`<video class="prev" src="${u}" controls playsinline></video>`:`<img class="prev" src="${u}" alt="">`)+'<label for="fileIn" class="muted" style="cursor:pointer;text-decoration:underline;display:block;margin-bottom:12px">Cambiar archivo</label>';
    $('upGo').disabled=false};
  pendingFile=setFile;setFile(file);
  $('upF').onsubmit=async e=>{e.preventDefault();if(!f)return;$('upGo').disabled=true;$('upGo').textContent='Subiendo…';
    try{const path=await putFile(f,'');
      chk(await sb.from('posts').insert({kind:f.type.startsWith('video')?'video':'image',path,caption:$('upCap').value.trim()}));
      sheet.close();await loadAll();$('mira-estigues').scrollIntoView({behavior:'smooth'});
    }catch(err){$('upErr').textContent=writeErr(err);$('upGo').disabled=false;$('upGo').textContent='Publicar'}};
  open(view);
}
$('fileIn').onchange=e=>{const f=e.target.files[0];e.target.value='';if(!f)return;if(view?.t==='up'&&pendingFile)pendingFile(f);else uploadView(f)};
function editView(){
  view={t:'edit'};const p=S.prof[me]||{};let file=null;
  $('shB').innerHTML=`<h3 style="font:400 34px/1 Anton,sans-serif;text-transform:uppercase;margin:0 0 14px;color:#fff">Editar perfil</h3>
  <form id="edF"><div class="pick"><span id="edP">${avatar(me,'l')}</span><label for="edAv">Cambiar foto de perfil</label><input type="file" id="edAv" accept="image/*" hidden></div>
  <div class="fld"><span>Nombre y apellido</span><input id="edN" required minlength="3" maxlength="60" value="${esc(p.name)}"></div>
  <div class="fld"><span>Descripción</span><textarea id="edB" maxlength="300">${esc(p.bio)}</textarea></div>
  <div class="err" id="edErr"></div><button class="btn" id="edGo" style="width:100%">Guardar</button></form>`;
  $('edAv').onchange=e=>{file=e.target.files[0];if(file)$('edP').innerHTML=`<img class="av l" src="${URL.createObjectURL(file)}" alt="">`};
  $('edF').onsubmit=async e=>{e.preventDefault();$('edGo').disabled=true;
    try{let av=p.avatar||null;if(file)av=pubUrl(await putFile(file,'avatar-'));
      chk(await sb.from('profiles').update({name:$('edN').value.trim(),bio:$('edB').value.trim(),avatar_url:av}).eq('id',me));
      await loadAll();open({t:'prof',u:me})
    }catch(err){$('edErr').textContent=writeErr(err);$('edGo').disabled=false}};
  open(view);
}

/* ---------- actions ---------- */
async function setStatus(u,status){try{chk(await sb.from('profiles').update({status}).eq('id',u));await loadAll()}catch(e){const el=$('aErr');if(el)el.textContent=writeErr(e)}}
document.addEventListener('click',async e=>{
  const t=e.target.closest('[data-post],[data-prof],[data-like],[data-delp],[data-delc],[data-ap],[data-rj],[data-act]');if(!t)return;
  const d=t.dataset;
  try{
  if(d.post){e.preventDefault();open({t:'post',k:d.post})}
  else if(d.prof){e.preventDefault();open({t:'prof',u:d.prof})}
  else if(d.like&&canPost()){const pid=d.like.split(':')[1];
    if(iLike(d.like)){delete S.likes[me].posts[d.like];render();chk(await sb.from('likes').delete().eq('post_id',pid).eq('user_id',me))}
    else{((S.likes[me]??={posts:{}}).posts)[d.like]=true;render();chk(await sb.from('likes').insert({post_id:pid}))}
    soon()}
  else if(d.delp){const[u,id]=d.delp.split(':');
    if(t.dataset.sure){const p=(S.posts[u]||[]).find(x=>x.id===id);chk(await sb.from('posts').delete().eq('id',id));
      if(p?.path)sb.storage.from('media').remove([p.path]).catch(()=>{});sheet.close();loadAll()}
    else{t.dataset.sure=1;t.textContent='¿Seguro? Tocá de nuevo'}}
  else if(d.delc){const[,id]=d.delc.split('|');chk(await sb.from('comments').delete().eq('id',id));loadAll()}
  else if(d.ap)setStatus(d.ap,'approved');
  else if(d.rj)setStatus(d.rj,'rejected');
  else if(d.act==='edit')editView();
  else if(d.act==='up')uploadView();
  else if(d.act==='out'){await sb.auth.signOut();location.reload()}
  }catch(err){console.warn(err);soon()}
});
document.addEventListener('submit',async e=>{const f=e.target.closest('.cf');if(!f)return;e.preventDefault();
  const i=f.querySelector('input'),txt=i.value.trim();if(!txt)return;i.disabled=true;
  try{chk(await sb.from('comments').insert({target:f.dataset.target,body:txt}));i.value='';await loadAll()}catch(err){i.value='';i.placeholder=writeErr(err)}
  i.disabled=false;const ni=document.querySelector(`.cf[data-target="${CSS.escape(f.dataset.target)}"] input`);if(ni)ni.focus();
});
$('meBtn').onclick=()=>open({t:'prof',u:me});
$('admBtn').onclick=()=>open({t:'admin'});
$('outBtn').onclick=async()=>{await sb.auth.signOut();location.reload()};
$('fab').onclick=()=>uploadView();
const dr=$('drop');
dr.onclick=()=>canPost()?uploadView():null;
dr.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();dr.click()}};
dr.ondragover=e=>{e.preventDefault();dr.classList.add('on')};
dr.ondragleave=()=>dr.classList.remove('on');
dr.ondrop=e=>{e.preventDefault();dr.classList.remove('on');if(canPost())uploadView(e.dataTransfer.files[0])};

/* ---------- Pérez Awards 2026 ---------- */
const PPL={maza:['Santiago Maza','MAZA',1],pepu:['Laureano Fernández','PEPU',2],lolo:['Lorenzo Sachetto','LOLO',3],capi:['Joaquin Capitani','CAPI',4],gaspi:['Gaspar Mer','EL SIRIO',5],pavi:['Thiago Mansilla','PAVI',6],pulpo:['Enzo Romanelli','PULPO',7]};
const ALL=Object.keys(PPL);
const C=(n,noms,o={})=>({id:n.toLowerCase().normalize('NFD').replace(/[^a-z]/g,'').slice(0,24),n,noms,...o});
const txt=a=>a.map(x=>({id:x.toLowerCase().normalize('NFD').replace(/[^a-z0-9]/g,'').slice(0,30),t:x}));
const CATS=[
 C('Pollera del Año',['capi','pepu']),
 C('Conductor del Año',['capi','pepu','maza','gaspi','pulpo']),
 ...['Oso','Cagón','Colgado','Quejón','Vaca','Fantasma','Doomscroller','Sabiondo','Ansioso','Tortuga'].map(x=>C(x+' del Año',ALL)),
 C('Musicólogo del Año',[],{fixed:'Se define por los minutos escuchados en el Spotify Wrapped.'}),
 C('Foto del Año',[{id:'chusmeria',t:'Chusmería',img:'img/foto1.jpg'},{id:'elobserva',t:'ÉL OBSERVA',img:'img/foto2.jpg'},{id:'vetealaltar',t:'VETE AL ALTAR',img:'img/foto3.jpg'},{id:'pavidolape',t:'Pavi dolape',img:'img/foto4.jpg'}],{kind:'foto'}),
 C('Tema del Año',txt(['Los Anormales — PEREZTROICOS, BaBY L, CaPI, G4SPI, LoLo, SaINT M','TAL VEZ — PEREZTROICOS, SaINT M, LoLo','TU RECUERDO — PEREZTROICOS, SaINT M, CaPI ft. Alexia Bernardi','ROSA REMIX — PEREZTROICOS, BaBY L ft. SaINT M']),{kind:'txt'}),
 C('Palabra del Año',txt(['Salalo y eso','-ico y eso','-il y eso','-cra y eso']),{kind:'txt'}),
 C('Juego del Año',txt(['Roblox','Minecraft','Mecha Chameleon','Puta (cartas de previa)']),{kind:'txt'}),
 C('Comida del Año',txt(['Bizcochos','Chorizos a la pomarola','Asado','Ponchito']),{kind:'txt'}),
 C('Bebida del Año',txt(['Mate','Cerveza','Fernet','Absolut']),{kind:'txt'}),
 ...['Host Juntadil','Asador','Gordo','Borracho','Enojón','Stickereador','Futbolista'].map(x=>C(x+' del Año',ALL)),
 C('Gato del Año',['lolo','maza','gaspi','pulpo','pavi']),
 C('Pedorro del Año',ALL),
 C('Vapudo del Año',['lolo','maza','pepu','pulpo','pavi']),
 C('Pajero del Año',ALL),
 C('Ausente del Año',ALL),
 C('Pibe del Año',['pulpo','pavi']),
 C('Pereztroico del Año',ALL,{top:true}),
];
const VOTABLE=CATS.filter(c=>!c.fixed);
const nomsOf=c=>c.noms.map(x=>typeof x==='string'?{id:x,t:PPL[x][0],ap:PPL[x][1],img:`img/${PPL[x][2]}.jpg`,person:1}:x);
const myPicks=()=>S.preds[me]?.picks||{};
const tally=(cid)=>{const t={};let n=0;for(const p of Object.values(S.preds)){const v=p?.picks?.[cid];if(v){t[v]=(t[v]||0)+1;n++}}return{t,n}};
function renderPA(){
  const mine=myPicks(),can=ready&&canPost();
  const done=VOTABLE.filter(c=>mine[c.id]).length;
  const voters=Object.values(S.preds).filter(p=>p&&Object.keys(p.picks||{}).length).length;
  $('paProg').innerHTML=ready?`<b>${done}</b> de ${VOTABLE.length} predicciones hechas <span class="muted">· ${voters} ${voters===1?'persona predijo':'personas predijeron'}</span><span class="bar"><i style="width:${done/VOTABLE.length*100}%"></i></span>`:'';
  $('paCats').innerHTML=CATS.map((c,i)=>{
    if(c.fixed)return`<article class="cat fixed"><div class="cn"><span>${String(i+1).padStart(2,'0')}</span>🏆 ${c.n}</div><p>🎧 ${c.fixed}</p></article>`;
    const{t,n}=tally(c.id);
    return`<article class="cat ${c.top?'top':''} ${c.kind||''}"><div class="cn"><span>${String(i+1).padStart(2,'0')}</span>${c.top?'<b class="gold">🏆 '+c.n+'</b><em>Máximo galardón</em>':'🏆 '+c.n}</div>
    <div class="noms">${nomsOf(c).map(o=>{const pct=n?Math.round((t[o.id]||0)/n*100):0,on=mine[c.id]===o.id;
      return`<button class="nom ${on?'on':''}" data-pick="${c.id}|${o.id}" ${can?'':'disabled'} aria-pressed="${on}">
        ${o.img?`<img src="${o.img}" alt="" ${o.person?`class="pa-av" style="object-position:${o.id==='lolo'?'50% 8%':'50% 30%'}"`:'class="pa-ph"'}>`:''}
        <span class="nt">${esc(o.person?o.ap:o.t)}${on?' ✓':''}</span><span class="pc2">${n?pct+'%':''}</span><span class="pb"><i style="width:${pct}%"></i></span></button>`}).join('')}</div></article>`}).join('');
  const box=$('paCm');const inp=box.querySelector('input'),val=inp?.value,foc=document.activeElement===inp;
  box.innerHTML=ready?commentBlock('pa2026'):'<p class="muted">Entrá para comentar.</p>';
  const ni=box.querySelector('input');if(ni&&val){ni.value=val}if(ni&&foc)ni.focus();
}
document.addEventListener('click',async e=>{const b=e.target.closest('[data-pick]');if(!b||!canPost())return;
  const[c,o]=b.dataset.pick.split('|');const p={...myPicks()};if(p[c]===o)delete p[c];else p[c]=o;
  S.preds[me]={picks:p};renderPA();
  try{chk(await sb.from('preds').upsert({user_id:me,picks:p,updated_at:new Date().toISOString()}))}catch(err){$('paErr').textContent=writeErr(err);soon()}});


/* ================= PÓKER ================= */
const PK={tables:[],lseats:[],cur:null,t:null,seats:[],hole:null,msg:'',busy:false,raiseTo:0};
const RK='23456789TJQKA',SU=['♣','♦','♥','♠'];
const cardHtml=(c,cls='')=>{if(c==null||c<0)return`<span class="pkc back ${cls}"></span>`;
  const r=RK[Math.floor(c/4)],s=c%4;return`<span class="pkc ${s===1||s===2?'red':''} ${cls}"><b>${r==='T'?'10':r}</b><i>${SU[s]}</i></span>`};
const POSD=[[50,90],[15,78],[4,47],[16,15],[50,5],[84,15],[96,47],[85,78]],POSM=[[50,93],[16,76],[15,47],[17,17],[50,6],[83,17],[85,47],[84,76]];
const pkSeatName=s=>s.bot_name?s.bot_name:(S.prof[s.user_id]?.name||'Jugador').split(' ')[0];
const pkMine=()=>PK.seats.find(s=>s.user_id===me);
const pkErr=e=>String(e?.message||e||'Error').replace(/^.*?:\s*/,'').slice(0,140);
async function pkRpc(fn,args){
  try{const r=await sb.rpc(fn,args);if(r.error)throw r.error;PK.msg='';return true}
  catch(e){PK.msg=pkErr(e);PK.sig='';pkRender();return false}
}
/* ---- lobby ---- */
async function pkLoadLobby(){
  if(!sb||!canPost())return;
  const [a,b]=await Promise.all([sb.from('poker_tables').select('id,name,street,hand_no,created_by,updated_at').order('updated_at',{ascending:false}).limit(30),
    sb.from('poker_seats').select('table_id,seat,user_id,bot_name')]);
  if(a.error||b.error){const L=$('pkList');if(L)L.innerHTML=`<p class="err">No se pudieron cargar las mesas: ${esc((a.error||b.error).message)}</p>`;return}
  PK.tables=a.data;PK.lseats=b.data;pkLobby();
}
function pkLobby(){
  const L=$('pkList');if(!L)return;
  if(!canPost()){L.innerHTML='<p class="muted">Entrá con tu cuenta para jugar.</p>';return}
  L.innerHTML=PK.tables.length?PK.tables.map(t=>{
    const ss=PK.lseats.filter(s=>s.table_id===t.id),hs=ss.filter(s=>s.user_id),bots=ss.length-hs.length;
    const live=!['idle'].includes(t.street);
    return`<article class="pkt"><div><b>${esc(t.name)}</b><small>${live?'🟢 En juego · mano #'+t.hand_no:'⏸ Esperando'} · ${ss.length}/8 ${bots?`· ${bots} bot${bots>1?'s':''}`:''}</small>
      <div class="pkav">${hs.map(s=>avatar(s.user_id,'s')).join('')}${'<span class="av s bot">🤖</span>'.repeat(bots)}</div></div>
      <div class="pkta"><button class="btn sm" data-pkopen="${esc(t.id)}">Entrar</button>${(t.created_by===me||owner)?`<button class="btn o sm" data-pkdel="${esc(t.id)}">Borrar</button>`:''}</div></article>`}).join('')
    :'<div class="empty"><b>No hay mesas</b>Creá una y avisale a los pibes, o practicá contra bots.</div>';
}
/* ---- mesa ---- */
async function pkLoad(){
  const id=PK.cur;if(!id)return;
  const [a,b,c]=await Promise.all([sb.from('poker_tables').select('*').eq('id',id).maybeSingle(),
    sb.from('poker_seats').select('*').eq('table_id',id),sb.from('poker_hole').select('seat,cards').eq('table_id',id).eq('user_id',me).maybeSingle()]);
  if(PK.cur!==id)return;
  if(a.error||b.error){$('pkFelt').innerHTML=`<p class="pk-wait">No se pudo cargar la mesa: ${esc((a.error||b.error).message)}</p>`;return}
  if(!a.data){pkClose();PK.msg='';return}
  const sig=JSON.stringify([a.data,b.data,c.data,PK.msg]);if(sig===PK.sig)return;PK.sig=sig;
  const newHand=PK.t&&PK.t.hand_no!==a.data.hand_no;
  PK.t=a.data;PK.seats=b.data||[];PK.hole=c.data?.cards||null;
  if(newHand)PK.raiseTo=0;
  pkRender();
}
function pkOpen(id){NHP.emit('pk:open',id);PK.sig='';PK.cur=id;PK.t=null;PK.seats=[];PK.hole=null;PK.msg='';PK.raiseTo=0;$('pk').hidden=false;document.body.style.overflow='hidden';
  $('pkFelt').innerHTML='<p class="pk-wait">Cargando mesa…</p>';$('pkBar').innerHTML='';pkLoad()}
function pkClose(){NHP.emit('pk:close');PK.cur=null;PK.t=null;$('pk').hidden=true;document.body.style.overflow='';pkLoadLobby()}
const betting=()=>PK.t&&['preflop','flop','turn','river'].includes(PK.t.street);
function pkRender(){
  const t=PK.t;if(!t)return;
  const mine=pkMine(),rot=mine?mine.seat:0;
  const by=Object.fromEntries(PK.seats.map(s=>[s.seat,s]));
  const res=t.street==='showdown'?t.results:null;
  const shown=Object.fromEntries((res?.shown||[]).map(x=>[x.seat,x]));
  const won=Object.fromEntries((res?.winners||[]).map(x=>[x.seat,x]));
  const potTotal=t.pot+PK.seats.reduce((a,s)=>a+s.bet,0);
  const elapsed=(Date.now()-Date.parse(t.last_action_at))/1000;
  $('pkName').textContent=t.name;
  $('pkInfo').textContent=t.hand_no?`Mano #${t.hand_no} · ciegas ${t.sb}/${t.bb}`:`Ciegas ${t.sb}/${t.bb}`;
  let h='';
  for(let s=0;s<8;s++){
    const[x,y]=(innerWidth<=700?POSM:POSD)[(s-rot+8)%8],st=by[s];
    if(!st){h+=`<div class="pks free" style="left:${x}%;top:${y}%">${mine?'':`<button class="btn sm" data-pksit="${s}">Sentarse</button>`}<button class="btn o sm" data-pkbot="${s}">+ Bot</button></div>`;continue}
    const inHand=t.street!=='idle'&&['active','allin','folded'].includes(st.status);
    let cards='';
    if(shown[s])cards=shown[s].cards.map(c=>cardHtml(c)).join('');
    else if(st.user_id===me&&PK.hole&&inHand)cards=PK.hole.map(c=>cardHtml(c,st.status==='folded'?'dim':'')).join('');
    else if(inHand&&st.status!=='folded')cards=cardHtml(-1)+cardHtml(-1);
    const turn=betting()&&t.to_act===s, w=won[s];
    const timer=turn?(st.bot_name?'<span class="pkthink">pensando…</span>':`<span class="pktime"><i style="animation-duration:${Math.max(1,35-elapsed)}s"></i></span>`):'';
    h+=`<div class="pks ${turn?'turn':''} ${st.status==='folded'?'fold':''} ${w?'win':''} ${st.user_id===me?'me':''}" style="left:${x}%;top:${y}%">
      ${st.user_id?`<div class="pkcam" data-cam="${esc(st.user_id)}"></div>`:''}<div class="pkcards">${cards}</div>
      <div class="pkp">${st.bot_name?'<span class="av s bot">🤖</span>':avatar(st.user_id,'s')}<div><b>${esc(pkSeatName(st))}</b><span>${st.stack.toLocaleString('es-AR')}</span></div>${t.dealer===s&&t.street!=='idle'?'<em class="pkd">D</em>':''}</div>
      <div class="pkla">${w?`🏆 +${w.amount}${w.hand?' · '+esc(w.hand):''}`:shown[s]?esc(shown[s].hand):esc(st.last_action||(st.stack===0&&!inHand?'Sin fichas':''))}</div>${timer}
      ${st.bot_name&&(!inHand||t.street==='showdown')?`<button class="pkx" data-pkrmbot="${s}" aria-label="Sacar bot">✕</button>`:''}</div>`;
    if(st.bet>0){const bx=x+(50-x)*.38,byy=y+(50-y)*.38;h+=`<div class="pkbet" style="left:${bx}%;top:${byy}%">${st.bet}</div>`}
  }
  const board=[0,1,2,3,4].map(i=>t.board[i]!=null?cardHtml(t.board[i]):'<span class="pkc slot"></span>').join('');
  let banner='';
  if(res){banner=(res.winners||[]).map(w=>`${esc(pkSeatName(by[w.seat]||{bot_name:'?'}))} gana ${w.amount}${w.hand?' con '+esc(w.hand.toLowerCase()):''}`).join(' · ')}
  h+=`<div class="pkmid"><div class="pkboard">${board}</div><div class="pkpot">${potTotal?'Pozo: '+potTotal.toLocaleString('es-AR'):t.street==='idle'?'Esperando para repartir':''}</div>${banner?`<div class="pkban">🏆 ${banner}</div>`:''}</div>`;
  $('pkFelt').innerHTML=h;
  /* barra */
  const B=$('pkBar');let b='';
  const ready2=PK.seats.filter(s=>s.stack>0&&!s.leaving).length>=2;
  if(!mine)b=`<p class="pkhint">Elegí un lugar libre y tocá <b>Sentarse</b>.</p>`;
  else if(betting()&&t.to_act===mine.seat){
    const tocall=Math.max(0,t.current_bet-mine.bet),maxTo=mine.bet+mine.stack,minTo=Math.min(t.current_bet+t.min_raise,maxTo);
    const half=Math.min(maxTo,t.current_bet+Math.max(t.min_raise,Math.round((potTotal+tocall)/2))),full=Math.min(maxTo,t.current_bet+Math.max(t.min_raise,potTotal+tocall));
    if(!PK.raiseTo||PK.raiseTo<minTo||PK.raiseTo>maxTo)PK.raiseTo=minTo;
    b=`<div class="pkacts"><button class="btn r" data-pkact="fold">Tirarse</button>
      <button class="btn o" data-pkact="${tocall?'call':'check'}">${tocall?(tocall>=mine.stack?'Pagar all-in '+mine.stack:'Pagar '+tocall):'Pasar'}</button>
      ${maxTo>t.current_bet?`<div class="pkraise"><div class="pkpre"><button class="btn o sm" data-pkto="${minTo}">Mín</button><button class="btn o sm" data-pkto="${half}">½ pozo</button><button class="btn o sm" data-pkto="${full}">Pozo</button><button class="btn o sm" data-pkto="${maxTo}">All-in</button></div>
        <div class="pkrow"><input type="range" id="pkR" min="${minTo}" max="${maxTo}" step="${t.bb/2}" value="${PK.raiseTo}" aria-label="Cantidad"><button class="btn" data-pkact="raise" id="pkRB">${t.current_bet?'Subir a':'Apostar'} ${PK.raiseTo>=maxTo?'(all-in) ':''}${PK.raiseTo}</button></div></div>`:''}</div>`;
  }else{
    const who=betting()&&t.to_act!=null&&by[t.to_act]?`Turno de <b>${esc(pkSeatName(by[t.to_act]))}</b>`:'';
    b=`<div class="pkacts">${who?`<p class="pkhint">${who}</p>`:''}
      ${t.street==='idle'?(ready2?'<button class="btn" data-pkact="start">🃏 Repartir</button>':'<p class="pkhint">Hacen falta al menos 2 jugadores con fichas. Sumá un bot o esperá a un amigo.</p>'):''}
      ${t.street==='showdown'?'<p class="pkhint">Próxima mano en unos segundos…</p>':''}
      ${mine.stack===0&&(!betting()||['out','folded'].includes(mine.status))?'<button class="btn" data-pkact="rebuy">Recargar 1.000 fichas</button>':''}</div>`;
  }
  B.innerHTML=b+(PK.msg?`<p class="err" style="margin:6px 0 0">${esc(PK.msg)}</p>`:'');
  const R=$('pkR');if(R)R.oninput=()=>{PK.raiseTo=+R.value;const mx=+R.max;$('pkRB').textContent=`${t.current_bet?'Subir a':'Apostar'} ${PK.raiseTo>=mx?'(all-in) ':''}${PK.raiseTo}`};
  $('pkLeave').hidden=!mine;
  $('pkLog').innerHTML=(t.log||[]).slice(-12).reverse().map(l=>`<li>${esc(l)}</li>`).join('');
  NHP.emit('pk:render');
}
document.addEventListener('click',async e=>{
  const b=e.target.closest('[data-pkopen],[data-pkdel],[data-pksit],[data-pkbot],[data-pkrmbot],[data-pkact],[data-pkto]');if(!b||PK.busy)return;
  const d=b.dataset,t=PK.cur;PK.busy=true;
  try{
    if(d.pkopen)pkOpen(d.pkopen);
    else if(d.pkdel){if(b.dataset.sure){await pkRpc('poker_delete',{t:d.pkdel});pkLoadLobby()}else{b.dataset.sure=1;b.textContent='¿Seguro?'}}
    else if(d.pksit)await pkRpc('poker_sit',{t,s:+d.pksit});
    else if(d.pkbot)await pkRpc('poker_add_bot',{t,s:+d.pkbot});
    else if(d.pkrmbot)await pkRpc('poker_remove_bot',{t,s:+d.pkrmbot});
    else if(d.pkto){PK.raiseTo=+d.pkto;pkRender()}
    else if(d.pkact==='start')await pkRpc('poker_start',{t});
    else if(d.pkact==='rebuy')await pkRpc('poker_rebuy',{t});
    else if(d.pkact==='raise')await pkRpc('poker_act',{t,p_action:'raise',p_amount:PK.raiseTo});
    else if(d.pkact)await pkRpc('poker_act',{t,p_action:d.pkact,p_amount:0});
    if(t&&!d.pkto)await pkLoad();
  }finally{PK.busy=false}
});
$('pkClose').onclick=pkClose;
$('pkLeave').onclick=async()=>{if(await pkRpc('poker_leave',{t:PK.cur}))pkLoad()};
$('pkNew').onsubmit=async e=>{e.preventDefault();const n=$('pkNm').value.trim()||'Mesa de '+(S.prof[me]?.name||'').split(' ')[0];
  const r=await sb.rpc('poker_create',{p_name:n,p_bots:+$('pkBots').value});
  if(r.error){$('pkErr').textContent=pkErr(r.error);return}$('pkNm').value='';pkOpen(r.data)};
$('pkSolo').onclick=async()=>{const r=await sb.rpc('poker_create',{p_name:'Práctica de '+((S.prof[me]?.name||'').split(' ')[0]||'alguien'),p_bots:3});
  if(r.error){$('pkErr').textContent=pkErr(r.error);return}pkOpen(r.data)};
let pkTmr=null;const pkSoon=()=>{clearTimeout(pkTmr);pkTmr=setTimeout(()=>{if(PK.cur)pkLoad();else pkLoadLobby()},150)};
let pkTicking=false;
setInterval(async()=>{
  if(!PK.cur||!PK.t||pkTicking||document.visibilityState!=='visible')return;
  if(PK.t.street==='idle')return;
  pkTicking=true;try{await sb.rpc('poker_tick',{t:PK.cur})}catch(_){}pkTicking=false;
},1300);
setInterval(()=>{if(PK.cur)pkLoad();else if(document.visibilityState==='visible'&&$('poker')?.getBoundingClientRect().top<innerHeight)pkLoadLobby()},5000);
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&PK.cur&&!$('pk').hidden)pkClose()});

addEventListener('resize',()=>{if(PK.cur)pkRender()});

/* ---------- notificaciones push ---------- */
const VAPID='BEo2OvGuUx8Eq1AC2eEBDsnGbV3cM3Y1vYOjsxczxVRcEAWs_NI1izcT-2QgtNERJbOVwgS7mxCeVlymJLmBajs';
const isIOS=/iPad|iPhone|iPod/.test(navigator.userAgent)||(navigator.platform==='MacIntel'&&navigator.maxTouchPoints>1);
const standalone=matchMedia('(display-mode: standalone)').matches||navigator.standalone===true;
const b64u=s=>{const p='='.repeat((4-s.length%4)%4),b=atob((s+p).replace(/-/g,'+').replace(/_/g,'/'));return Uint8Array.from(b,c=>c.charCodeAt(0))};
let swReg=null;
async function swInit(){if(!('serviceWorker' in navigator))return null;try{swReg=await navigator.serviceWorker.register('/sw.js');return swReg}catch(_){return null}}
async function pushState(){
  if(!('serviceWorker' in navigator)||!('PushManager' in window)||!('Notification' in window))return isIOS&&!standalone?'ios':'no';
  if(Notification.permission==='denied')return'denied';
  const r=swReg||await swInit();const s=r&&await r.pushManager.getSubscription();
  return s&&Notification.permission==='granted'?'on':'off';
}
async function pushSave(sub){const j=sub.toJSON();await sb.rpc('push_save',{p_endpoint:j.endpoint,p_p256dh:j.keys.p256dh,p_auth:j.keys.auth})}
async function pushOn(){
  const st=await pushState();
  if(st==='ios'){pushInfo('ios');return}
  if(st==='no'){pushInfo('no');return}
  if(st==='denied'){pushInfo('denied');return}
  const perm=await Notification.requestPermission();
  if(perm!=='granted'){pushInfo('denied');return}
  const r=swReg||await swInit();await navigator.serviceWorker.ready;
  let sub=await r.pushManager.getSubscription();
  if(!sub)sub=await r.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:b64u(VAPID)});
  await pushSave(sub);pushUI();hideNudge();
  try{r.showNotification('🔔 Avisos activados',{body:'Te vamos a avisar cuando haya algo nuevo en NHP.',icon:'/icon-192.png'})}catch(_){}
}
async function pushOff(){const r=swReg||await swInit();const s=r&&await r.pushManager.getSubscription();
  if(s){try{await sb.rpc('push_remove',{p_endpoint:s.endpoint})}catch(_){}await s.unsubscribe()}pushUI()}
function pushInfo(k){
  view={t:'info'};
  const msg={ios:`<h3 class="pih">Activá los avisos en iPhone</h3><ol class="pio"><li>Abrí esta página en <b>Safari</b>.</li><li>Tocá el botón <b>Compartir</b> (el cuadrado con la flecha para arriba).</li><li>Elegí <b>Agregar a inicio</b> y después <b>Agregar</b>.</li><li>Abrí <b>NHP</b> desde el ícono nuevo en tu pantalla de inicio.</li><li>Tocá <b>🔕 Activar avisos</b> (arriba) y aceptá.</li></ol><p class="muted">Hace falta iOS 16.4 o más nuevo.</p>`,
    no:`<h3 class="pih">Este navegador no admite avisos</h3><p>Probá con Chrome, Edge, Firefox o Safari actualizados. En iPhone, agregá la página a tu pantalla de inicio desde Safari.</p>`,
    denied:`<h3 class="pih">Los avisos están bloqueados</h3><p>Los bloqueaste antes para esta página. Para habilitarlos:</p><ul class="pio"><li><b>En PC:</b> tocá el candado 🔒 al lado de la dirección → <b>Notificaciones</b> → <b>Permitir</b>, y recargá.</li><li><b>En Android:</b> tocá el candado o los tres puntos → <b>Configuración del sitio</b> → <b>Notificaciones</b> → <b>Permitir</b>.</li><li><b>En iPhone:</b> Ajustes → Notificaciones → <b>NHP</b> → activar.</li></ul>`}[k];
  $('shB').innerHTML=msg;open(view);
}
async function pushUI(){
  const b=$('bellBtn');if(!b)return;const st=await pushState();
  b.hidden=!me||!canPost();b.dataset.st=st;
  b.textContent=st==='on'?'🔔 Avisos on':'🔕 Activar avisos';b.classList.toggle('on',st==='on');
  if(st==='on'){const r=swReg;const s=r&&await r.pushManager.getSubscription();if(s&&!pushUI.saved){pushUI.saved=1;pushSave(s).catch(()=>{})}}
  if(st!=='on'&&st!=='no'&&canPost()&&!nudgeSeen())showNudge(st);
}
const nudgeSeen=()=>{try{return localStorage.getItem('nhpNudge')==='1'}catch(_){return false}};
function showNudge(st){const n=$('nudge');if(!n||!n.hidden)return;
  $('nudgeTxt').innerHTML=st==='ios'?'<b>¿Querés enterarte de todo?</b> Agregá NHP a tu pantalla de inicio y activá los avisos.':'<b>¿Querés enterarte de todo?</b> Activá los avisos: publicaciones, comentarios y mesas de póker.';
  n.hidden=false}
function hideNudge(){const n=$('nudge');if(n)n.hidden=true;try{localStorage.setItem('nhpNudge','1')}catch(_){}}
$('bellBtn').onclick=()=>$('bellBtn').dataset.st==='on'?pushOff():pushOn();
$('nudgeGo').onclick=()=>{hideNudge();pushOn()};
$('nudgeNo').onclick=hideNudge;
swInit();

/* ---------- puente para los otros módulos (chat.js, juegos.js) ---------- */
const NHP=window.NHP={
  S,esc,avatar,nameOf,ago,safeUrl,writeErr,open:o=>open(o),$,
  get sb(){return sb},get me(){return me},get owner(){return owner},get ready(){return ready},
  canPost:()=>canPost(),isMember:()=>canPost(),members:()=>members(),
  pubUrl:p=>pubUrl(p),putFile:(f,pre)=>putFile(f,pre),
  pk:()=>PK,
  _h:{},on(ev,f){(this._h[ev]=this._h[ev]||[]).push(f)},emit(ev,...a){for(const f of this._h[ev]||[])try{f(...a)}catch(e){console.warn(ev,e)}},
  gala:null,
  galaLocal(){const d=this.gala?new Date(this.gala):new Date('2027-01-02T00:00:00-03:00');const z=new Date(d.getTime()-3*3600e3);return z.toISOString().slice(0,16)}
};
/* ---------- boot ---------- */
(async()=>{
  if(!window.supabase||!/^https:\/\//.test(CFG.url||'')||!CFG.anonKey||/PEGA_ACA/.test(CFG.anonKey)){gate('config');return}
  sb=window.supabase.createClient(CFG.url,CFG.anonKey);
  NHP.emit('sb');
  let channel=null;
  const start=async session=>{
    if(!session){me=null;ready=false;if(channel){sb.removeChannel(channel);channel=null}if(!$('auF'))gate('auth','login');return}
    if(me===session.user.id&&ready)return;
    me=session.user.id;meEmail=session.user.email||'';
    await loadAll();
    if(!channel){channel=sb.channel('nhp');for(const tb of ['profiles','posts','likes','comments','preds'])channel.on('postgres_changes',{event:'*',schema:'public',table:tb},soon);channel.subscribe();
      const pc=sb.channel('poker');for(const tb of ['poker_tables','poker_seats','poker_hole'])pc.on('postgres_changes',{event:'*',schema:'public',table:tb},pkSoon);pc.subscribe();
      pkLoadLobby();NHP.emit('ready');}
  };
  sb.auth.onAuthStateChange((ev,session)=>{setTimeout(()=>start(session),0)});
  const{data}=await sb.auth.getSession();start(data.session);
  setInterval(()=>{if(ready&&document.visibilityState==='visible')loadAll()},60000);
})();
}
