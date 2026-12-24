(() => {
'use strict';
const root=document.documentElement, choices=['auto','mobile','desktop','tv'], storageKey='orbitview-layout';
const ua=navigator.userAgent||'';
const tv=/smart[- ]?tv|google ?tv|android tv|hbbtv|netcast|webos.tv|web0s|tizen|apple ?tv|roku|aft[a-z0-9]+|viera|bravia|vizio|hisense|vidaa|tv safari|fire tv|shield android tv|crkey|xbox|playstation/i.test(ua);
const phone=/iPhone|iPod|Windows Phone|Android.*Mobile/i.test(ua);
const mq=window.matchMedia('(min-width: 1024px)'), landscape=window.matchMedia('(min-width: 850px) and (orientation: landscape)');
let preference='auto', mode='', accountAnchor=null;
try{const saved=localStorage.getItem(storageKey);if(choices.includes(saved))preference=saved}catch{}
try{const q=new URLSearchParams(location.search).get('layout');if(choices.includes(q)){preference=q;localStorage.setItem(storageKey,q)}}catch{}
function apply(){mode=preference!=='auto'?preference:tv?'tv':landscape.matches||(!phone&&mq.matches)?'desktop':'mobile';root.dataset.orbitLayout=mode;const account=document.querySelector('.orbit-account-entry'), target=document.getElementById('orbitWideAccount');if(account&&target){if(!accountAnchor){accountAnchor=document.createComment('Orbit account position');account.before(accountAnchor)}if(mode!=='mobile'&&landscape.matches){if(account.parentNode!==target)target.append(account)}else if(accountAnchor.parentNode&&account.parentNode!==accountAnchor.parentNode){accountAnchor.after(account)}}const picker=document.getElementById('orbitLayoutPicker');if(picker)picker.value=preference;const note=document.getElementById('orbitLayoutNote');if(note)note.textContent='Current: '+({mobile:'Mobile',desktop:'Desktop',tv:'TV'}[mode]);}
apply();if(mq.addEventListener)mq.addEventListener('change',apply);else if(mq.addListener)mq.addListener(apply);if(landscape.addEventListener)landscape.addEventListener('change',apply);else if(landscape.addListener)landscape.addListener(apply);
const artwork={'Home':'menu_home.jpg','Live TV':'menu_live_tv.jpg','Movies':'menu_movies.jpg','TV Shows':'menu_tv_shows.jpg','TV Guide':'menu_tv_guide.jpg','Favorites':'menu_favorites.jpg','Watchlist':'menu_watchlist.jpg','Settings':'menu_settings.jpg'};
function initialize(){
 const source=document.getElementById('orbitFloatingNav'),main=document.querySelector('main');if(!source||!main)return;
 let rail=document.getElementById('reservedNavSpace');if(!rail){rail=document.createElement('aside');rail.id='orbitLayoutRail';document.body.insertBefore(rail,main)}
 rail.removeAttribute('aria-hidden');rail.classList.add('orbit-layout-rail');rail.setAttribute('aria-label','OrbitView navigation');
 const nav=document.createElement('nav');nav.className='orbit-wide-nav';nav.setAttribute('aria-label','Main navigation');
 const pairs=[];
 for(const control of source.querySelectorAll('button,a')){
  const label=control.querySelector('span')?.textContent.trim()||control.getAttribute('aria-label')||control.textContent.trim();
  const item=control.cloneNode(true);item.removeAttribute('id');item.removeAttribute('aria-current');item.className='orbit-wide-link';item.setAttribute('aria-label',label);
  if(artwork[label]){const img=document.createElement('img');img.src='/buttons/'+artwork[label];img.alt='';img.className='orbit-desktop-art';img.setAttribute('aria-hidden','true');img.addEventListener('error',()=>item.classList.remove('has-art'));item.prepend(img);item.classList.add('has-art')}
  if(control.tagName==='BUTTON'){item.type='button';item.addEventListener('click',()=>{control.click();if(mode!=='mobile'&&document.contains(item))item.focus({preventScroll:true})})}
  pairs.push([control,item]);nav.append(item);
 }
 const sync=()=>{for(const [control,item] of pairs){const v=control.getAttribute('aria-current');if(v)item.setAttribute('aria-current',v);else item.removeAttribute('aria-current')}};
 rail.replaceChildren(nav);sync();if(typeof MutationObserver==='function')new MutationObserver(sync).observe(source,{subtree:true,attributes:true,attributeFilter:['aria-current']});
 const footer=document.querySelector('footer')||main;const row=document.createElement('div');row.className='orbit-layout-choice';const label=document.createElement('label');label.htmlFor='orbitLayoutPicker';label.textContent='Display layout';const select=document.createElement('select');select.id='orbitLayoutPicker';for(const [value,name] of [['auto','Auto detect'],['mobile','Mobile'],['desktop','Desktop'],['tv','TV / Living room']]){const option=document.createElement('option');option.value=value;option.textContent=name;select.append(option)}const note=document.createElement('span');note.id='orbitLayoutNote';note.setAttribute('aria-live','polite');row.append(label,select,note);footer.append(row);select.addEventListener('change',()=>{preference=choices.includes(select.value)?select.value:'auto';try{localStorage.setItem(storageKey,preference);const url=new URL(location.href);url.searchParams.delete('layout');history.replaceState(null,'',url)}catch{}apply()});
 apply();root.classList.add('orbit-layout-ready');
 const focusable='a[href],button,input,select,textarea,video[controls],[tabindex]:not([tabindex="-1"])';
 const visible=e=>!e.disabled&&e.tabIndex>=0&&!e.closest('[hidden],[inert]')&&e.getClientRects().length>0&&getComputedStyle(e).visibility!=='hidden';
 const directions={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]};
 document.addEventListener('keydown',e=>{
  if(mode!=='tv'||e.defaultPrevented||e.altKey||e.ctrlKey||e.metaKey||e.shiftKey||!directions[e.key])return;
  const active=document.activeElement;if(active?.matches('input,textarea,select,video,audio,iframe,[contenteditable="true"]'))return;
  const dialog=document.querySelector('dialog[open]'),scope=dialog||document;
  const all=Array.from(scope.querySelectorAll(focusable)).filter(visible);
  if(!all.length)return;
  if(!all.includes(active)){e.preventDefault();(all.find(x=>x.closest('.orbit-wide-nav'))||all[0]).focus();return}
  const r=active.getBoundingClientRect(),cx=r.left+r.width/2,cy=r.top+r.height/2,[dx,dy]=directions[e.key];let winner=null,best=Infinity;
  for(const candidate of all){if(candidate===active||candidate.contains(active)||active.contains(candidate))continue;const b=candidate.getBoundingClientRect(),x=b.left+b.width/2-cx,y=b.top+b.height/2-cy,forward=x*dx+y*dy,side=Math.abs(x*dy-y*dx);if(forward<=3)continue;const score=forward+side*3+Math.max(0,side-forward)*4;if(score<best){best=score;winner=candidate}}
  if(winner){e.preventDefault();winner.focus({preventScroll:true});winner.scrollIntoView({block:'nearest',inline:'nearest'})}
 });
}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',initialize,{once:true});else initialize();
})();