(() => {
'use strict';
const $=id=>document.getElementById(id), A=window.OrbitAccount;
const status=(msg,bad=false)=>{$('connection-status').textContent=msg;$('connection-status').classList.toggle('error',bad)};
const node=(tag,text,cls)=>{const e=document.createElement(tag);if(text!==undefined)e.textContent=text;if(cls)e.className=cls;return e};
const link=(url,label,external=false)=>{const a=node('a',label,'action');a.href=url;if(external){a.target='_blank';a.rel='noopener noreferrer'}return a};
const button=(label,fn)=>{const b=node('button',label);b.type='button';b.addEventListener('click',()=>run(fn,b));return b};
const redirect=location.origin+'/dashboard.html';
let guideOffset=0, guidePrograms={}, guideToken=0, guideSignature='', previousUser='', profileUser='', profileSequence=0, lastRows='';
const formIds=['auth-form','reset-form','profile-form','link-form'];
for(const id of formIds)$(id).addEventListener('submit',e=>e.preventDefault());
if(!A){status('Account service could not load. Reload the page to try again.',true);return}
async function run(fn,b){if(b?.disabled)return;if(b)b.disabled=true;try{await fn()}catch(e){status(e.message||'Unable to complete this action.',true)}finally{if(b)b.disabled=false}}
function fail(r){if(r.error)throw Error(r.error.message);return r.data}
function validEmail(){if(!$('email').reportValidity())throw Error('Enter a valid email address.');return $('email').value.trim()}
function credentials(){const email=validEmail();if(!$('password').reportValidity())throw Error('Password must have at least eight characters.');return {email,password:$('password').value}}
$('auth-form').addEventListener('submit',()=>run(async()=>{fail(await A.client.auth.signInWithPassword(credentials()));$('password').value='';status('Signed in.')},$('signin')));
$('signup').onclick=()=>run(async()=>{const c=credentials();const name=$('signup-name').value.trim();const d=fail(await A.client.auth.signUp({...c,options:{emailRedirectTo:redirect,data:{display_name:name}}}));$('password').value='';status(d.session?'Account created.':'Check your email to confirm your account, then sign in.');},$('signup'));
$('forgot').onclick=()=>run(async()=>{fail(await A.client.auth.resetPasswordForEmail(validEmail(),{redirectTo:redirect}));status('If the account exists, a password reset email will arrive shortly.')},$('forgot'));
$('reset-form').addEventListener('submit',()=>run(async()=>{fail(await A.client.auth.updateUser({password:$('new-password').value}));$('new-password').value='';A.finishRecovery();status('Password updated.')},$('reset-form').querySelector('button')));
$('signout').onclick=()=>run(async()=>{fail(await A.client.auth.signOut());status('Signed out.')},$('signout'));
$('refresh-library').onclick=()=>run(async()=>{guideSignature='';await A.refresh();if(A.error)throw Error(A.error);status('Library refreshed.')},$('refresh-library'));
function https(s){try{const u=new URL(s);return u.protocol==='https:'&&!u.username&&!u.password?u.href:null}catch{return null}}
function creatorURL(s){try{
 const u=new URL(s);if(u.protocol!=='https:'||u.username||u.password||u.port||u.href.length>400)throw Error();
 const h=u.hostname.toLowerCase(),p=u.pathname;let platform='',type='channel',canonical;
 if(['youtube.com','www.youtube.com','m.youtube.com','youtu.be'].includes(h)){
 platform='YouTube';const id=h==='youtu.be'?p.slice(1):p==='/watch'?u.searchParams.get('v'):p.match(/^\/(?:shorts|live)\/([\w-]{11})\/?$/)?.[1];
 if(id&&/^[\w-]{11}$/.test(id)){type='video';canonical='https://www.youtube.com/watch?v='+id}
 else if(h!=='youtu.be'&&/^\/(?:@[\w.-]+|(?:channel|c|user)\/[\w.-]+)\/?$/.test(p))canonical='https://www.youtube.com'+p.replace(/\/$/,'');
 else if(h!=='youtu.be'&&p==='/playlist'&&/^[\w-]{1,100}$/.test(u.searchParams.get('list')||'')){type='playlist';canonical='https://www.youtube.com/playlist?list='+u.searchParams.get('list')}
 }else if(['twitch.tv','www.twitch.tv','m.twitch.tv','clips.twitch.tv'].includes(h)){
 platform='Twitch';if(h==='clips.twitch.tv'&&/^\/[\w-]+\/?$/.test(p)){type='clip';canonical='https://clips.twitch.tv'+p.replace(/\/$/,'')}
 else if(h!=='clips.twitch.tv'&&/^\/videos\/\d+\/?$/.test(p)){type='video';canonical='https://www.twitch.tv'+p.replace(/\/$/,'')}
 else if(h!=='clips.twitch.tv'&&/^\/[\w]{2,64}\/?$/.test(p)&&!/^\/(?:directory|downloads|settings|search|login|signup|videos|wallet|subscriptions|inventory|turbo|jobs)\/?$/i.test(p)){canonical='https://www.twitch.tv'+p.toLowerCase().replace(/\/$/,'')}
 else if(h!=='clips.twitch.tv'&&/^\/[\w]+\/clip\/[\w-]+\/?$/.test(p)){type='clip';canonical='https://www.twitch.tv'+p.replace(/\/$/,'')}
 }else if(['kick.com','www.kick.com'].includes(h)){
 platform='Kick';if(/^\/[\w-]{2,64}\/?$/.test(p)&&!/^\/(?:browse|categories|search|settings|login|signup|terms|privacy|about|videos|clips)\/?$/i.test(p))canonical='https://kick.com'+p.toLowerCase().replace(/\/$/,'');
 else if(/^\/(?:[\w-]+\/)?(?:videos|clips)\/[\w-]+\/?$/.test(p)){type=p.includes('/clips/')?'clip':'video';canonical='https://kick.com'+p.replace(/\/$/,'')}
 }else if(['tiktok.com','www.tiktok.com','m.tiktok.com','vm.tiktok.com','vt.tiktok.com'].includes(h)){
 platform='TikTok';if(['vm.tiktok.com','vt.tiktok.com'].includes(h)&&/^\/[\w-]+\/?$/.test(p)){type='link';canonical='https://'+h+p.replace(/\/$/,'')+'/'}
 else if(/^\/@[\w.-]+(?:\/(?:video\/\d+|live))?\/?$/.test(p)){type=p.includes('/video/')?'video':p.includes('/live')?'live':'profile';canonical='https://www.tiktok.com'+p.replace(/\/$/,'')}
 }
 if(!canonical)throw Error();return {platform,type,url:canonical,officialUrl:canonical,id:canonical};
 }catch{throw Error('Paste a supported HTTPS channel, profile, video, clip, playlist or live-stream link from YouTube, Twitch, Kick or TikTok.')}}
function openCreator(p){if(p.platform==='Orbit Originals'&&p.published===true)return https(p.officialUrl||p.url);try{return creatorURL(p.officialUrl||p.url).url}catch{return null}}
$('link-form').addEventListener('submit',()=>run(async()=>{if(!A.user)throw Error('Sign in first.');const p=creatorURL($('link-url').value.trim());p.name=$('link-title').value.trim()||p.platform+' · '+p.type;await A.set('creator',p,true);$('link-form').reset();status('Creator link saved to your account.')},$('link-form').querySelector('button')));
async function loadProfile(){const u=A.user;if(!u||profileUser===u.id)return;const seq=++profileSequence;profileUser=u.id;const r=await A.client.from('profiles').select('display_name').eq('user_id',u.id).maybeSingle();if(seq!==profileSequence||A.user?.id!==u.id)return;const name=r.data?.display_name||u.user_metadata?.display_name||'';$('profile-name').value=name;$('welcome').textContent=name?'Welcome, '+name:'Welcome to your orbit';if(r.error)status(r.error.message,true)}
$('profile-form').addEventListener('submit',()=>run(async()=>{const u=A.user;if(!u)throw Error('Sign in first.');const name=$('profile-name').value.trim();if(!name)throw Error('Enter a display name.');fail(await A.client.from('profiles').upsert({user_id:u.id,display_name:name}));if(A.user?.id===u.id){$('welcome').textContent='Welcome, '+name;status('Profile saved.')}},$('profile-form').querySelector('button')));
function local(key){try{const a=JSON.parse(localStorage.getItem(key)||'[]');return Array.isArray(a)?a:[]}catch{return []}}
$('import-favorites').onclick=()=>run(async()=>{const u=A.user;if(!u||!A.loaded)throw Error('Sign in and wait for your library to load.');const ids=local('orbitview-favs').filter(x=>typeof x==='string');let catalog=[];try{const cache=JSON.parse(localStorage.getItem('orbit-catalog')||'{}');catalog=cache.channels||[]}catch{}if(ids.length&&!catalog.length){try{const r=await fetch('/api/catalog');if(r.ok)catalog=(await r.json()).channels||[]}catch{}}
 const pairs=[...ids.map(id=>['channel',catalog.find(c=>c.id===id)||{id,name:id}]),...local('orbitview-vod-favs').filter(p=>p&&p.id&&['movie','series'].includes(p.kind)).map(p=>[p.kind,p]),...local('orbitview-creator-favs').filter(p=>p&&p.id&&openCreator(p)).map(p=>['creator',p])];
 if(!pairs.length){status('No favorites saved on this device.');return}if(!confirm('Copy '+pairs.length+' device favorites into this account? Only import items that belong to you.'))return;
 let count=0;for(const [k,p] of pairs){if(A.user?.id!==u.id)throw Error('Account changed. Import stopped.');if(A.rows.some(r=>r.kind===k&&r.item_key===A.key(k,p)))continue;await A.set(k,p,true);count++}status('Imported '+count+' new favorites. Existing account items were kept.')},$('import-favorites'));
function remove(k,p){return button('Remove',async()=>{await A.set(k,p,false);status('Removed from your library.')})}
function card(p,k){const c=node('article',undefined,'card'),imgurl=https(p.poster||p.thumbnail);if(imgurl){const img=node('img',undefined,'poster');img.src=imgurl;img.alt='';img.loading='lazy';img.referrerPolicy='no-referrer';img.onerror=()=>img.remove();c.append(img)}const body=node('div',undefined,'card-body'),actions=node('div',undefined,'actions');body.append(node('p',k==='creator'?p.platform||'Creator':k==='movie'?'MOVIE':'TV SHOW','platform'),node('h3',p.name||p.id||'Saved item'));if(k==='creator'){const u=openCreator(p);if(u)actions.append(link(u,'Open ↗',true));if(p.type)body.append(node('small',p.type));}else{actions.append(link('/?savedKind='+encodeURIComponent(k)+'&savedId='+encodeURIComponent(p.id),'View title'));if(p.year)body.append(node('small',String(p.year)))}actions.append(remove(k,p));body.append(actions);c.append(body);return c}
function drawCards(){const titles=A.rows.filter(r=>r.kind==='movie'||r.kind==='series'),creators=A.getItems('creator');$('titles').replaceChildren(...titles.map(r=>card(r.payload,r.kind)));$('creators').replaceChildren(...creators.map(p=>card(p,'creator')));if(!titles.length)$('titles').append(node('p','Star movies or TV shows while browsing to save them here.','muted'));if(!creators.length)$('creators').append(node('p','Add a link above or star creators in Creator Hub.','muted'));$('channel-count').textContent=A.getItems('channel').length;$('title-count').textContent=titles.length;$('creator-count').textContent=creators.length}
const time=t=>new Date(t).toLocaleTimeString([],{hour:'numeric',minute:'2-digit'});
function drawGuide(){const items=A.getItems('channel');$('guide-wrap').hidden=!items.length;if(!items.length){$('guide-status').textContent='Star live TV channels to build your personal guide.';return}
 const start=Math.floor(Date.now()/1800000)*1800000+guideOffset*1800000,t=node('tbody'),header=node('tr');header.append(node('th','Channel'));for(let i=0;i<4;i++)header.append(node('th',time(start+i*1800000)));t.append(header);
 for(const p of items){const row=node('tr'),head=node('td');head.append(node('div',(p.number?p.number+' · ':'')+(p.name||p.id),'guide-title'));const a=node('div',undefined,'channel-actions');a.append(link('/?channel='+encodeURIComponent(p.id),'▶ Watch'),remove('channel',p));head.append(a);row.append(head);const list=Array.isArray(guidePrograms[p.id])?guidePrograms[p.id]:[];for(let i=0;i<4;i++){const t=start+i*1800000,slot=node('td'),pg=list.find(x=>x.start<=t&&x.stop>t)||list.find(x=>x.start>t&&x.start<t+1800000);if(pg){slot.append(node('div',pg.title,'guide-title'),node('small',time(pg.start)+' – '+time(pg.stop),'guide-time'));if(pg.start<=Date.now()&&pg.stop>Date.now())slot.append(node('small','● On now','now'))}else slot.append(node('small','No listing'));row.append(slot)}t.append(row)}$('personal-guide').replaceChildren(t)}
async function loadGuide(){const ids=A.getItems('channel').map(p=>String(p.id||'')).filter(x=>/^[\w.@-]{1,120}$/.test(x));const sig=A.user?.id+':'+ids.join(',');if(sig===guideSignature){drawGuide();return}guideSignature=sig;const token=++guideToken;guidePrograms={};drawGuide();if(!ids.length)return;$('guide-status').textContent='Loading available program listings…';let errors=0;for(let i=0;i<ids.length;i+=48){try{const r=await fetch('/api/guide?ids='+encodeURIComponent(ids.slice(i,i+48).join(',')));if(!r.ok)throw Error();const d=await r.json();if(token!==guideToken)return;Object.assign(guidePrograms,d.programs||{})}catch{errors++}}
 if(token!==guideToken)return;drawGuide();$('guide-status').textContent=(errors?'Some program sources are unavailable. ':'')+'Listings available for '+Object.keys(guidePrograms).length+' of '+ids.length+' saved channels. Missing listings are not estimated.';}
$('guide-prev').onclick=()=>{guideOffset=Math.max(-2,guideOffset-4);drawGuide()};$('guide-now').onclick=()=>{guideOffset=0;drawGuide()};$('guide-next').onclick=()=>{guideOffset=Math.min(44,guideOffset+4);drawGuide()};
function paint(){const u=A.user,uid=u?.id||'',changed=uid!==previousUser;if(changed){previousUser=uid;profileUser='';profileSequence++;guideSignature='';guidePrograms={};guideToken++;guideOffset=0;lastRows='';$('profile-name').value='';$('welcome').textContent='Welcome';$('titles').replaceChildren();$('creators').replaceChildren();$('personal-guide').replaceChildren()}
 $('auth-panel').hidden=!!u||!A.loaded;$('reset-panel').hidden=!A.recovery||!u;$('library').hidden=!u||A.recovery||!A.loaded||!!A.error;
 if(A.error){status(A.error,true);return}if(!A.loaded){status('Connecting to your account…');return}if(!u){if(changed||$('connection-status').textContent==='Connecting to your account…')status('Sign in to access your personal entertainment library.');return}
 if(A.recovery){status('Set a new password for your account.');return}
 if(changed||$('connection-status').textContent==='Connecting to your account…')status('Your private library is synced to this account.');$('account-email').textContent=u.email||'';loadProfile();const sig=JSON.stringify(A.rows);if(sig!==lastRows){lastRows=sig;drawCards();loadGuide()}}
 A.subscribe(paint);setInterval(()=>{if(A.user&&A.loaded&&!document.hidden){guideSignature='';loadGuide()}},300000);
})();