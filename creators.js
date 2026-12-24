(() => {
  'use strict';
  const $=id=>document.getElementById(id);
  const label={gaming:'Gaming & Esports',podcast:'Podcasts & Talk Shows',lifestyle:'Lifestyle & Entertainment',music:'Music & Culture'};
  const colors={YouTube:'yt',Twitch:'twitch',Kick:'kick','Orbit Originals':'orbit'};
  let catalog={creators:[],originals:[]},platform='all',category='',serial=0,aborter;
  function node(tag,txt,cls){const e=document.createElement(tag);if(txt!==undefined)e.textContent=txt;if(cls)e.className=cls;return e}
  function https(value){try{const u=new URL(value,location.origin);return u.protocol==='https:'?u.href:null;}catch{return null;}}
  function official(item){
    const p=item.platform,id=String(item.id||'');
    if(id===item.officialUrl){try{const u=new URL(id),hosts={YouTube:['www.youtube.com','youtube.com','youtu.be'],Twitch:['www.twitch.tv','twitch.tv','clips.twitch.tv'],Kick:['kick.com','www.kick.com'],TikTok:['www.tiktok.com','tiktok.com','vm.tiktok.com','vt.tiktok.com']};if(u.protocol==='https:'&&!u.username&&!u.password&&!u.port&&hosts[p]?.includes(u.hostname))return u.href}catch{}}
    if(p==='YouTube'&&item.type==='video'&&/^[\w-]{11}$/.test(id))return 'https://www.youtube.com/watch?v='+id;
    if(p==='YouTube'&&/^UC[\w-]{22}$/.test(id))return 'https://www.youtube.com/channel/'+id;
    if(p==='Twitch'&&/^[\w-]{2,64}$/.test(id))return 'https://www.twitch.tv/'+id;
    if(p==='Kick'&&/^[\w-]{2,64}$/.test(id))return 'https://kick.com/'+id;
    if(p==='Orbit Originals'&&item.published===true)return https(item.url);
    return null;
  }
  function link(url,text){const a=node('a',text);a.href=url;a.target='_blank';a.rel='noopener noreferrer';return a;}
  function embed(item){
    const id=String(item.id||'');
    if(item.platform==='YouTube'&&item.type==='video'&&/^[\w-]{11}$/.test(id))return 'https://www.youtube-nocookie.com/embed/'+id;
    if(item.platform==='Twitch'&&/^[\w-]{2,64}$/.test(id))return 'https://player.twitch.tv/?channel='+encodeURIComponent(id)+'&parent='+encodeURIComponent(location.hostname)+'&autoplay=false';
    if(item.platform==='Kick'&&/^[\w-]{2,64}$/.test(id))return 'https://player.kick.com/'+id+'?autoplay=false';
    return '';
  }
  function openPlayer(item){
    const src=embed(item),url=official(item);if(!src||!url)return;
    $('player-title').textContent=item.name+' · '+item.platform;
    $('player-source').href=url;$('player-source').textContent='Watch on '+item.platform+' ↗';
    const iframe=node('iframe');iframe.src=src;iframe.title=item.name+' on '+item.platform;iframe.allow='autoplay; fullscreen; picture-in-picture; encrypted-media';iframe.allowFullscreen=true;iframe.referrerPolicy='strict-origin-when-cross-origin';
    $('player-frame').replaceChildren(iframe);$('player-dialog').showModal();$('close-player').focus();
  }
  function clearPlayer(){$('player-frame').replaceChildren();}
  $('close-player').addEventListener('click',()=>$('player-dialog').close());
  $('player-dialog').addEventListener('close',clearPlayer);
  $('player-dialog').addEventListener('click',e=>{if(e.target===$('player-dialog'))$('player-dialog').close()});
  const favKey='orbitview-creator-favs';
  const creatorKey=item=>JSON.stringify([item.platform,String(item.id)]);
  function savedCreators(){const cloud=window.OrbitAccount;if(cloud?.user)return cloud.getItems('creator').filter(x=>x&&x.id&&official(x));try{const a=JSON.parse(localStorage.getItem(favKey)||'[]');return Array.isArray(a)?a.filter(x=>x&&x.id&&official(x)):[];}catch{return [];}}
  const savedSection=node('section',undefined,'content');savedSection.id='saved-creators';
  const savedHead=node('div',undefined,'section-head'),savedGrid=node('div',undefined,'cards'),savedStatus=node('p','Star any creator to save it here.','status');
  savedHead.append(node('h2','★ Favorite Creators'));
  savedSection.append(savedHead,savedStatus,savedGrid);$('discovery').before(savedSection);
  const navLink=node('a','★ Favorites');navLink.href='/#favorites';document.querySelector('header nav').append(navLink);
  const starStyle=node('style');starStyle.textContent='.creator-star{min-height:44px;padding:8px 12px;color:#efff38!important;border:1px solid #efff3866!important;cursor:pointer}.creator-star[aria-pressed=true]{background:#d4ef0022!important;border-color:#efff38!important}.card-actions{flex-wrap:wrap}.card-actions .creator-star{flex:1 1 auto}';document.head.append(starStyle);
  function syncStars(){const keys=new Set(savedCreators().map(creatorKey));document.querySelectorAll('button[data-creator-favorite]').forEach(b=>{const on=keys.has(b.dataset.creatorFavorite);b.setAttribute('aria-pressed',String(on));b.textContent=on?'★ Saved':'☆ Save';b.title=on?'Remove from favorites':'Add to favorites';});}
  function drawSaved(){const list=savedCreators();draw(savedGrid,list);savedStatus.textContent=list.length?list.length+' saved creator'+(list.length===1?'':'s'):'Star any creator to save it here.';syncStars();}
  async function toggleCreator(item){const key=creatorKey(item),list=savedCreators(),on=list.some(x=>creatorKey(x)===key);const cloud=window.OrbitAccount;if(cloud?.user){try{await cloud.set('creator',{...item,officialUrl:official(item)},!on)}catch(e){$('status').textContent=e.message}return;}const next=on?list.filter(x=>creatorKey(x)!==key):[...list,{id:item.id,platform:item.platform,type:item.type,name:item.name,creator:item.creator,description:item.description,category:item.category,thumbnail:item.thumbnail,published:item.published,url:item.url,officialUrl:official(item)}];try{localStorage.setItem(favKey,JSON.stringify(next));}catch{ $('status').textContent='Unable to save favorites on this device.';return;}drawSaved();}
  window.addEventListener('storage',e=>{if(e.key===favKey||e.key===null)drawSaved();});window.OrbitAccount?.subscribe(drawSaved);
  function card(item){
    const url=official(item);if(!url)return null;
    const c=node('article',undefined,'card'),thumb=node('div',undefined,'thumb');
    const initials=String(item.name||'Creator').split(/\s+/).slice(0,2).map(s=>s[0]||'').join('').toUpperCase();
    thumb.append(node('span',initials,'initials'));
    const pic=https(item.thumbnail);
    if(pic){const img=node('img');img.src=pic;img.alt='';img.loading='lazy';img.onerror=()=>img.remove();thumb.append(img);}
    const body=node('div',undefined,'card-body'),source=node('div',undefined,'platform-label');
    source.append(node('span',undefined,'dot '+(colors[item.platform]||'orbit')),document.createTextNode(item.platform));
    if(item.live===true)source.append(node('span','LIVE','live'));
    body.append(source,node('h3',item.name||'Creator'));
    const caption=[item.creator,item.description||(!item.creator?label[item.category]:'')].filter(Boolean).join(' · ');
    if(caption)body.append(node('p',caption));
    const actions=node('div',undefined,'card-actions');
    if(embed(item)){const b=node('button','▶ Watch');b.type='button';b.addEventListener('click',()=>openPlayer(item));actions.append(b);}
    actions.append(link(url,item.platform==='Orbit Originals'?'View channel ↗':'Open '+item.platform+' ↗'));
    const star=node('button','☆ Save','creator-star');star.type='button';star.dataset.creatorFavorite=creatorKey(item);star.setAttribute('aria-label','Favorite '+item.name);const on=savedCreators().some(x=>creatorKey(x)===creatorKey(item));star.setAttribute('aria-pressed',String(on));star.textContent=on?'★ Saved':'☆ Save';star.addEventListener('click',()=>toggleCreator(item));actions.append(star);
    body.append(actions);c.append(thumb,body);return c;
  }
  function draw(target,items){target.replaceChildren();for(const item of items){const c=card(item);if(c)target.append(c);}}
  function originals(){return (catalog.originals||[]).filter(x=>x.published===true).map(x=>({...x,platform:'Orbit Originals'}));}
  function matches(item,q){return (!category||item.category===category)&&(!q||[item.name,item.creator,item.description,label[item.category]].filter(Boolean).join(' ').toLowerCase().includes(q.toLowerCase()));}
  function localItems(q){return (platform==='originals'?originals():catalog.creators).filter(x=>(platform==='all'||platform==='originals'||x.platform===platform)&&matches(x,q));}
  function reflect(){document.querySelectorAll('[data-platform]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.platform===platform)));document.querySelectorAll('[data-category]').forEach(b=>b.setAttribute('aria-pressed',String(b.dataset.category===category)));$('reset').hidden=platform==='all'&&!category&&!$('query').value.trim();$('discovery-title').textContent=platform==='originals'?'Orbit Originals':$('query').value.trim()?'Search results':category?label[category]:platform==='all'?'Creator spotlight':platform+' creators';}
  function externalSearch(q){
    const bar=$('source-search');bar.replaceChildren();if(platform==='originals'){bar.hidden=true;return;}
    const term=encodeURIComponent(q||label[category]||'creators');
    const options={YouTube:'https://www.youtube.com/results?search_query='+term,Twitch:'https://www.twitch.tv/search?term='+term,Kick:'https://kick.com/categories'};
    bar.append(node('span',q||category?'Explore more on:':'Browse platforms:'));
    for(const p of ['YouTube','Twitch','Kick'])if(platform==='all'||p===platform)bar.append(link(options[p],p+' ↗'));
    bar.hidden=false;
  }
  async function load(){
    const q=$('query').value.trim().slice(0,80),seq=++serial;
    if(aborter)aborter.abort();aborter=new AbortController();reflect();
    const selected=localItems(q);draw($('creator-results'),selected);
    if(platform==='originals'){$('status').textContent=selected.length?selected.length+' original channels':'No published Orbit Originals match this selection.';externalSearch(q);return;}
    $('status').textContent=selected.length?'Featured directory · checking for recent content…':'Searching creators and videos…';
    externalSearch(q);
    try{
      const params=new URLSearchParams({platform,category,q});
      const response=await fetch('/api/creators?'+params,{signal:aborter.signal});
      if(!response.ok)throw Error('Unavailable');
      const result=await response.json();if(seq!==serial)return;
      const api=(result.items||[]).filter(x=>official(x)),seen=new Set();
      const combined=[...api,...selected].filter(x=>{const k=x.platform+':'+x.id;if(seen.has(k))return false;seen.add(k);return true;});
      draw($('creator-results'),combined);
      const statuses=Object.entries(result.sources||{}),connected=statuses.filter(([,s])=>s==='connected'||s==='public-feeds').map(([p,s])=>p+(s==='public-feeds'?' public feeds':''));
      const unavailable=statuses.some(([,s])=>s==='unavailable'||s==='not-configured');
      $('status').textContent=(combined.length?combined.length+' results':'No matches')+(connected.length?' · '+connected.join(', '):' · Featured directory')+(unavailable?' · Some live discovery sources are not enabled or temporarily unavailable.':'')+'.';
    }catch(err){if(seq!==serial||err.name==='AbortError')return;$('status').textContent=(selected.length?selected.length+' featured creators':'No matching featured creators')+' · Live discovery unavailable. Use the platform links below.';}
  }
  document.querySelectorAll('[data-platform]').forEach(b=>b.addEventListener('click',()=>{platform=b.dataset.platform;load();$('discovery').scrollIntoView({behavior:'smooth',block:'start'});}));
  document.querySelectorAll('[data-category]').forEach(b=>b.addEventListener('click',()=>{category=category===b.dataset.category?'':b.dataset.category;load();$('discovery').scrollIntoView({behavior:'smooth',block:'start'});}));
  $('all-categories').addEventListener('click',()=>{category='';load()});
  $('reset').addEventListener('click',()=>{platform='all';category='';$('query').value='';load()});
  $('search-form').addEventListener('submit',e=>{e.preventDefault();load();$('discovery').scrollIntoView({behavior:'smooth',block:'start'});});
  async function start(){
    try{const r=await fetch('/creator-catalog.json');if(!r.ok)throw Error('Directory unavailable');catalog=await r.json();}catch{}
    drawSaved();if(location.hash==='#saved-creators')savedSection.scrollIntoView();
    const saved=originals();draw($('originals-results'),saved);$('originals-empty').hidden=!!saved.length;load();
  }
  start();
})();
