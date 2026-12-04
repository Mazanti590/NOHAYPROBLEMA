/* ===== NHP · chat: grupo, privados (tipo WhatsApp) y chat de mesas ===== */
(()=>{
const N=window.NHP,$=id=>document.getElementById(id),esc=N.esc;
const C={msgs:{},reads:{},cur:null,loaded:false,boxes:{},rec:null};
const dmRoom=u=>'dm:'+[N.me,u].sort().join(':');
const other=r=>{const[,a,b]=r.split(':');return a===N.me?b:a};
const tm=t=>{const d=new Date(t),n=new Date();return d.toDateString()===n.toDateString()?d.toLocaleTimeString('es-AR',{hour:'2-digit',minute:'2-digit'}):d.toLocaleDateString('es-AR',{day:'numeric',month:'short'})+' '+d.toLocaleTimeString('es-AR',{hour:'2-digit',minute:'2-digit'})};
const roomName=r=>r==='group'?'Grupo NHP':N.nameOf(other(r));
const add=m=>{const a=C.msgs[m.room]=C.msgs[m.room]||[];if(a.some(x=>x.id===m.id))return false;a.push(m);a.sort((x,y)=>x.created_at<y.created_at?-1:1);return true};
const unread=r=>{const rd=C.reads[r]||'';return(C.msgs[r]||[]).filter(m=>m.user_id!==N.me&&m.created_at>rd).length};
const mediaUrl=m=>m.path?N.pubUrl(m.path):'';

async function load(){
  if(!N.sb||!N.isMember())return;
  const [a,b]=await Promise.all([N.sb.from('messages').select('*').or('room.eq.group,room.like.dm:*').order('created_at',{ascending:false}).limit(800),
    N.sb.from('chat_reads').select('*')]);
  if(a.error){console.warn(a.error);return}
  C.msgs={};for(const m of a.data.reverse())add(m);
  C.reads={};for(const r of b.data||[])C.reads[r.room]=r.read_at;
  C.loaded=true;badge();if(C.cur)renderConv();else if(isOpen())renderList();
}
function badge(){
  const n=Object.keys(C.msgs).reduce((a,r)=>a+unread(r),0);
  for(const id of ['chatBadge','chatBadge2']){const b=$(id);if(b){b.textContent=n>99?'99+':n;b.hidden=!n}}
  const fb=$('chatFab');if(fb)fb.hidden=!N.isMember();
  const nb=$('chatNav');if(nb)nb.hidden=!N.isMember();
}
async function markRead(r){
  const last=(C.msgs[r]||[]).at(-1);if(!last)return;
  if(C.reads[r]&&C.reads[r]>=last.created_at)return;
  C.reads[r]=last.created_at;badge();
  try{await N.sb.from('chat_reads').upsert({user_id:N.me,room:r,read_at:last.created_at})}catch(_){}
}
const isOpen=()=>!$('chatP').hidden;
function openPanel(room){$('chatP').hidden=false;document.body.classList.add('chat-on');if(room)openConv(room);else{C.cur=null;renderList()}if(!C.loaded)load()}
function closePanel(){$('chatP').hidden=true;document.body.classList.remove('chat-on');C.cur=null;stopRec(true)}
function renderList(){
  const rooms=['group',...N.members().filter(u=>u!==N.me).map(dmRoom)];
  const last=r=>(C.msgs[r]||[]).at(-1);
  rooms.sort((a,b)=>a==='group'?-1:b==='group'?1:((last(b)?.created_at||'')>(last(a)?.created_at||'')?1:-1));
  const prev=m=>!m?'<i>Sin mensajes todavía</i>':esc((m.user_id===N.me?'Vos: ':'')+(m.kind==='image'?'📷 Foto':m.kind==='audio'?'🎤 Audio':m.body)).slice(0,60);
  $('chatB').innerHTML=`<div class="ch-head"><b>💬 Chats</b><button class="ch-x" data-chx aria-label="Cerrar">✕</button></div>
  <div class="ch-list">${rooms.map(r=>{const m=last(r),u=unread(r);return`<button class="ch-row" data-room="${esc(r)}">
    ${r==='group'?'<span class="av ch-grp">NHP</span>':N.avatar(other(r))}<span class="ch-mid"><b>${esc(roomName(r))}</b><small>${prev(m)}</small></span>
    <span class="ch-meta">${m?`<small>${esc(tm(m.created_at))}</small>`:''}${u?`<em>${u}</em>`:''}</span></button>`}).join('')}</div>`;
}
function bubble(m,compact){
  const mine=m.user_id===N.me,grp=!m.room.startsWith('dm:');
  let body='';
  if(m.kind==='image')body=`<img class="ch-img" src="${esc(mediaUrl(m))}" alt="Foto" loading="lazy" data-zoom="${esc(mediaUrl(m))}">`;
  else if(m.kind==='audio')body=`<audio controls preload="none" src="${esc(mediaUrl(m))}"></audio>`;
  if(m.body)body+=`<p>${esc(m.body)}</p>`;
  return`<div class="ch-msg ${mine?'me':''}">${!mine&&grp?N.avatar(m.user_id,'s'):''}<div class="ch-bub">${!mine&&grp?`<b>${esc(N.nameOf(m.user_id))}</b>`:''}${body}
    <small>${esc(tm(m.created_at))}${(mine||N.owner)&&!compact?` · <button class="ch-del" data-del="${esc(m.id)}">borrar</button>`:''}</small></div></div>`;
}
function openConv(r){C.cur=r;renderConv(true)}
function renderConv(scroll){
  const r=C.cur,B=$('chatB');if(!r)return;
  const keep=$('chIn')?.value||'',wasBottom=!$('chMsgs')||$('chMsgs').scrollHeight-$('chMsgs').scrollTop-$('chMsgs').clientHeight<80;
  const ms=C.msgs[r]||[];
  B.innerHTML=`<div class="ch-head"><button class="ch-x" data-chback aria-label="Volver">←</button>${r==='group'?'<span class="av s ch-grp">NHP</span>':N.avatar(other(r),'s')}<b>${esc(roomName(r))}</b><span style="flex:1"></span><button class="ch-x" data-chx aria-label="Cerrar">✕</button></div>
  <div class="ch-msgs" id="chMsgs">${ms.length?ms.map(m=>bubble(m)).join(''):`<p class="ch-empty">${r==='group'?'Arrancá la charla del grupo 👋':'Mandale el primer mensaje a '+esc(roomName(r))}</p>`}</div>
  <form class="ch-comp" id="chF"><label class="ch-ic" title="Mandar foto">📷<input type="file" accept="image/*" id="chImg" hidden></label>
    <input id="chIn" maxlength="1000" placeholder="Escribí un mensaje…" autocomplete="off" value="${esc(keep)}">
    <button type="button" class="ch-ic" id="chMic" title="Grabar audio">🎤</button><button class="ch-send" aria-label="Enviar">➤</button></form>
  <div class="ch-rec" id="chRec" hidden><span class="dot"></span><span id="chRecT">0:00</span><span style="flex:1">Grabando…</span><button type="button" class="btn o sm" id="chRecX">Cancelar</button><button type="button" class="btn sm" id="chRecOk">Enviar audio</button></div>`;
  const box=$('chMsgs');if(scroll||wasBottom)box.scrollTop=box.scrollHeight;
  $('chF').onsubmit=e=>{e.preventDefault();sendText(r,$('chIn'))};
  $('chImg').onchange=e=>{const f=e.target.files[0];e.target.value='';if(f)sendFile(r,f,'image')};
  $('chMic').onclick=()=>startRec(r);
  if(isOpen())markRead(r);
}
async function sendText(r,inp){const t=inp.value.trim();if(!t)return;inp.value='';
  const x=await N.sb.from('messages').insert({room:r,body:t}).select().single();
  if(x.error){inp.value=t;alertMsg(x.error)}else{add(x.data);refreshRoom(r)}}
async function sendFile(r,f,kind,body=''){
  if(f.size>25*1024*1024)return alertMsg('El archivo pesa más de 25 MB');
  try{const path=await N.putFile(f,'chat-');
    const x=await N.sb.from('messages').insert({room:r,kind,path,body}).select().single();if(x.error)throw x.error;add(x.data);refreshRoom(r)}
  catch(e){alertMsg(e)}}
function alertMsg(e){const m=typeof e==='string'?e:N.writeErr(e);const i=$('chIn');if(i){i.placeholder=m;setTimeout(()=>{if($('chIn'))$('chIn').placeholder='Escribí un mensaje…'},4000)}}
/* --- audios --- */
async function startRec(r){
  if(!navigator.mediaDevices?.getUserMedia||!window.MediaRecorder)return alertMsg('Este navegador no puede grabar audio');
  let st;try{st=await navigator.mediaDevices.getUserMedia({audio:true})}catch(_){return alertMsg('Permití el micrófono para grabar')}
  const type=['audio/webm;codecs=opus','audio/mp4','audio/ogg;codecs=opus','audio/webm'].find(t=>MediaRecorder.isTypeSupported(t))||'';
  const rec=new MediaRecorder(st,type?{mimeType:type}:{}),chunks=[];
  rec.ondataavailable=e=>e.data.size&&chunks.push(e.data);
  C.rec={rec,st,chunks,room:r,t0:Date.now(),cancel:false,timer:setInterval(()=>{const s=Math.floor((Date.now()-C.rec.t0)/1000);$('chRecT')&&($('chRecT').textContent=Math.floor(s/60)+':'+String(s%60).padStart(2,'0'));if(s>=180)stopRec(false)},250)};
  rec.onstop=()=>{const c=C.rec;C.rec=null;clearInterval(c.timer);c.st.getTracks().forEach(t=>t.stop());$('chRec')&&($('chRec').hidden=true);$('chF')&&($('chF').hidden=false);
    if(c.cancel||!chunks.length)return;const mt=rec.mimeType||type||'audio/webm',ext=mt.includes('mp4')?'m4a':mt.includes('ogg')?'ogg':'webm';
    sendFile(c.room,new File([new Blob(chunks,{type:mt})],'audio.'+ext,{type:mt}),'audio')};
  rec.start();$('chRec').hidden=false;$('chF').hidden=true;
  $('chRecX').onclick=()=>stopRec(true);$('chRecOk').onclick=()=>stopRec(false);
}
function stopRec(cancel){if(!C.rec)return;C.rec.cancel=cancel;try{C.rec.rec.stop()}catch(_){}}
function refreshRoom(r){badge();if(isOpen()){if(C.cur===r)renderConv();else if(!C.cur)renderList()}for(const b of C.boxes[r]||[])b.render()}
/* --- chat compacto para mesas de juego --- */
N.chatBox=(el,room)=>{
  const box={el,room,render(){
    const ms=(C.msgs[room]||[]).slice(-60),L=el.querySelector('.cb-msgs');if(!L)return;const bot=L.scrollHeight-L.scrollTop-L.clientHeight<60;
    L.innerHTML=ms.length?ms.map(m=>`<div class="cb-m ${m.user_id===N.me?'me':''}"><b>${esc(m.user_id===N.me?'Vos':N.nameOf(m.user_id).split(' ')[0])}</b> ${esc(m.body)}</div>`).join(''):'<p class="muted" style="margin:6px 0">Escribí algo a la mesa 👋</p>';
    if(bot)L.scrollTop=L.scrollHeight}};
  el.innerHTML=`<div class="cb-msgs"></div><form class="cb-f"><input maxlength="300" placeholder="Chat de la mesa…" autocomplete="off"><button class="btn sm">➤</button></form>`;
  el.querySelector('form').onsubmit=e=>{e.preventDefault();sendText(room,el.querySelector('input'))};
  (C.boxes[room]=C.boxes[room]||[]).push(box);
  N.sb.from('messages').select('*').eq('room',room).order('created_at',{ascending:false}).limit(60).then(r=>{if(!r.error)r.data.forEach(add);box.render()});
  box.render();
  return()=>{C.boxes[room]=(C.boxes[room]||[]).filter(b=>b!==box)};
};
/* --- eventos --- */
document.addEventListener('click',async e=>{
  const t=e.target.closest('[data-room],[data-chx],[data-chback],[data-dm],[data-del],[data-zoom],#chatFab,#chatNav');if(!t)return;
  if(t.id==='chatFab'||t.id==='chatNav'){isOpen()?closePanel():openPanel();return}
  const d=t.dataset;
  if(d.room)openConv(d.room);
  else if('chx' in d)closePanel();
  else if('chback' in d){C.cur=null;renderList()}
  else if(d.dm){const sh=$('sheet');if(sh?.open)sh.close();openPanel(dmRoom(d.dm))}
  else if(d.zoom){window.open(d.zoom,'_blank','noopener')}
  else if(d.del){if(!t.dataset.sure){t.dataset.sure=1;t.textContent='¿seguro?';return}
    const r=await N.sb.from('messages').delete().eq('id',d.del);if(!r.error){for(const k in C.msgs)C.msgs[k]=C.msgs[k].filter(m=>m.id!==d.del);refreshRoom(C.cur)}}
});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&isOpen())closePanel()});
N.on('ready',()=>{
  load();
  N.sb.channel('chat').on('postgres_changes',{event:'INSERT',schema:'public',table:'messages'},p=>{const m=p.new;if(add(m))refreshRoom(m.room)})
    .on('postgres_changes',{event:'DELETE',schema:'public',table:'messages'},p=>{const id=p.old?.id;if(!id)return;for(const k in C.msgs){const n=C.msgs[k].length;C.msgs[k]=C.msgs[k].filter(m=>m.id!==id);if(C.msgs[k].length!==n)refreshRoom(k)}}).subscribe();
  setInterval(()=>{if(document.visibilityState==='visible')load()},45000);
  if(location.hash==='#chat')openPanel();
});
N.on('render',badge);
addEventListener('hashchange',()=>{if(location.hash==='#chat'&&N.ready)openPanel()});
})();
