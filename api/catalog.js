const {createHash}=require('node:crypto');
const quarantine=require('../channel-quarantine.json');
const quarantineKeys=new Set(Array.isArray(quarantine.keys)?quarantine.keys.filter(k=>typeof k==='string'&&/^[a-f0-9]{64}$/.test(k)):[]);
const streamKey=(id,url)=>createHash('sha256').update(JSON.stringify([String(id),url])).digest('hex');
const base='https://iptv-org.github.io/api/';
const sources={iptv: 'https://iptv-org.github.io/iptv/index.m3u',freeTV:'https://raw.githubusercontent.com/Free-TV/IPTV/master/playlist.m3u8'};

const PLAYLISTS={animation:{label:'Animation',field:'playlistCategories',url:'https://iptv-org.github.io/iptv/categories/animation.m3u'},religion:{label:'Religious',field:'playlistCategories',url:'https://iptv-org.github.io/iptv/categories/religious.m3u'},usa:{label:'United States',field:'playlistCountries',url:'https://iptv-org.github.io/iptv/countries/us.m3u'},americas:{label:'Americas',url:'https://iptv-org.github.io/iptv/regions/amer.m3u'},africa:{label:'Africa',url:'https://iptv-org.github.io/iptv/regions/afr.m3u'},asia:{label:'Asia',url:'https://iptv-org.github.io/iptv/regions/asia.m3u'},news:{label:'News',field:'playlistCategories',url:'https://iptv-org.github.io/iptv/categories/news.m3u'},music:{label:'Music',field:'playlistCategories',url:'https://iptv-org.github.io/iptv/categories/music.m3u'},movies:{label:'Movies',field:'playlistCategories',url:'https://iptv-org.github.io/iptv/categories/movies.m3u'},kids:{label:'Kids',field:'playlistCategories',url:'https://iptv-org.github.io/iptv/categories/kids.m3u'},mexico:{label:'Mexico',field:'playlistCountries',url:'https://iptv-org.github.io/iptv/countries/mx.m3u'}};
// New public playback links must be explicitly approved by the operator.
// JSON array of exact URLs, not credentials, tokens, or wildcard domains.
function approvedRegions(region){
  const names=['ORBITVIEW_PLAYLIST_APPROVED_URLS','ORBITVIEW_REGIONAL_APPROVED_URLS',...(region==='Americas'?['ORBITVIEW_AMERICAS_APPROVED_URLS']:[])],approved=new Set();
  for(const name of names){try{const value=JSON.parse(process.env[name]||'[]');if(Array.isArray(value))for(const x of value)if(typeof x==='string')approved.add(x)}catch{}}
  return approved;
}
function parseRegionalPlaylist(text){
  if(!text.trimStart().startsWith('#EXTM3U'))throw Error('Not M3U');
  const entries=[];let pending=null;
  for(let line of text.split(/\r?\n/)){
    line=line.trim();
    if(line.startsWith('#EXTINF:')){
      const a=Object.fromEntries([...line.matchAll(/([\w-]+)="([^"]*)"/g)].map(m=>[m[1],m[2]]));
      const [id,feed]=(a['tvg-id']||'').split('@');
      const name=line.replace(/"[^"]*"/g,'').split(',').slice(1).join(',').trim();
      pending={id,feed,name,group:a['group-title'],country:a['tvg-country'],logo:a['tvg-logo'],restricted:/geo[- ]?(block|restrict|lock)|not available|region[- ]locked|\b(adult|xxx|porn|nsfw)\b/i.test(line)};
    }else if(pending&&line.startsWith('#')){
      // Reject playback directives rather than mimicking provider headers or DRM.
      if(/^#(?:EXTVLCOPT|KODIPROP|EXTHTTP|EXT-X-KEY|EXT-X-SESSION-KEY)/i.test(line))pending.restricted=true;
    }else if(pending&&line){
      let safe=false;
      try{const u=new URL(line);safe=u.protocol==='https:'&&!u.username&&!u.password&&!u.hash&&!/\b(token|auth|signature|password|key|jwt|expires)\b/i.test(u.search)&&!/[|]/.test(line)&&/\.(m3u8|mp4|webm)$/i.test(u.pathname)}catch{}
      entries.push({...pending,url:line,safe:safe&&!pending.restricted});pending=null;
    }
  }
  return entries;
}
async function mergePlaylist(text,map,meta,add,region,field='regions'){
  const approved=approvedRegions(region),seen=new Set(),owners=new Map();
  for(const c of map.values())for(const source of c.sources)if(!owners.has(source.url))owners.set(source.url,c.id);
  const stats={entries:0,matched:0,addedSources:0,addedChannels:0,duplicates:0,excluded:0,unapproved:0};
  for(const c of parseRegionalPlaylist(text)){
    stats.entries++;
    if(!c.safe||!c.id||!c.name){stats.excluded++;continue}
    const key=c.id+'\n'+c.url;
    if(seen.has(key)){stats.duplicates++;continue}seen.add(key);
    const existing=map.get(c.id),metadata=meta.get(c.id);
    if(metadata?.is_nsfw||metadata?.closed){stats.excluded++;continue}
    const match=existing?.sources.find(s=>s.url===c.url);
    if(match){match[field]=[...new Set([...(match[field]||[]),region])];existing[field]=[...new Set([...(existing[field]||[]),region])];stats.matched++;continue}
    if(owners.has(c.url)){stats.duplicates++;continue}
    if(!approved.has(c.url)){stats.unapproved++;continue}
    add(metadata||c,{url:c.url,feed:c.feed,origin:'IPTV-org '+region,[field]:[region]});
    const after=map.get(c.id);
    if(after?.sources.some(s=>s.url===c.url)){
      after[field]=[...new Set([...(after[field]||[]),region])];owners.set(c.url,c.id);stats.addedSources++;if(!existing)stats.addedChannels++;
    }else stats.excluded++;
  }
  return stats;
}

async function get(url,json=false){const r=await fetch(url,{signal:AbortSignal.timeout(10000)});if(!r.ok)throw Error('HTTP '+r.status);return json?r.json():r.text()}
module.exports=async(req,res)=>{const regionRequests=Object.entries(PLAYLISTS).map(([key,r])=>({key,...r,promise:get(r.url).then(content=>({content}),error=>({error}))}));const status={},map=new Map(),meta=new Map(),logos=new Map();function add(c,s){if(!c||c.is_nsfw||c.closed||/\b(adult|xxx|porn|nsfw)\b/i.test(c.name+' '+c.group)||!/^https:\/\//i.test(s.url)||s.referrer||s.user_agent)return;let id=c.id||'name:'+c.name.toLowerCase()+':'+(c.country||'');let a=map.get(id);if(!a){a={id,name:c.name,group:c.categories?.join(';')||c.group||'Other',country:c.country||'',logo:logos.get(id)||c.logo||'',website:c.website||'',sources:[]};map.set(id,a)}if(!a.sources.some(x=>x.url===s.url))a.sources.push(s)}
const results=await Promise.allSettled(['channels','streams','logos','guides','feeds'].map(n=>get(base+n+'.json',true)));const data={};['channels','streams','logos','guides','feeds'].forEach((n,i)=>{status[n]=results[i].status;data[n]=results[i].status==='fulfilled'?results[i].value:[]});for(const c of data.channels)meta.set(c.id,c);for(const l of data.logos)if(l.channel&&l.url)logos.set(l.channel,l.url);for(const s of data.streams)add(meta.get(s.channel),{...s,origin:'IPTV-org'});
await Promise.all(Object.entries(sources).map(async([origin,url])=>{try{let t=await get(url);if(!t.trimStart().startsWith('#EXTM3U'))throw Error('Not M3U');let c;for(let line of t.split(/\r?\n/)){line=line.trim();if(line.startsWith('#EXTINF:')){let a=Object.fromEntries([...line.matchAll(/([\w-]+)="([^"]*)"/g)].map(m=>[m[1],m[2]]));let [id,feed]=(a['tvg-id']||'').split('@');c={id,feed,name:line.replace(/"[^"]*"/g,'').split(',').slice(1).join(',').trim(),group:a['group-title'],country:a['tvg-country'],logo:a['tvg-logo']}}else if(c&&line&&!line.startsWith('#')){if(c.name)add(meta.get(c.id)||c,{url:line,feed:c.feed,origin});c=null}}status[origin]='loaded'}catch(e){status[origin]=e.message}}));for(const r of regionRequests){try{const result=await r.promise;if(result.error)throw result.error;status[r.key]={state:'loaded',...await mergePlaylist(result.content,map,meta,add,r.label,r.field)}}catch(e){status[r.key]={state:'unavailable',error:e.message}}};// Only repository-reviewed imports may enter the catalog. No browser or queue input is read here.
const registry=require('../validated-imports.json');
const existingURLs=new Set([...map.values()].flatMap(c=>c.sources.map(s=>s.url)));let imported=0;
for(const row of (Array.isArray(registry.sources)?registry.sources:[])){
 if(!row||row.rights_attested!==true||row.playback_verified!==true||typeof row.id!=='string'||typeof row.name!=='string'||!row.name.trim()||row.name.length>160||!/^[A-Za-z0-9_.:-]{1,160}$/.test(row.id)||typeof row.url!=='string'||row.key!==streamKey(row.id,row.url)||!Number.isSafeInteger(row.audit_run_id)||row.audit_run_id<=0)continue;
 try{const u=new URL(row.url);if(u.protocol!=='https:'||u.username||u.password||u.hash||u.search||u.port&&u.port!=='443'||!u.hostname.includes('.')||/^(?:\d+\.){3}\d+$/.test(u.hostname)||/(^|\.)(localhost|local|internal|test|invalid|example|onion|home|lan|youtube\.com|youtu\.be|facebook\.com|twitch\.tv|vimeo\.com|dailymotion\.com)$/i.test(u.hostname)||!/\.(m3u8|mp4|webm)$/i.test(u.pathname)||existingURLs.has(row.url)||quarantineKeys.has(row.key))continue}catch{continue}
 const c=meta.get(row.id)||{id:row.id,name:row.name,group:String(row.group||'Other').slice(0,160),country:String(row.country||'').slice(0,12)};
 add(c,{url:row.url,origin:'Validated import'});
 if(map.get(row.id)?.sources.some(x=>x.url===row.url)){existingURLs.add(row.url);imported++}
}
status.validatedImports={sources:imported,updatedAt:registry.updatedAt||null};
const before=map.size;let removedSources=0;for(const [id,c] of map){const kept=c.sources.filter(s=>!quarantineKeys.has(streamKey(id,s.url)));removedSources+=c.sources.length-kept.length;c.sources=kept;if(!kept.length)map.delete(id)}status.streamAudit={quarantinedSources:removedSources,quarantinedChannels:before-map.size,updatedAt:quarantine.updatedAt||null};const guides=data.guides.filter(g=>map.has(g.channel));res.setHeader('Cache-Control','s-maxage=900, stale-while-revalidate=86400');res.status(map.size?200:502).json({channels:[...map.values()],guides,status})};
