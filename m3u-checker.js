(() => {
'use strict';
const $=id=>document.getElementById(id), A=window.OrbitAccount;
let ctx=null,selected=null,report=null,busy=false,poll=null,requestId=null,hls=null,playerSource=null;
const status=(id,msg,error=false)=>{$(id).textContent=msg;$(id).classList.toggle('error',error)};
const el=(tag,txt,cls)=>{const n=document.createElement(tag);if(txt!==undefined)n.textContent=txt;if(cls)n.className=cls;return n};
async function token(){if(!A?.client)return '';const {data,error}=await A.client.auth.getSession();if(error)throw Error('Account session unavailable.');return data.session?.access_token||''}
async function api(action,{method='GET',body,id}={}){
 const t=await token(),headers={};if(t)headers.Authorization='Bearer '+t;if(body)headers['Content-Type']='application/json';
 const r=await fetch('/api/checker?action='+encodeURIComponent(action)+(id?'&id='+encodeURIComponent(id):''),{method,headers,body:body?JSON.stringify(body):undefined,credentials:'same-origin',cache:'no-store'});
 let d;try{d=await r.json()}catch{throw Error('Checker service unavailable.')}
 if(!r.ok||d?.error){const e=Error(d?.error||'Checker service unavailable.');e.code=d?.code;throw e}return d;
}
function canStart(){return !!ctx&&ctx.remaining>0&&!busy&&!(ctx.jobs||[]).some(j=>['queued','running'].includes(j.status))}
function balance(){
 $('remaining').textContent=ctx?String(ctx.remaining):'—';
 $('tier').textContent=ctx?.paid_access?'Paid tier':ctx?.signed_in?'Free account':'Free guest';
 $('startBtn').disabled=!canStart();
 $('accountLink').href=ctx?.signed_in?'/dashboard.html':'/dashboard.html?auth=signin';
 $('accountLink').textContent=ctx?.signed_in?'My Orbit':'Sign in';
 $('saveSignIn').hidden=!!ctx?.signed_in;
 $('download').disabled=!ctx?.paid_access||report?.status!=='completed';
 $('upgradeState').textContent=ctx?.paid_access?'Paid access active':'Checkout coming soon';
}
function paintHistory(){
 const wrap=$('history');wrap.replaceChildren();const jobs=ctx?.jobs||[];
 if(!jobs.length){wrap.append(el('p','No checks yet.'));return}
 for(const j of jobs){
  const b=el('button',new Date(j.created_at).toLocaleString()+' · '+j.status.replaceAll('_',' '));b.type='button';
  b.onclick=()=>open(j.id);if(j.id===selected)b.setAttribute('aria-pressed','true');wrap.append(b);
 }
}
function planPoll(){
 clearTimeout(poll);
 if((ctx?.jobs||[]).some(j=>['queued','running'].includes(j.status)))poll=setTimeout(refresh,20000);
}
async function refresh(){
 try{
  const fresh=await api('context');ctx=fresh;balance();paintHistory();
  if(!selected&&fresh.jobs?.length)selected=fresh.jobs[0].id;
  if(selected){const j=fresh.jobs.find(x=>x.id===selected);if(j)await open(selected,false);else{selected=null;report=null;$('resultsPanel').hidden=true}}
  if(!busy){const pending=fresh.jobs?.some(j=>['queued','running'].includes(j.status));status('status',pending?'Your check is queued or running. Results appear here after validation.':fresh.remaining>0?'Ready to check a playlist.':'No checks remaining on this tier.')}
  planPoll();
 }catch(e){ctx=null;balance();clearTimeout(poll);status('status',e.message,true)}
}
async function open(id,show=true){
 try{selected=id;const d=await api('read',{id});if(selected!==id)return;report=d;$('resultsPanel').hidden=false;
 $('resultTitle').textContent=d.status==='completed'?'Playlist results':d.status==='failed'?'Check could not complete':'Validation in progress';
 status('resultMessage',d.report?.message||(d.status==='completed'?'Only sources with confirmed playback can be saved.':d.status==='queued'?'Your playlist is in the validation queue.':'Testing and retesting playback in a cloud browser.'),d.status==='failed');
 const stats=$('resultStats');stats.replaceChildren();
 for(const [k,name] of [['discovered','Discovered'],['duplicates','Duplicates'],['skipped','Skipped'],['tested','Tested'],['played','Playable'],['failed','Broken'],['inconclusive','Inconclusive']]){
  if(!Number.isFinite(d.report?.[k]))continue;const a=el('div',undefined,'stat');a.append(el('small',name),el('b',String(d.report[k])));stats.append(a);
 }
 paintRows();balance();paintHistory();if(show)$('resultsPanel').scrollIntoView({behavior:'smooth',block:'start'});
 }catch(e){status('status',e.message,true)}
}
function paintRows(){
 const list=$('resultRows');list.replaceChildren();const filter=$('resultFilter').value;
 const rows=(report?.results||[]).filter(r=>filter==='all'||r.status===filter);
 if(!rows.length){if(report?.status==='completed')list.append(el('p','No matching stream results.'));return}
 for(const r of rows){
  const row=el('div',undefined,'result'),left=el('div'),actions=el('div',undefined,'actions');
  left.append(el('strong',r.name||'Channel'),el('small',[r.group,r.country].filter(Boolean).join(' · ')));
  actions.append(el('span',r.status==='played'?'Playable':r.status==='failed'?'Broken':'Inconclusive','pill '+r.status));
  if(r.status==='played'){
   const b=el('button',ctx?.signed_in?'☆ Add to my guide':'Sign in to save');b.type='button';
   b.onclick=async()=>{if(!ctx?.signed_in){location.href='/dashboard.html?auth=signin';return}b.disabled=true;try{const result=await api('save',{method:'POST',body:{id:report.id,key:r.key}});if(!result.saved)throw Error('Save not accepted.');b.textContent='★ Saved';await A?.refresh()}catch(e){status('resultMessage',e.message,true);b.disabled=false}};
   actions.append(b);
  }
  row.append(left,actions);list.append(row);
 }
}
$('sourceKind').onchange=()=>{const pasted=$('sourceKind').value==='playlist_text';$('urlBox').hidden=pasted;$('textBox').hidden=!pasted;requestId=null};
$('playlistUrl').oninput=$('playlistText').oninput=()=>{requestId=null};
$('playlistFile').onchange=async()=>{const f=$('playlistFile').files[0];if(!f)return;if(f.size>1048576){status('status','File exceeds the 1 MiB limit.',true);$('playlistFile').value='';return}try{$('playlistText').value=await f.text();requestId=null}catch{status('status','Could not read the playlist.',true)}};
$('checkForm').onsubmit=async e=>{
 e.preventDefault();if(!canStart())return;
 const kind=$('sourceKind').value,input=$(kind==='url'?'playlistUrl':'playlistText').value.trim();
 if(!input||!$('rights').checked){status('status','Enter the playlist and confirm authorization.',true);return}
 if(new TextEncoder().encode(input).length>1048576){status('status','Playlist exceeds 1 MiB.',true);return}
 busy=true;balance();requestId=requestId||crypto.randomUUID();status('status','Submitting your playlist…');
 try{
  const d=await api('start',{method:'POST',body:{request_id:requestId,source_kind:kind,source_input:input,rights_attested:true}});
  selected=d.id;requestId=null;$('checkForm').reset();$('urlBox').hidden=false;$('textBox').hidden=true;
  status('status','Check submitted. One credit reserved.');await refresh();
 }catch(e){status('status',e.message,true);if(e.code==='credits'||e.code==='network_limit')await refresh()}
 finally{busy=false;balance()}
};
$('refreshBtn').onclick=refresh;$('resultFilter').onchange=paintRows;
$('download').onclick=async()=>{
 if(!ctx?.paid_access||report?.status!=='completed')return;$('download').disabled=true;
 try{const d=await api('export',{id:report.id});const url=URL.createObjectURL(new Blob([JSON.stringify(d,null,2)],{type:'application/json'}));const a=el('a');a.href=url;a.download='orbitview-playlist-results.json';document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),1000)}
 catch(e){status('resultMessage',e.message,true)}finally{balance()}
};
function playableURL(raw){try{const u=new URL(raw);return u.protocol==='https:'&&!u.username&&!u.password&&!u.search&&!u.hash&&(!u.port||u.port==='443')&&u.hostname.includes('.')&&!/^(?:\d+\.){3}\d+$/.test(u.hostname)&&!/(^|\.)(localhost|local|internal|test|invalid|example|onion|home|lan)$/i.test(u.hostname)&&/\.(m3u8|mp4|webm)$/i.test(u.pathname)}catch{return false}}
function stopPlayer(){if(hls){hls.destroy();hls=null}const v=$('personalVideo');v.pause();v.removeAttribute('src');v.load();playerSource=null}
function setupPlayer(){
 const channel=new URLSearchParams(location.search).get('channel');if(!channel||!/^personal:[a-f0-9]{64}$/.test(channel))return;
 $('personalPlayer').hidden=false;
 if(!A?.user){if(playerSource)stopPlayer();$('personalPlay').disabled=true;status('playerStatus','Sign in to open a saved personal channel.');return}
 if(!A.loaded){$('personalPlay').disabled=true;status('playerStatus','Loading your private guide…');return}
 const item=A.getItems('channel').find(p=>p.id===channel&&p.personal===true&&playableURL(p.personalSource));
 if(!item){if(playerSource)stopPlayer();$('personalPlay').disabled=true;status('playerStatus','This channel is not available in your account.');return}
 if(playerSource&&playerSource!==item.personalSource)stopPlayer();
 $('playerTitle').textContent=item.name||'Personal channel';$('personalPlay').disabled=false;
 $('personalPlay').onclick=()=>{stopPlayer();playerSource=item.personalSource;const v=$('personalVideo');
  const play=()=>v.play().catch(()=>status('playerStatus','Tap play on the video to start.'));
  status('playerStatus','Connecting to your saved stream…');
  if(/\.m3u8$/i.test(new URL(playerSource).pathname)&&!v.canPlayType('application/vnd.apple.mpegurl')&&window.Hls?.isSupported()){
   hls=new Hls({manifestLoadingTimeOut:10000,levelLoadingTimeOut:10000,fragLoadingTimeOut:12000});hls.on(Hls.Events.MANIFEST_PARSED,play);hls.on(Hls.Events.ERROR,(_,d)=>{if(d.fatal)status('playerStatus','Stream is unavailable on this device.',true)});hls.loadSource(playerSource);hls.attachMedia(v)
  }else{v.src=playerSource;play()}
 };
 $('personalVideo').onplaying=()=>status('playerStatus','Playing your personal channel.');$('personalVideo').onerror=()=>status('playerStatus','Playback failed on this device.',true);
}
let lastUser;
if(A){A.subscribe(()=>{setupPlayer();const u=A.user?.id||'';if(u!==lastUser){lastUser=u;selected=null;report=null;$('resultsPanel').hidden=true;refresh()}})}else refresh();
window.addEventListener('pagehide',()=>{clearTimeout(poll);stopPlayer()});
})();