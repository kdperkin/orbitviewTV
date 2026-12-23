const catalog = require('../creator-catalog.json');
const LABELS = {gaming:'gaming esports',podcast:'podcast interviews',lifestyle:'lifestyle entertainment',music:'music performances'};
const YT_CATEGORIES = {gaming:'20',podcast:'22',lifestyle:'26',music:'10'};
const platforms = ['YouTube','Twitch','Kick'];
const tokenCache = new Map();
const requestCache = new Map();
const safeQuery = x => String(x || '').trim().slice(0,80);
const tidy = x => String(x || '').slice(0,250);
const clean = x => tidy(x).replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#39;|&apos;/g,"'");
const encode = encodeURIComponent;
const handle = x => /^[a-zA-Z0-9_\-]{2,64}$/.test(String(x||'')) ? String(x) : '';
async function json(url, opts = {}) {
  const r = await fetch(url, {...opts, signal:AbortSignal.timeout(8000)});
  if (!r.ok) throw new Error('Provider unavailable');
  return r.json();
}
async function accessToken(provider, id, secret) {
  const cached = tokenCache.get(provider);
  if (cached && cached.until > Date.now()) return cached.value;
  const url = provider === 'Twitch' ? 'https://id.twitch.tv/oauth2/token' : 'https://id.kick.com/oauth/token';
  const body = new URLSearchParams({client_id:id,client_secret:secret,grant_type:'client_credentials'});
  const d = await json(url,{method:'POST',body,headers:{'Content-Type':'application/x-www-form-urlencoded'}});
  if (!d.access_token) throw Error('Provider token unavailable');
  tokenCache.set(provider,{value:d.access_token,until:Date.now()+Math.max(0,(Number(d.expires_in||120)-60)*1000)});
  return d.access_token;
}
function ytItem(item, category) {
  const s = item.snippet || {};
  const id = typeof item.id === 'string' ? item.id : item.id?.videoId;
  const chan = item.id?.channelId || s.channelId;
  if (id && /^[A-Za-z0-9_-]{11}$/.test(id)) return {
    platform:'YouTube',id,name:clean(s.title),creator:clean(s.channelTitle),category,
    type:'video',url:'https://www.youtube.com/watch?v='+id,thumbnail:s.thumbnails?.medium?.url || s.thumbnails?.default?.url,
    published:s.publishedAt,live:s.liveBroadcastContent==='live'
  };
  if (chan && /^UC[A-Za-z0-9_-]{22}$/.test(chan)) return {
    platform:'YouTube',id:chan,name:clean(s.title),category,type:'channel',url:'https://www.youtube.com/channel/'+chan,
    thumbnail:s.thumbnails?.medium?.url||s.thumbnails?.default?.url,creator:clean(s.channelTitle)
  };
}
async function youtube(q, cat) {
  const key = process.env.YOUTUBE_API_KEY;
  if (!key) return youtubeFeeds(q,cat);
  const p = new URLSearchParams({part:'snippet',maxResults:'18',key,regionCode:'US'});
  let endpoint = 'videos';
  if (q || cat==='podcast' || cat==='lifestyle') {
    endpoint='search';p.set('q',[q,LABELS[cat]].filter(Boolean).join(' '));p.set('type','video');p.set('videoEmbeddable','true');p.set('safeSearch','strict');
  } else {p.set('chart','mostPopular');if (YT_CATEGORIES[cat])p.set('videoCategoryId',YT_CATEGORIES[cat]);}
  const d = await json('https://www.googleapis.com/youtube/v3/'+endpoint+'?'+p);
  return {items:(d.items||[]).map(x=>ytItem(x,cat)).filter(Boolean),status:'connected'};
}
async function youtubeFeeds(q,cat) {
  const chosen=catalog.creators.filter(x=>x.platform==='YouTube'&&(!cat||x.category===cat)&&(!q||[x.name,x.description].join(' ').toLowerCase().includes(q.toLowerCase()))).slice(0,5);
  if (!chosen.length) return {items:[],status:'public-feeds'};
  const out=await Promise.allSettled(chosen.map(async c=>{
    const r=await fetch('https://www.youtube.com/feeds/videos.xml?channel_id='+encode(c.id),{signal:AbortSignal.timeout(5500)});
    if (!r.ok) throw Error('Feed unavailable');
    const xml=await r.text();
    return [...xml.matchAll(/<entry>([\s\S]*?)<\/entry>/g)].slice(0,3).flatMap(m=>{
      const x=m[1],id=x.match(/<yt:videoId>([\w-]{11})<\/yt:videoId>/)?.[1],title=x.match(/<title>([\s\S]*?)<\/title>/)?.[1],published=x.match(/<published>([^<]+)<\/published>/)?.[1];
      return id&&title?[{platform:'YouTube',id,name:clean(title),creator:c.name,category:c.category,type:'video',url:'https://www.youtube.com/watch?v='+id,thumbnail:'https://i.ytimg.com/vi/'+id+'/mqdefault.jpg',published}]:[];
    });
  }));
  return {items:out.flatMap(x=>x.status==='fulfilled'?x.value:[]).sort((a,b)=>String(b.published).localeCompare(String(a.published))),status:out.some(x=>x.status==='fulfilled')?'public-feeds':'unavailable'};
}
async function twitch(q,cat) {
  const id=process.env.TWITCH_CLIENT_ID,secret=process.env.TWITCH_CLIENT_SECRET;
  if (!id||!secret) return {items:[],status:'not-configured'};
  const token=await accessToken('Twitch',id,secret),opts={headers:{'Client-ID':id,Authorization:'Bearer '+token}};
  let endpoint='streams',p=new URLSearchParams({first:'24'});
  if(q || cat) {endpoint='search/channels';p=new URLSearchParams({first:'24',query:q||({gaming:'gaming',podcast:'podcast',lifestyle:'just chatting',music:'music'}[cat]),live_only:q?'false':'true'});}
  const d=await json('https://api.twitch.tv/helix/'+endpoint+'?'+p,opts);
  return {status:'connected',items:(d.data||[]).flatMap(s=>{
    const slug=handle(s.broadcaster_login||s.user_login);
    if (!slug) return [];
    return [{platform:'Twitch',id:slug,name:s.display_name||s.user_name,description:tidy(s.title||s.game_name),category:cat,type:'stream',url:'https://www.twitch.tv/'+slug,thumbnail:(s.thumbnail_url||'').replace('{width}','640').replace('{height}','360'),live:endpoint==='streams'||s.is_live===true}];
  })};
}
async function kick(q,cat) {
  const id=process.env.KICK_CLIENT_ID,secret=process.env.KICK_CLIENT_SECRET;
  if (!id||!secret) return {items:[],status:'not-configured'};
  const token=await accessToken('Kick',id,secret),opts={headers:{Authorization:'Bearer '+token}};
  const p=new URLSearchParams({limit:'50',sort:'viewer_count'});
  const d=await json('https://api.kick.com/public/v1/livestreams?'+p,opts);
  let items=(d.data||[]).flatMap(s=>{
    const slug=handle(s.slug||s.channel_slug||s.channel?.slug);
    if (!slug) return [];
    const desc=tidy(s.stream_title||s.title),game=tidy(s.category?.name),name=s.broadcaster?.username||s.channel?.slug||slug;
    const words=[name,desc,game].join(' ').toLowerCase();
    if (q&&!words.includes(q.toLowerCase()))return [];
    if (cat&&!({gaming:/gaming|game|chess|fortnite|minecraft|valorant|gta|league|counter-strike|call of duty/i,podcast:/podcast|talk|interview/i,lifestyle:/chatting|irl|lifestyle|travel/i,music:/music|dj|concert/i}[cat].test(words)))return [];
    return [{platform:'Kick',id:slug,name,description:desc,category:cat,type:'stream',url:'https://kick.com/'+slug,thumbnail:s.thumbnail?.url||s.thumbnail,live:true}];
  });
  if(q&&!items.length&&handle(q)){
    const channel=await json('https://api.kick.com/public/v1/channels?slug='+encode(q),opts).catch(()=>({data:[]}));
    items=(channel.data||[]).flatMap(s=>{const slug=handle(s.slug);return slug?[{platform:'Kick',id:slug,name:slug,description:tidy(s.stream_title||s.channel_description),type:'stream',category:cat,url:'https://kick.com/'+slug,thumbnail:s.banner_picture,live:s.stream?.is_live===true}]:[];});
  }
  return {status:'connected',items:items.slice(0,24)};
}
module.exports=async function handler(req,res) {
  if(req.method!=='GET'){res.setHeader('Allow','GET');return res.status(405).json({error:'Method not allowed'});}
  const q=safeQuery(req.query.q),cat=Object.hasOwn(LABELS,req.query.category)?req.query.category:'';
  const platform=platforms.includes(req.query.platform)?req.query.platform:'all';
  const key=JSON.stringify([platform,cat,q.toLowerCase()]);
  const old=requestCache.get(key);
  if(old&&old.until>Date.now()){res.setHeader('Cache-Control','public, s-maxage=300');return res.status(200).json(old.data);}
  const tasks={YouTube:youtube,Twitch:twitch,Kick:kick};
  const selected=platform==='all'?platforms:[platform];
  const sources={};
  const results=await Promise.all(selected.map(async p=>{try{const d=await tasks[p](q,cat);sources[p]=d.status;return d.items;}catch{sources[p]='unavailable';return [];}}));
  const data={items:results.flat().slice(0,72),sources};
  if(requestCache.size>=100)requestCache.delete(requestCache.keys().next().value);
  requestCache.set(key,{data,until:Date.now()+300000});
  res.setHeader('Cache-Control','public, s-maxage=300, stale-while-revalidate=600');
  return res.status(200).json(data);
};
