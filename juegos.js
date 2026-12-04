/* ===== NHP · juegos: música, cámaras, cuenta regresiva, ruleta, blackjack y truco ===== */
(()=>{
const N=window.NHP,$=id=>document.getElementById(id),esc=N.esc;
const rpc=async(fn,args)=>{const r=await N.sb.rpc(fn,args);if(r.error)throw r.error;return r.data};
const errTxt=e=>String(e?.message||e||'Error').slice(0,140);
const fmt=n=>Number(n||0).toLocaleString('es-AR');

/* ================= MÚSICA DE CASINO (generada en el momento, sin archivos) ================= */
const M={ctx:null,master:null,timer:null,next:0,step:0,on:false};
const pref=()=>{try{return localStorage.getItem('nhpMusic')!=='0'}catch(_){return true}};
const setPref=v=>{try{localStorage.setItem('nhpMusic',v?'1':'0')}catch(_){}};
const hz=n=>440*Math.pow(2,(n-69)/12);
const PROG=[{b:50,c:[53,57,60,64]},{b:43,c:[53,57,59,64]},{b:48,c:[52,55,59,62]},{b:45,c:[55,58,61,64]}];
const SCALE=[62,64,65,67,69,72,74,76];
function mVoice(t,f,dur,type,vol,attack=0.01,cut=2400){
  const o=M.ctx.createOscillator(),g=M.ctx.createGain(),lp=M.ctx.createBiquadFilter();
  o.type=type;o.frequency.value=f;lp.type='lowpass';lp.frequency.value=cut;
  g.gain.setValueAtTime(0.0001,t);g.gain.exponentialRampToValueAtTime(vol,t+attack);g.gain.exponentialRampToValueAtTime(0.0001,t+dur);
  o.connect(lp);lp.connect(g);g.connect(M.master);o.start(t);o.stop(t+dur+0.05);
}
function mHat(t,vol){
  const len=0.05,b=M.ctx.createBuffer(1,M.ctx.sampleRate*len,M.ctx.sampleRate),d=b.getChannelData(0);
  for(let i=0;i<d.length;i++)d[i]=(Math.random()*2-1)*(1-i/d.length);
  const s=M.ctx.createBufferSource(),hp=M.ctx.createBiquadFilter(),g=M.ctx.createGain();
  hp.type='highpass';hp.frequency.value=7000;g.gain.value=vol;s.buffer=b;s.connect(hp);hp.connect(g);g.connect(M.master);s.start(t);
}
function mSchedule(){
  const spb=60/92,s16=spb/4;
  while(M.next<M.ctx.currentTime+0.2){
    const st=M.step%64,bar=Math.floor(st/16),pos=st%16,ch=PROG[bar],t=M.next,sw=(pos%4===2)?s16*0.33:0;
    if(pos%4===0){const walk=[ch.b,ch.b+7,ch.b+12,ch.b+(pos===12?11:4)][pos/4];mVoice(t,hz(walk-12+12),spb*0.9,'triangle',0.32,0.01,900)}
    if(pos===4||pos===12)ch.c.forEach((n,i)=>mVoice(t+sw+i*0.012,hz(n),spb*1.6,'sine',0.07,0.02,1800));
    if(pos===0)ch.c.forEach(n=>mVoice(t,hz(n),spb*3.8,'triangle',0.025,0.4,1200));
    if(pos%2===0)mHat(t+sw,pos%4===0?0.035:0.02);
    if(pos%2===0&&Math.random()<0.22)mVoice(t+sw,hz(SCALE[Math.floor(Math.random()*SCALE.length)]+12),spb*1.2,'sine',0.05,0.005,4000);
    M.next+=s16;M.step++;
  }
}
function musicStart(){
  if(M.on)return;try{M.ctx=M.ctx||new (window.AudioContext||window.webkitAudioContext)()}catch(_){return}
  M.ctx.resume();M.master=M.ctx.createGain();M.master.gain.value=0.5;
  const comp=M.ctx.createDynamicsCompressor();M.master.connect(comp);comp.connect(M.ctx.destination);
  M.next=M.ctx.currentTime+0.05;M.step=0;M.timer=setInterval(mSchedule,40);M.on=true;musicUI();
}
function musicStop(){if(!M.on)return;clearInterval(M.timer);try{M.master.disconnect()}catch(_){}M.on=false;musicUI()}
function musicUI(){document.querySelectorAll('.mus-btn').forEach(b=>{b.textContent=M.on?'🎵 Música on':'🔇 Música';b.classList.toggle('on',M.on)})}
const games=new Set();
function gameOpen(k){games.add(k);if(pref())musicStart();musicUI()}
function gameClose(k){games.delete(k);if(!games.size)musicStop()}
document.addEventListener('click',e=>{if(e.target.closest('.mus-btn')){if(M.on){musicStop();setPref(false)}else{setPref(true);musicStart()}}});

/* ================= CÁMARAS EN LA MESA DE PÓKER (WebRTC, de navegador a navegador) ================= */
const R={room:null,ch:null,stream:null,pcs:new Map(),vids:new Map(),peers:[]};
const ICE={iceServers:[{urls:['stun:stun.l.google.com:19302','stun:stun1.l.google.com:19302']}]};
const sig=m=>R.ch&&R.ch.send({type:'broadcast',event:'sig',payload:{...m,from:N.me}});
function vidFor(uid,stream,muted){
  let v=R.vids.get(uid);
  if(!v){v=document.createElement('video');v.autoplay=true;v.playsInline=true;v.className='camv';R.vids.set(uid,v)}
  v.muted=!!muted;if(v.srcObject!==stream)v.srcObject=stream;v.play().catch(()=>{});placeVids();
}
function dropVid(uid){const v=R.vids.get(uid);if(v){v.srcObject=null;v.remove();R.vids.delete(uid)}placeVids()}
function placeVids(){document.querySelectorAll('[data-cam]').forEach(el=>{const v=R.vids.get(el.dataset.cam);if(v&&v.parentNode!==el)el.appendChild(v);el.classList.toggle('on',!!v)})}
function pcNew(key,peer){
  const pc=new RTCPeerConnection(ICE);R.pcs.set(key,pc);
  pc.onicecandidate=e=>{if(e.candidate)sig({type:'ice',to:peer,dir:key.startsWith('out')?'out':'in',c:e.candidate.toJSON()})};
  pc.onconnectionstatechange=()=>{if(['failed','closed'].includes(pc.connectionState)){R.pcs.delete(key);if(key.startsWith('in:'))dropVid(peer)}};
  return pc;
}
async function call(peer){
  if(!R.stream||R.pcs.has('out:'+peer))return;
  const pc=pcNew('out:'+peer,peer);R.stream.getTracks().forEach(t=>pc.addTrack(t,R.stream));
  const o=await pc.createOffer();await pc.setLocalDescription(o);sig({type:'offer',to:peer,sdp:{type:pc.localDescription.type,sdp:pc.localDescription.sdp}});
}
async function onSig(m){
  if(m.to!==N.me&&m.to!=='*')return;
  if(m.type==='offer'){R.pcs.get('in:'+m.from)?.close();const pc=pcNew('in:'+m.from,m.from);
    pc.ontrack=e=>vidFor(m.from,e.streams[0]);await pc.setRemoteDescription(m.sdp);const a=await pc.createAnswer();await pc.setLocalDescription(a);sig({type:'answer',to:m.from,sdp:{type:pc.localDescription.type,sdp:pc.localDescription.sdp}})}
  else if(m.type==='answer'){await R.pcs.get('out:'+m.from)?.setRemoteDescription(m.sdp)}
  else if(m.type==='ice'){const pc=R.pcs.get((m.dir==='out'?'in:':'out:')+m.from);if(pc)try{await pc.addIceCandidate(m.c)}catch(_){}}
  else if(m.type==='bye'){R.pcs.get('in:'+m.from)?.close();R.pcs.delete('in:'+m.from);dropVid(m.from)}
}
function rtcJoin(room){
  rtcLeave();R.room=room;
  R.ch=N.sb.channel('rtc:'+room,{config:{broadcast:{self:false},presence:{key:N.me}}});
  R.ch.on('broadcast',{event:'sig'},({payload})=>onSig(payload).catch(()=>{}));
  const myCh=R.ch;
  R.ch.on('presence',{event:'sync'},()=>{
    if(R.ch!==myCh)return;
    R.peers=Object.keys(myCh.presenceState()).filter(u=>u!==N.me);
    for(const [k,pc] of R.pcs){const p=k.split(':')[1];if(!R.peers.includes(p)){pc.close();R.pcs.delete(k);if(k.startsWith('in:'))dropVid(p)}}
    if(R.stream)R.peers.forEach(p=>call(p).catch(()=>{}));
  });
  R.ch.subscribe(s=>{if(s==='SUBSCRIBED')R.ch.track({cam:!!R.stream})});
  camUI();
}
function rtcLeave(){camOff();for(const pc of R.pcs.values())pc.close();R.pcs.clear();for(const u of [...R.vids.keys()])dropVid(u);if(R.ch){N.sb.removeChannel(R.ch);R.ch=null}R.room=null}
async function camOn(){
  if(!navigator.mediaDevices?.getUserMedia){alert('Este navegador no permite usar la cámara');return}
  try{R.stream=await navigator.mediaDevices.getUserMedia({video:{width:{ideal:320},height:{ideal:240},facingMode:'user'},audio:false})}
  catch(_){const b=$('pkCam');if(b)b.textContent='📷 Permití la cámara';return}
  vidFor(N.me,R.stream,true);R.ch?.track({cam:true});R.peers.forEach(p=>call(p).catch(()=>{}));camUI();
}
function camOff(){if(!R.stream)return;R.stream.getTracks().forEach(t=>t.stop());R.stream=null;
  for(const [k,pc] of R.pcs)if(k.startsWith('out:')){pc.close();R.pcs.delete(k)}sig({type:'bye',to:'*'});dropVid(N.me);R.ch?.track({cam:false});camUI()}
function camUI(){const b=$('pkCam');if(b){b.textContent=R.stream?'📷 Apagar cámara':'📷 Prender cámara';b.classList.toggle('on',!!R.stream)}}
let pkChatOff=null;
N.on('pk:open',id=>{gameOpen('pk');rtcJoin('poker:'+id);if(pkChatOff)pkChatOff();pkChatOff=N.chatBox($('pkChat'),'poker:'+id)});
N.on('pk:close',()=>{gameClose('pk');rtcLeave();if(pkChatOff){pkChatOff();pkChatOff=null}});
N.on('pk:render',placeVids);
document.addEventListener('click',e=>{if(e.target.closest('#pkCam'))R.stream?camOff():camOn()});

/* ================= CUENTA REGRESIVA A LA GALA ================= */
async function galaLoad(){
  if(!N.sb)return;
  const r=await N.sb.from('site_settings').select('value').eq('key','gala_at').maybeSingle();
  if(!r.error&&r.data)N.gala=String(r.data.value);
  galaTick();
}
function galaTick(){
  const at=new Date(N.gala||'2027-01-02T00:00:00-03:00').getTime(),d=at-Date.now();
  const AR={timeZone:'America/Argentina/Buenos_Aires'},dd=new Date(at),when=dd.toLocaleDateString('es-AR',{...AR,weekday:'long',day:'numeric',month:'long',year:'numeric'})+' · '+dd.toLocaleTimeString('es-AR',{...AR,hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  document.querySelectorAll('.gala-cd').forEach(el=>{
    if(d<=0){el.innerHTML=`<div class="cd-t">🏆 ¡Llegó la gala de los Pérez Awards 2026!</div>`;return}
    const s=Math.floor(d/1000),u=[[Math.floor(s/86400),'días'],[Math.floor(s%86400/3600),'horas'],[Math.floor(s%3600/60),'min'],[s%60,'seg']];
    el.innerHTML=`<div class="cd-t">Faltan para la gala de los <b>Pérez Awards 2026</b></div><div class="cd-n">${u.map(([n,l])=>`<span><b>${String(n).padStart(2,'0')}</b><small>${l}</small></span>`).join('')}</div><div class="cd-w">${esc(when)} hs</div>`;
  });
}
setInterval(galaTick,1000);
N.on('sb',()=>{galaLoad();N.sb.channel('settings').on('postgres_changes',{event:'*',schema:'public',table:'site_settings'},galaLoad).subscribe()});
N.on('settings',galaLoad);
setInterval(galaLoad,120000);

/* ================= BILLETERA ================= */
let chips=null;
async function wallet(){try{chips=await rpc('wallet_me');}catch(_){}walletUI();return chips}
function walletUI(){document.querySelectorAll('.wallet').forEach(el=>el.innerHTML=chips==null?'':`🪙 <b>${fmt(chips)}</b> fichas ${chips<50?'<button class="btn sm" data-rebuy>Recargar 1.000</button>':''}`)}
document.addEventListener('click',async e=>{if(e.target.closest('[data-rebuy]')){try{chips=await rpc('wallet_rebuy')}catch(_){}walletUI()}});

/* ================= RULETA EUROPEA ================= */
const WHEEL=[0,32,15,19,4,21,2,25,17,34,6,27,13,36,11,30,8,23,10,5,24,16,33,1,20,14,31,9,22,18,29,7,28,12,35,3,26];
const REDS=new Set([1,3,5,7,9,12,14,16,18,19,21,23,25,27,30,32,34,36]);
const col=n=>n===0?'g':REDS.has(n)?'r':'b';
const RL={bets:{},chip:10,spinning:false,rot:0,last:null};
function wheelSvg(){
  const seg=360/37,R0=150,ri=105;let s='';
  WHEEL.forEach((n,i)=>{const a0=(i*seg-seg/2-90)*Math.PI/180,a1=((i+1)*seg-seg/2-90)*Math.PI/180;
    const p=(r,a)=>`${150+r*Math.cos(a)},${150+r*Math.sin(a)}`;
    s+=`<path d="M${p(ri,a0)} L${p(R0,a0)} A${R0} ${R0} 0 0 1 ${p(R0,a1)} L${p(ri,a1)} A${ri} ${ri} 0 0 0 ${p(ri,a0)}Z" fill="${{g:'#1f9d55',r:'#c8102e',b:'#141414'}[col(n)]}" stroke="#d4af37" stroke-width=".6"/>`;
    const am=(i*seg-90)*Math.PI/180;s+=`<text x="${150+128*Math.cos(am)}" y="${150+128*Math.sin(am)}" transform="rotate(${i*seg} ${150+128*Math.cos(am)} ${150+128*Math.sin(am)})" text-anchor="middle" dominant-baseline="middle" font-size="11" font-weight="800" fill="#fff" font-family="Archivo,sans-serif">${n}</text>`});
  return`<svg viewBox="0 0 300 300" class="rl-svg"><circle cx="150" cy="150" r="149" fill="#5a3a1c"/>${s}<circle cx="150" cy="150" r="104" fill="url(#rlg)" stroke="#d4af37" stroke-width="2"/>
  <defs><radialGradient id="rlg"><stop offset="0" stop-color="#7a5230"/><stop offset="1" stop-color="#3b2412"/></radialGradient></defs>
  ${Array.from({length:8},(_,i)=>`<line x1="150" y1="150" x2="${150+60*Math.cos(i*Math.PI/4)}" y2="${150+60*Math.sin(i*Math.PI/4)}" stroke="#d4af37" stroke-width="5" stroke-linecap="round"/>`).join('')}<circle cx="150" cy="150" r="16" fill="#d4af37"/></svg>`;
}
function rlBoard(){
  const cell=(k,label,cls='')=>{const a=RL.bets[k];return`<button class="rl-c ${cls}" data-bet="${k}">${label}${a?`<em>${a}</em>`:''}</button>`};
  let nums='';for(let r=0;r<3;r++)for(let c=0;c<12;c++){const n=c*3+(3-r);nums+=cell('n:'+n,n,col(n))}
  return`<div class="rl-board">${cell('n:0','0','g z')}<div class="rl-nums">${nums}</div><div class="rl-cols">${cell('col:3','2 a 1')}${cell('col:2','2 a 1')}${cell('col:1','2 a 1')}</div>
   <div class="rl-doz">${cell('dozen:1','1ª docena')}${cell('dozen:2','2ª docena')}${cell('dozen:3','3ª docena')}</div>
   <div class="rl-out">${cell('low:0','1-18')}${cell('even:0','Par')}${cell('red:0','<i class="dia r"></i>Rojo')}${cell('black:0','<i class="dia b"></i>Negro')}${cell('odd:0','Impar')}${cell('high:0','19-36')}</div></div>`;
}
async function rlHistory(){const r=await N.sb.from('roulette_log').select('number').order('id',{ascending:false}).limit(14);
  if(!r.error)$('rlHist').innerHTML=r.data.map(x=>`<span class="rl-h ${col(x.number)}">${x.number}</span>`).join('')}
function rlRender(){
  const total=Object.values(RL.bets).reduce((a,b)=>a+b,0);
  $('rlBoardW').innerHTML=rlBoard();
  $('rlTot').textContent=total?`Apostado: ${fmt(total)}`:'Tocá un casillero para apostar';
  $('rlSpin').disabled=!total||RL.spinning;
  document.querySelectorAll('[data-chip]').forEach(b=>b.classList.toggle('on',+b.dataset.chip===RL.chip));
}
function rlOpen(){$('rl').hidden=false;document.body.style.overflow='hidden';$('rlWheel').innerHTML=wheelSvg();rlRender();wallet();rlHistory();gameOpen('rl')}
function rlClose(){$('rl').hidden=true;document.body.style.overflow='';gameClose('rl')}
async function rlSpin(){
  const bets=Object.entries(RL.bets).map(([k,a])=>{const[type,v]=k.split(':');return{type,value:+v,amount:a}});
  if(!bets.length||RL.spinning)return;RL.spinning=true;rlRender();$('rlRes').textContent='¡No va más!';
  let r;try{r=await rpc('roulette_spin',{p_bets:bets})}catch(e){RL.spinning=false;$('rlRes').textContent=errTxt(e);rlRender();return}
  const i=WHEEL.indexOf(r.number),seg=360/37;RL.rot=RL.rot-(RL.rot%360)-360*6-i*seg;
  const w=$('rlWheel').firstElementChild;w.style.transition='transform 5s cubic-bezier(.12,.6,.1,1)';w.style.transform=`rotate(${RL.rot}deg)`;
  setTimeout(()=>{RL.spinning=false;chips=r.chips;walletUI();RL.last=r.number;
    $('rlRes').innerHTML=`<span class="rl-h big ${col(r.number)}">${r.number}</span> ${r.payout?`¡Ganaste <b>${fmt(r.payout)}</b>! 🎉`:'Esta vez no 😬'}`;
    rlRender();rlHistory()},5200);
}
document.addEventListener('click',e=>{
  const b=e.target.closest('[data-bet],[data-chip],#rlSpin,#rlClear,#rlClose,[data-open-rl]');if(!b)return;
  if(b.dataset.openRl!==undefined)return rlOpen();
  if(b.id==='rlClose')return rlClose();
  if(RL.spinning)return;
  if(b.dataset.bet){RL.bets[b.dataset.bet]=(RL.bets[b.dataset.bet]||0)+RL.chip;rlRender()}
  else if(b.dataset.chip){RL.chip=+b.dataset.chip;rlRender()}
  else if(b.id==='rlClear'){RL.bets={};rlRender()}
  else if(b.id==='rlSpin')rlSpin();
});

/* ================= BLACKJACK ================= */
const RK='23456789TJQKA',SU=['♣','♦','♥','♠'];
const card=(c,cls='')=>{if(c==null||c<0)return`<span class="pkc back ${cls}"></span>`;const r=RK[Math.floor(c/4)],s=c%4;
  return`<span class="pkc ${s===1||s===2?'red':''} ${cls}"><b>${r==='T'?'10':r}</b><i>${SU[s]}</i></span>`};
const bjVal=cs=>{let t=0,a=0;for(const c of cs||[]){const r=Math.floor(c/4);if(r===12){a++;t+=11}else t+=r>=8?10:r+2}while(t>21&&a){t-=10;a--}return t};
const BJ={cur:null,t:null,seats:[],tables:[],lseats:[],busy:false,betAmt:50,sig:''};
async function bjLobby(){
  if(!N.isMember())return;
  const [a,b]=await Promise.all([N.sb.from('bj_tables').select('id,name,phase,round_no,created_by').order('updated_at',{ascending:false}).limit(20),N.sb.from('bj_seats').select('table_id,user_id,bot_name')]);
  const L=$('bjList');if(!L)return;
  if(a.error){L.innerHTML=`<p class="err">${esc(a.error.message)}</p>`;return}
  BJ.tables=a.data;BJ.lseats=b.data||[];
  L.innerHTML=BJ.tables.length?BJ.tables.map(t=>{const ss=BJ.lseats.filter(s=>s.table_id===t.id),hs=ss.filter(s=>s.user_id);
    return`<article class="pkt"><div><b>${esc(t.name)}</b><small>${t.phase==='idle'?'⏸ Esperando apuestas':'🟢 En juego'} · ${ss.length}/5</small><div class="pkav">${hs.map(s=>N.avatar(s.user_id,'s')).join('')}${'<span class="av s bot">🤖</span>'.repeat(ss.length-hs.length)}</div></div>
    <div class="pkta"><button class="btn sm" data-bjopen="${esc(t.id)}">Entrar</button>${t.created_by===N.me||N.owner?`<button class="btn o sm" data-bjdel="${esc(t.id)}">Borrar</button>`:''}</div></article>`}).join('')
    :'<div class="empty"><b>No hay mesas</b>Creá una: el crupier siempre está.</div>';
}
async function bjLoad(){
  const id=BJ.cur;if(!id)return;
  const [a,b]=await Promise.all([N.sb.from('bj_tables').select('*').eq('id',id).maybeSingle(),N.sb.from('bj_seats').select('*').eq('table_id',id)]);
  if(BJ.cur!==id)return;
  if(a.error){$('bjFelt').innerHTML=`<p class="pk-wait">${esc(a.error.message)}</p>`;return}
  if(!a.data)return bjClose();
  const sg=JSON.stringify([a.data,b.data]);if(sg===BJ.sig)return;BJ.sig=sg;
  BJ.t=a.data;BJ.seats=b.data||[];bjRender();
}
function bjOpen(id){BJ.cur=id;BJ.sig='';$('bj').hidden=false;document.body.style.overflow='hidden';$('bjFelt').innerHTML='<p class="pk-wait">Cargando…</p>';bjLoad();wallet();gameOpen('bj');
  if(BJ.chatOff)BJ.chatOff();BJ.chatOff=N.chatBox($('bjChat'),'bj:'+id)}
function bjClose(){BJ.cur=null;$('bj').hidden=true;document.body.style.overflow='';gameClose('bj');if(BJ.chatOff){BJ.chatOff();BJ.chatOff=null}bjLobby()}
const BJPOS=[[12,62],[31,76],[50,82],[69,76],[88,62]];
function bjRender(){
  const t=BJ.t;if(!t)return;const by=Object.fromEntries(BJ.seats.map(s=>[s.seat,s])),mine=BJ.seats.find(s=>s.user_id===N.me);
  $('bjName').textContent=t.name;$('bjInfo').textContent=t.round_no?`Mano #${t.round_no} · apuesta de 10 a 1.000 · blackjack paga 3 a 2`:'Apuesta de 10 a 1.000 · blackjack paga 3 a 2';
  const dv=t.phase==='done'?bjVal(t.dealer):null;
  let h=`<div class="bj-dealer"><div class="bj-lbl">🎩 Crupier ${dv!=null?`· <b>${dv>21?'se pasó ('+dv+')':dv}</b>`:t.dealer.length?'· '+bjVal(t.dealer):''}</div><div class="pkcards">${t.dealer.map(c=>card(c)).join('')}${t.phase==='playing'?card(-1):''}</div></div>`;
  h+='<div class="bj-arc"></div>';
  for(let s=0;s<5;s++){const[x,y]=BJPOS[s],st=by[s];
    if(!st){h+=`<div class="pks free" style="left:${x}%;top:${y}%">${mine?'':`<button class="btn sm" data-bjsit="${s}">Sentarse</button>`}<button class="btn o sm" data-bjbot="${s}">+ Bot</button></div>`;continue}
    const v=st.cards.length?bjVal(st.cards):null,turn=t.phase==='playing'&&t.to_act===s;
    h+=`<div class="pks ${turn?'turn':''} ${st.user_id===N.me?'me':''} ${st.result==='Gana'||st.result==='Blackjack'?'win':''}" style="left:${x}%;top:${y}%">
      <div class="pkcards">${st.cards.map(c=>card(c)).join('')}</div>
      <div class="pkp">${st.bot_name?'<span class="av s bot">🤖</span>':N.avatar(st.user_id,'s')}<div><b>${esc(st.bot_name||N.nameOf(st.user_id).split(' ')[0])}</b><span>${st.bet?'Apuesta '+fmt(st.bet):'Sin apuesta'}</span></div></div>
      <div class="pkla">${st.result?esc(st.result)+(st.payout>st.bet?' +'+fmt(st.payout-st.bet):''):v!=null?(st.status==='bust'?'Se pasó ('+v+')':st.status==='bj'?'¡Blackjack!':v):''}</div>
      ${turn&&!st.bot_name?'<span class="pktime"><i style="animation-duration:30s"></i></span>':turn?'<span class="pkthink">pensando…</span>':''}
      ${st.bot_name&&t.phase!=='playing'?`<button class="pkx" data-bjrm="${s}" aria-label="Sacar bot">✕</button>`:''}</div>`}
  if(t.phase==='betting'){const left=Math.max(0,12-Math.floor((Date.now()-Date.parse(t.phase_at))/1000));h+=`<div class="pkmid" style="top:40%"><div class="pkpot">Apuestas abiertas · se reparte en ${left}s</div></div>`}
  $('bjFelt').innerHTML=h;
  let b='';
  if(!mine)b='<p class="pkhint">Elegí un lugar libre y tocá <b>Sentarse</b>.</p>';
  else if(t.phase==='playing'&&t.to_act===mine.seat){b=`<div class="pkacts"><button class="btn" data-bjact="hit">Pedir carta</button><button class="btn o" data-bjact="stand">Plantarse</button>${mine.cards.length===2?'<button class="btn o" data-bjact="double">Doblar</button>':''}</div>`}
  else if(['idle','betting','done'].includes(t.phase)&&(!mine.bet||t.phase==='done')){
    b=`<div class="pkacts"><div class="bj-chips">${[10,25,50,100,250,500].map(v=>`<button class="chip ${BJ.betAmt===v?'on':''}" data-bjamt="${v}">${v}</button>`).join('')}</div><button class="btn" data-bjact="bet">Apostar ${fmt(BJ.betAmt)}</button></div>`}
  else if(t.phase==='playing'){const w=BJ.seats.find(s=>s.seat===t.to_act);b=`<p class="pkhint">Turno de <b>${esc(w?(w.bot_name||N.nameOf(w.user_id).split(' ')[0]):'…')}</b></p>`}
  else b='<p class="pkhint">Esperando a los demás…</p>';
  $('bjBar').innerHTML=b+(BJ.msg?`<p class="err" style="margin:6px 0 0">${esc(BJ.msg)}</p>`:'');
  $('bjLog').innerHTML=(t.log||[]).slice(-10).reverse().map(l=>`<li>${esc(l)}</li>`).join('');
}
async function bjDo(fn,args){try{BJ.msg='';await rpc(fn,args)}catch(e){BJ.msg=errTxt(e)}BJ.sig='';await bjLoad();wallet()}
document.addEventListener('click',async e=>{
  const b=e.target.closest('[data-bjopen],[data-bjdel],[data-bjsit],[data-bjbot],[data-bjrm],[data-bjact],[data-bjamt],#bjClose,#bjLeave,#bjNew');if(!b||BJ.busy)return;
  const d=b.dataset,t=BJ.cur;BJ.busy=true;
  try{
    if(d.bjopen)bjOpen(d.bjopen);
    else if(b.id==='bjNew'){try{const id=await rpc('bj_create',{p_name:'Mesa de '+N.nameOf(N.me).split(' ')[0],p_bots:2});bjOpen(id)}catch(err){$('bjErr').textContent=errTxt(err)}}
    else if(d.bjdel){if(!b.dataset.sure){b.dataset.sure=1;b.textContent='¿Seguro?'}else{await rpc('bj_delete',{t:d.bjdel}).catch(()=>{});bjLobby()}}
    else if(b.id==='bjClose')bjClose();
    else if(b.id==='bjLeave')await bjDo('bj_leave',{t});
    else if(d.bjsit)await bjDo('bj_sit',{t,s:+d.bjsit});
    else if(d.bjbot)await bjDo('bj_add_bot',{t,s:+d.bjbot});
    else if(d.bjrm)await bjDo('bj_remove_bot',{t,s:+d.bjrm});
    else if(d.bjamt){BJ.betAmt=+d.bjamt;bjRender()}
    else if(d.bjact==='bet')await bjDo('bj_bet',{t,p_amount:BJ.betAmt});
    else if(d.bjact)await bjDo('bj_act',{t,p_action:d.bjact});
  }finally{BJ.busy=false}
});

/* ================= TRUCO ================= */
const TNUM=[1,2,3,4,5,6,7,10,11,12],TSUIT=[['espada','🗡️'],['basto','🪵'],['oro','🪙'],['copa','🍷']];
const tcard=(c,cls='',attr='')=>{if(c==null||c<0)return`<span class="tcard back ${cls}"></span>`;const n=TNUM[c%10],s=Math.floor(c/10);
  return`<span class="tcard s${s} ${cls}" ${attr}><b>${n}</b><i>${TSUIT[s][1]}</i><small>${TSUIT[s][0]}</small></span>`};
const TR={cur:null,t:null,seats:[],hand:[],tables:[],lseats:[],busy:false,sig:'',msg:''};
async function trLobby(){
  if(!N.isMember())return;
  const [a,b]=await Promise.all([N.sb.from('truco_tables').select('id,name,size,target,status,score,created_by').order('updated_at',{ascending:false}).limit(20),N.sb.from('truco_seats').select('table_id,user_id,bot_name')]);
  const L=$('trList');if(!L)return;
  if(a.error){L.innerHTML=`<p class="err">${esc(a.error.message)}</p>`;return}
  TR.tables=a.data;TR.lseats=b.data||[];
  const md=n=>({2:'1 vs 1',4:'2 vs 2',6:'3 vs 3'})[n];
  L.innerHTML=TR.tables.length?TR.tables.map(t=>{const ss=TR.lseats.filter(s=>s.table_id===t.id),hs=ss.filter(s=>s.user_id);
    return`<article class="pkt"><div><b>${esc(t.name)}</b><small>${md(t.size)} · a ${t.target} · ${t.status==='waiting'?'⏸ Esperando':t.status==='finished'?'🏁 Terminado':'🟢 '+t.score[0]+' a '+t.score[1]} · ${ss.length}/${t.size}</small>
      <div class="pkav">${hs.map(s=>N.avatar(s.user_id,'s')).join('')}${'<span class="av s bot">🤖</span>'.repeat(ss.length-hs.length)}</div></div>
      <div class="pkta"><button class="btn sm" data-tropen="${esc(t.id)}">Entrar</button>${t.created_by===N.me||N.owner?`<button class="btn o sm" data-trdel="${esc(t.id)}">Borrar</button>`:''}</div></article>`}).join('')
    :'<div class="empty"><b>No hay mesas de truco</b>Armá una y avisá al grupo.</div>';
}
async function trLoad(){
  const id=TR.cur;if(!id)return;
  const [a,b,c]=await Promise.all([N.sb.from('truco_tables').select('*').eq('id',id).maybeSingle(),N.sb.from('truco_seats').select('*').eq('table_id',id),
    N.sb.from('truco_cards').select('cards').eq('table_id',id).eq('user_id',N.me).maybeSingle()]);
  if(TR.cur!==id)return;
  if(a.error){$('trFelt').innerHTML=`<p class="pk-wait">${esc(a.error.message)}</p>`;return}
  if(!a.data)return trClose();
  const sg=JSON.stringify([a.data,b.data,c.data,TR.msg]);if(sg===TR.sig)return;TR.sig=sg;
  TR.t=a.data;TR.seats=b.data||[];TR.hand=c.data?.cards||[];trRender();
}
function trOpen(id){TR.cur=id;TR.sig='';TR.msg='';$('tr').hidden=false;document.body.style.overflow='hidden';$('trFelt').innerHTML='<p class="pk-wait">Cargando…</p>';trLoad();gameOpen('tr');
  if(TR.chatOff)TR.chatOff();TR.chatOff=N.chatBox($('trChat'),'truco:'+id)}
function trClose(){TR.cur=null;$('tr').hidden=true;document.body.style.overflow='';gameClose('tr');if(TR.chatOff){TR.chatOff();TR.chatOff=null}trLobby()}
const TPOS={2:[[50,86],[50,12]],4:[[50,86],[10,48],[50,12],[90,48]],6:[[50,88],[12,70],[12,26],[50,10],[88,26],[88,70]]};
const fosforos=n=>{let s='';for(let i=0;i<n;i+=5){const k=Math.min(5,n-i);s+=`<span class="fos f${k}">${'<i></i>'.repeat(k)}</span>`}return s};
function trRender(){
  const t=TR.t;if(!t)return;const by=Object.fromEntries(TR.seats.map(s=>[s.seat,s])),mine=TR.seats.find(s=>s.user_id===N.me);
  const rot=mine?mine.seat:0,myTeam=mine?mine.seat%2:-1,p=t.pending,played=t.played||[];
  const nm=s=>{const x=by[s];return x?(x.bot_name||N.nameOf(x.user_id).split(' ')[0]):'Libre'};
  $('trName').textContent=t.name;$('trInfo').textContent=`${({2:'1 vs 1',4:'2 vs 2',6:'3 vs 3'})[t.size]} · a ${t.target} puntos${t.hand_no?' · mano #'+t.hand_no:''}`;
  const half=t.target/2,tn=k=>k===myTeam?'Nosotros':mine?'Ellos':'Equipo '+(k+1);
  $('trScore').innerHTML=[0,1].map(k=>`<div class="trs t${k} ${k===myTeam?'mine':''}"><b>${tn(k)}</b><span class="trp">${t.score[k]}</span><div class="fosw">${fosforos(Math.min(t.score[k],half))}${t.score[k]>half?'<em>buenas</em>'+fosforos(t.score[k]-half):''}</div></div>`).join('');
  let h='';const pos=TPOS[t.size];
  for(let s=0;s<t.size;s++){const[x,y]=pos[(s-rot+t.size)%t.size],st=by[s],team=s%2;
    if(!st){h+=`<div class="pks free trseat" style="left:${x}%;top:${y}%">${mine?'':`<button class="btn sm" data-trsit="${s}">Sentarse</button>`}<button class="btn o sm" data-trbot="${s}">+ Bot</button><small class="tmtag t${team}">Equipo ${team+1}</small></div>`;continue}
    const turn=t.status==='playing'&&!p&&t.to_act===s,cnt=Math.max(0,3-played.filter(e=>e.s===s).length),calling=p&&p.seat===s;
    const mycards=played.filter(e=>e.s===s).map(e=>tcard(e.c,'sm r'+e.r)).join('');
    h+=`<div class="pks trseat ${turn?'turn':''} ${st.user_id===N.me?'me':''}" style="left:${x}%;top:${y}%">
      ${calling?`<div class="trbub">¡${esc(p.type==='truco'?['','','Truco','Retruco','Vale cuatro'][p.level]:({E:'Envido',R:'Real envido',F:'Falta envido'})[p.calls.at(-1)])}!</div>`:''}
      ${st.user_id!==N.me&&t.status!=='waiting'?`<div class="trback">${'<span class="tcard back xs"></span>'.repeat(cnt)}</div>`:''}
      <div class="pkp tm${team}">${st.bot_name?'<span class="av s bot">🤖</span>':N.avatar(st.user_id,'s')}<div><b>${esc(nm(s))}</b><span>Equipo ${team+1}${t.mano===s&&t.status==='playing'?' · mano':''}</span></div></div>
      <div class="trplayed">${mycards}</div>
      ${turn&&!st.bot_name?'<span class="pktime"><i style="animation-duration:40s"></i></span>':turn?'<span class="pkthink">pensando…</span>':''}
      ${st.bot_name&&t.status==='waiting'?`<button class="pkx" data-trrm="${s}" aria-label="Sacar bot">✕</button>`:''}
      ${st.bot_name&&!mine?`<button class="btn sm" data-trsit="${s}" style="min-height:30px;font-size:12px">Sentarme acá</button>`:''}</div>`}
  let ban='';
  if(t.status==='handover'&&t.last_hand)ban=`🏁 ${esc(tn(t.last_hand.team))} +${t.last_hand.points} · ${esc(t.last_hand.why)}`;
  if(t.status==='finished')ban=`🏆 ¡Ganó ${esc(tn(t.winner))}! ${t.score[0]} a ${t.score[1]}`;
  if(t.envido_info&&t.status==='playing'&&!t.envido_info.declined)ban=`Envido: ${esc(tn(0))} ${t.envido_info.best[0]} · ${esc(tn(1))} ${t.envido_info.best[1]} → +${t.envido_info.points} para ${esc(tn(t.envido_info.team))}`;
  h+=`<div class="pkmid"><div class="trinplay">${t.truco>1?`En juego: <b>${['','','truco','retruco','vale cuatro'][t.truco]}</b> (${t.truco} pts)`:''}</div>${ban?`<div class="pkban">${ban}</div>`:''}</div>`;
  $('trFelt').innerHTML=h;
  // mi mano y botones
  const myTurn=mine&&t.status==='playing'&&t.to_act===mine.seat&&!p;
  $('trHand').innerHTML=mine&&t.status!=='waiting'?TR.hand.map(c=>tcard(c,myTurn?'play':'', `data-trplay="${c}"`)).join('')||'<span class="muted">Sin cartas</span>':'';
  let b='',acts=[];
  const iPlayedR1=mine&&played.some(e=>e.s===mine.seat&&e.r===1);
  if(!mine)b='<p class="pkhint">Elegí un lugar libre (o reemplazá a un bot) y tocá <b>Sentarse</b>.</p>';
  else if(t.status==='waiting'||t.status==='finished'){const full=TR.seats.length>=t.size;
    b=full?`<button class="btn" data-tract="start">${t.status==='finished'?'🔁 Jugar otro partido':'🃏 Empezar partido'}</button>`:'<p class="pkhint">Completá los lugares vacíos con amigos o bots para empezar.</p>'}
  else if(t.status==='handover')b='<p class="pkhint">Se reparte la próxima mano…</p>';
  else if(p&&p.by!==myTeam){
    acts.push(['quiero','¡Quiero!',''],['noquiero','No quiero','o']);
    if(p.type==='truco'){if(p.level<4)acts.push(['truco',p.level===2?'Quiero retruco':'Quiero vale cuatro','o']);
      if(p.level===2&&t.truco===1&&!t.envido_done&&t.round===1)acts.push(['envido:E','El envido está primero','o'],['envido:R','Real envido','o'],['envido:F','Falta envido','o'])}
    else{const c=p.calls,last=c.at(-1),ne=c.filter(x=>x==='E').length;
      if(last==='E'&&ne<2)acts.push(['envido:E','Envido','o']);if(last==='E')acts.push(['envido:R','Real envido','o']);if(last!=='F')acts.push(['envido:F','Falta envido','o'])}
    b=`<p class="pkhint">Te cantaron <b>${esc(p.type==='truco'?['','','truco','retruco','vale cuatro'][p.level]:p.calls.map(x=>({E:'envido',R:'real envido',F:'falta envido'})[x]).join(' + '))}</b>. ¿Qué hacés?</p>`;
  }else if(p)b=`<p class="pkhint">Esperando que el otro equipo responda…</p>`;
  else if(myTurn){
    if(t.truco<4&&(t.truco_owner==null||t.truco_owner===myTeam))acts.push(['truco',['','','Truco','Retruco','Vale cuatro'][t.truco+1],'']);
    if(t.round===1&&!t.envido_done&&t.truco===1&&!iPlayedR1)acts.push(['envido:E','Envido','o'],['envido:R','Real envido','o'],['envido:F','Falta envido','o']);
    b='<p class="pkhint">Tu turno: tocá una carta para tirarla, o cantá.</p>';
  }else b=`<p class="pkhint">Turno de <b>${esc(nm(t.to_act))}</b></p>`;
  if(mine&&t.status==='playing'&&!(p&&p.type==='envido'))acts.push(['mazo','Irse al mazo','o mz']);
  $('trBar').innerHTML=b+(acts.length?`<div class="pkacts">${acts.map(([a,l,c])=>`<button class="btn ${c}" data-tract="${a}">${esc(l)}</button>`).join('')}</div>`:'')+(TR.msg?`<p class="err" style="margin:6px 0 0">${esc(TR.msg)}</p>`:'');
  $('trLeave').hidden=!mine;
  $('trLog').innerHTML=(t.log||[]).slice(-12).reverse().map(l=>`<li>${esc(l)}</li>`).join('');
}
async function trDo(fn,args){try{TR.msg='';await rpc(fn,args)}catch(e){TR.msg=errTxt(e)}TR.sig='';await trLoad()}
document.addEventListener('click',async e=>{
  const b=e.target.closest('[data-tropen],[data-trdel],[data-trsit],[data-trbot],[data-trrm],[data-tract],[data-trplay],#trClose,#trLeave');if(!b||TR.busy)return;
  const d=b.dataset,t=TR.cur;TR.busy=true;
  try{
    if(d.tropen)trOpen(d.tropen);
    else if(d.trdel){if(!b.dataset.sure){b.dataset.sure=1;b.textContent='¿Seguro?'}else{await rpc('truco_delete',{t:d.trdel}).catch(()=>{});trLobby()}}
    else if(b.id==='trClose')trClose();
    else if(b.id==='trLeave')await trDo('truco_leave',{t});
    else if(d.trsit)await trDo('truco_sit',{t,s:+d.trsit});
    else if(d.trbot)await trDo('truco_add_bot',{t,s:+d.trbot});
    else if(d.trrm)await trDo('truco_remove_bot',{t,s:+d.trrm});
    else if(d.trplay!==undefined){if(b.classList.contains('play'))await trDo('truco_act',{t,p_action:'play',p_arg:d.trplay})}
    else if(d.tract==='start')await trDo('truco_start',{t});
    else if(d.tract==='mazo'){if(!b.dataset.sure){b.dataset.sure=1;b.textContent='¿Seguro? Tocá de nuevo'}else await trDo('truco_act',{t,p_action:'mazo',p_arg:null})}
    else if(d.tract){const[a,arg]=d.tract.split(':');await trDo('truco_act',{t,p_action:a,p_arg:arg||null})}
  }finally{TR.busy=false}
});
$('trNew')&&($('trNew').onsubmit=async e=>{e.preventDefault();
  try{const id=await rpc('truco_create',{p_name:$('trNm').value.trim()||'Truco de '+N.nameOf(N.me).split(' ')[0],p_size:+$('trSize').value,p_target:+$('trTarget').value,p_bots:$('trBots').checked});
    $('trNm').value='';trOpen(id)}catch(err){$('trErr').textContent=errTxt(err)}});

/* ================= tiempo real, ticks y arranque ================= */
let soonT={};const soon=(k,f)=>{clearTimeout(soonT[k]);soonT[k]=setTimeout(f,150)};
N.on('ready',()=>{
  const ch=N.sb.channel('juegos');
  for(const tb of ['bj_tables','bj_seats'])ch.on('postgres_changes',{event:'*',schema:'public',table:tb},()=>soon('bj',()=>BJ.cur?bjLoad():bjLobby()));
  for(const tb of ['truco_tables','truco_seats','truco_cards'])ch.on('postgres_changes',{event:'*',schema:'public',table:tb},()=>soon('tr',()=>TR.cur?trLoad():trLobby()));
  ch.on('postgres_changes',{event:'INSERT',schema:'public',table:'roulette_log'},()=>{if(!$('rl').hidden&&!RL.spinning)rlHistory()});
  ch.subscribe();
  bjLobby();trLobby();wallet();
});
N.on('render',()=>{if(!BJ.tables.length)bjLobby();if(!TR.tables.length)trLobby()});
let tk=false;
setInterval(async()=>{
  if(tk||document.visibilityState!=='visible')return;tk=true;
  try{
    if(BJ.cur&&BJ.t&&BJ.t.phase!=='idle')await N.sb.rpc('bj_tick',{t:BJ.cur});
    if(TR.cur&&TR.t&&['playing','handover'].includes(TR.t.status))await N.sb.rpc('truco_tick',{t:TR.cur});
  }catch(_){}tk=false;
},1200);
setInterval(()=>{if(BJ.cur)bjLoad();if(TR.cur)trLoad();if(BJ.cur&&BJ.t?.phase==='betting')bjRender()},3000);
document.addEventListener('keydown',e=>{if(e.key!=='Escape')return;if(!$('rl').hidden)rlClose();else if(!$('bj').hidden)bjClose();else if(!$('tr').hidden)trClose()});
})();
