'use strict';
// Intake for public, authorized playlist sources. Never executes repository content.
const fs=require('node:fs'),crypto=require('node:crypto'),https=require('node:https'),dns=require('node:dns').promises,net=require('node:net');
const base='https://orbitview-tv.vercel.app';
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
const key=(id,url)=>hash(JSON.stringify([String(id),url]));
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const write=(p,v)=>fs.writeFileSync(p,JSON.stringify(v,null,2)+'\n');
function publicIP(ip){if(!net.isIPv4(ip))return false;const [a,b,c]=ip.split('.').map(Number);return a>0&&a<224&&![10,127,169].includes(a)&&!(a===100&&b>=64&&b<=127)&&!(a===172&&b>=16&&b<=31)&&!(a===192&&(b===0||b===168||b===88&&c===99))&&!(a===198&&(b===18||b===19||b===51&&c===100))&&!(a===203&&b===0&&c===113)}
function safe(raw,{api=false}={}){try{const u=new URL(raw);return u.protocol==='https:'&&!u.username&&!u.password&&!u.hash&&(!u.port||u.port==='443')&&!net.isIP(u.hostname.replace(/[\[\]]/g,''))&&u.hostname.includes('.')&&!/(^|\.)(localhost|local|internal|test|invalid|example|onion|home|lan)$/i.test(u.hostname)&&(!u.search||(api&&u.hostname==='api.github.com'))&&u.href.length<=2048}catch{return false}}
let bytes=0;
async function get(raw,{limit=2*1024*1024,api=false,redirects=0}={}){
 if(!safe(raw,{api})||redirects>4)throw Error('Nonpublic or restricted URL');
 const u=new URL(raw),addresses=await dns.lookup(u.hostname,{all:true,family:4});
 if(!addresses.length||!addresses.every(x=>publicIP(x.address)))throw Error('Restricted DNS address');
 const ip=addresses[0].address;
 return await new Promise((resolve,reject)=>{
 const req=https.get(u,{headers:{'User-Agent':'OrbitView-Playlist-Validation/1.0','Accept':api?'application/vnd.github+json':'text/plain,application/vnd.apple.mpegurl,*/*'},lookup:(_h,o,cb)=>o?.all?cb(null,[{address:ip,family:4}]):cb(null,ip,4),timeout:15000},res=>{
  if([301,302,303,307,308].includes(res.statusCode)){res.resume();if(!res.headers.location){reject(Error('Redirect missing location'));return}get(new URL(res.headers.location,u).href,{limit,api,redirects:redirects+1}).then(resolve,reject);return}
  if(res.statusCode!==200){res.resume();reject(Error('Source HTTP '+res.statusCode));return}
  let n=0;const chunks=[];res.on('data',b=>{n+=b.length;bytes+=b.length;if(n>limit||bytes>16*1024*1024){req.destroy(Error('Intake size limit exceeded'));return}chunks.push(b)});res.on('end',()=>resolve(Buffer.concat(chunks).toString('utf8')));res.on('error',reject)
 });req.on('timeout',()=>req.destroy(Error('Source timeout')));req.on('error',reject);
 });
}
const clean=(s,n=160)=>String(s||'').replace(/[\u0000-\u001f\u007f]/g,' ').trim().slice(0,n);
const restricted=s=>/\b(adult|xxx|porn|nsfw)\b|geo[- ]?(block|restrict|lock)|not available|region[- ]locked/i.test(s);
const media=u=>{try{const p=new URL(u);return safe(u)&&/\.(m3u8|mp4|webm)$/i.test(p.pathname)&&!/(^|\.)(youtube\.com|youtu\.be|facebook\.com|twitch\.tv|vimeo\.com|dailymotion\.com)$/i.test(p.hostname)}catch{return false}};
function parsePlaylist(text,source,add){
 const lines=text.replace(/^\uFEFF/,'').split(/\r?\n/).map(x=>x.trim());
 if(lines[0]!=='#EXTM3U'&&!lines[0]?.startsWith('#EXTM3U '))throw Error('Source is not an M3U playlist');
 if(lines.some(l=>/^#EXT-X-(STREAM-INF|TARGETDURATION|MEDIA-SEQUENCE|MAP|VERSION|PLAYLIST-TYPE)/i.test(l))){
  if(!source||!media(source)||lines.some(l=>/^#EXT-X-(KEY|SESSION-KEY):/i.test(l)&&!/METHOD=NONE(?:,|$)/i.test(l)))throw Error('Protected or unnamed direct manifest');
  const u=new URL(source);add({name:clean(u.hostname+' '+u.pathname.split('/').at(-1)),url:source});return;
 }
 let pending=null;
 for(const l of lines){
  if(l.startsWith('#EXTINF:')){
   const attrs=Object.fromEntries([...l.matchAll(/([\w-]+)="([^"]*)"/g)].map(m=>[m[1],m[2]]));
   pending={id:clean((attrs['tvg-id']||'').split('@')[0]),name:clean(l.replace(/"[^"]*"/g,'').split(',').slice(1).join(',')||attrs['tvg-name']),group:clean(attrs['group-title']),country:clean(attrs['tvg-country'],12),blocked:restricted(l)};
  }else if(pending&&l.startsWith('#')){
   if(/^#(?:EXTVLCOPT|KODIPROP|EXTHTTP|EXT-X-KEY|EXT-X-SESSION-KEY)/i.test(l))pending.blocked=true;
  }else if(pending&&l){let url=l;try{if(source)url=new URL(l,source).href}catch{}add({...pending,url});pending=null}
 }
}
async function scanSource(raw,add){
 let u=new URL(raw);if(!safe(u.href))throw Error('Only public HTTPS sources with no credentials or query parameters');
 if(u.hostname==='github.com'){
  const segments=u.pathname.split('/').filter(Boolean);
  if(segments.length===2&&segments.every(x=>/^[A-Za-z0-9_.-]+$/.test(x))){
   const [owner,repo]=segments;const api='https://api.github.com/repos/'+owner+'/'+repo;
   const meta=JSON.parse(await get(api,{api:true}));if(meta.private||typeof meta.default_branch!=='string')throw Error('Repository is not public');
   const tree=JSON.parse(await get(api+'/git/trees/'+encodeURIComponent(meta.default_branch)+'?recursive=1',{api:true,limit:8*1024*1024}));
   if(tree.truncated)throw Error('Repository tree truncated; submit specific playlist files');
   const files=tree.tree.filter(x=>x.type==='blob'&&/\.(m3u8?)$/i.test(x.path));
   if(!files.length||files.length>25)throw Error('No playlist files or more than 25 files; submit specific playlist URLs');
   for(const f of files){
    if(f.size>2*1024*1024)throw Error('Playlist too large; split into smaller batches');
    const source='https://raw.githubusercontent.com/'+owner+'/'+repo+'/'+encodeURIComponent(meta.default_branch)+'/'+f.path.split('/').map(encodeURIComponent).join('/');
    parsePlaylist(await get(source),source,add);
   }return;
  }
  if(segments.length>=5&&segments[2]==='blob'&&/\.(m3u8?)$/i.test(segments.at(-1)))u=new URL('https://raw.githubusercontent.com/'+segments.slice(0,2).concat(segments.slice(3)).join('/'));
  else throw Error('Use a public GitHub repository root or direct playlist file URL');
 }
 parsePlaylist(await get(u.href),u.href,add);
}
async function prepare(){
 const input=process.env.INTAKE_JSON?JSON.parse(process.env.INTAKE_JSON):read('validation/intake.json');
 if(input.rights_attested!==true)throw Error('Distribution permission must be attested');
 const personal=process.env.ORBIT_PERSONAL_CHECK==='1';
 const live=personal?{channels:[]}:JSON.parse(await get(base+'/api/catalog',{limit:10*1024*1024}));
 if(!personal&&(!Array.isArray(live.channels)||live.channels.length<1000||live.status?.channels!=='fulfilled'||live.status?.streams!=='fulfilled'))throw Error('Live catalog incomplete; cannot deduplicate');
 const known=new Set(live.channels.flatMap(c=>(c.sources||[]).map(s=>s.url))),seen=new Set(),rows=new Map();
 const stats={discovered:0,duplicates:0,skipped:0};
 const add=c=>{
  stats.discovered++;if(stats.discovered>25000)throw Error('Too many playlist entries; split into batches');
  if(c.blocked||!c.name||restricted(c.name+' '+c.group)||!media(c.url)){stats.skipped++;return}
  if(known.has(c.url)||seen.has(c.url)){stats.duplicates++;return}
  if(seen.size>=(personal?500:1500))throw Error('Playlist exceeds the supported source limit');
  seen.add(c.url);
  const id=/^[A-Za-z0-9_.:-]{1,160}$/.test(c.id||'')?c.id:'validated:'+hash((c.name+'|'+(c.country||'')).toLowerCase()).slice(0,32);
  const row=rows.get(id)||{id,name:clean(c.name),group:clean(c.group)||'Other',country:clean(c.country,12),sources:[]};
  row.sources.push({key:key(id,c.url),url:c.url});rows.set(id,row)
 };
 if(input.source_kind==='playlist_text'){
  if(typeof input.source_input!=='string'||Buffer.byteLength(input.source_input)>1048576)throw Error('Invalid playlist size');
  parsePlaylist(input.source_input,null,add);
 }else if(input.source_kind==='urls'||(personal&&input.source_kind==='url')){
  const urls=String(input.source_input||'').split(/\r?\n/).map(s=>s.trim()).filter(Boolean);
  if(!urls.length||urls.length>(personal?1:25))throw Error('Invalid source URL count');
  if(personal&&!urls.every(raw=>{try{return /\.(m3u|m3u8)$/i.test(new URL(raw).pathname)}catch{return false}}))throw Error('Use a direct public playlist URL');
  for(const url of [...new Set(urls)])await scanSource(url,add);
 }else throw Error('Invalid source kind');
 const snapshot={created:new Date().toISOString(),rawChannels:rows.size,rawSources:seen.size,rows:[...rows.values()],intakeStats:stats};
 write('audit-snapshot.json',snapshot);console.log('INTAKE_SNAPSHOT '+JSON.stringify({...stats,eligibleChannels:rows.size,eligibleSources:seen.size}));
}
function merge(){
 const snap=read('audit-snapshot.json'),total=Number(process.env.SHARDS||4),seen=new Set(),passed=[],stats={...snap.intakeStats,tested:0,played:0,failed:0,inconclusive:0,complete:false};
 const byId=new Map(snap.rows.map(c=>[c.id,c]));
 for(let i=0;i<total;i++){
  const result=read('audit-result-'+i+'.json');
  if(!result.complete||result.snapshot!==snap.created||result.shard!==i||result.total!==total||result.channels.length!==result.expected)throw Error('Incomplete shard '+i);
  for(const row of result.channels){
   const c=byId.get(row.id);if(!c||seen.has(row.id)||parseInt(hash(row.id).slice(0,8),16)%total!==i)throw Error('Unexpected channel');
   seen.add(row.id);const expected=new Map(c.sources.map(s=>[s.key,s]));
   if(row.expected!==expected.size||row.checks.length!==expected.size)throw Error('Missing sources');
   for(const check of row.checks){
    const source=expected.get(check.key);if(!source)throw Error('Unknown or duplicate source');expected.delete(check.key);
    stats.tested++;
    if(check.status==='played'||check.recheck?.status==='played'){stats.played++;passed.push({id:c.id,name:c.name,group:c.group,country:c.country,url:source.url,key:source.key})}
    else if(check.status==='not-found'&&[404,410].includes(check.http)&&check.recheck?.status==='not-found'&&[404,410].includes(check.recheck.http)&&check.recheck.key===check.key)stats.failed++;
    else stats.inconclusive++;
   }
  }
 }
 if(seen.size!==snap.rows.length||stats.tested!==snap.rawSources)throw Error('Coverage mismatch');
 stats.complete=true;write('validation-summary.json',stats);write('validated-candidates.json',{version:1,snapshot:snap.created,rights_attested:true,summary:stats,sources:passed});
 console.log('VALIDATION_SUMMARY '+JSON.stringify(stats));
 // Bounded exact candidate records in logs enable review with the GitHub connector.
 for(let i=0;i<passed.length;i+=10)console.log('VALIDATION_CANDIDATES '+JSON.stringify(passed.slice(i,i+10)));
}
function selfTest(){
 const out=[];parsePlaylist('#EXTM3U\n#EXTINF:-1 tvg-id="Test.us" group-title="News",Test\nhttps://stream.example.com/live.m3u8\n#EXTINF:-1,Restricted\n#EXTVLCOPT:http-referrer=https://example.com\nhttps://stream.example.com/bad.m3u8',null,c=>out.push(c));
 if(out.length!==2||out[0].id!=='Test.us'||!out[1].blocked||safe('https://127.0.0.1/live.m3u8')||safe('https://test.example.com/live.m3u8?token=private')||media('https://www.youtube.com/x.m3u8')||publicIP('192.168.1.1'))throw Error('Parser safety test failed');
 console.log('Playlist parsing and URL safety self-test passed.');
}
(async()=>{switch(process.argv[2]){case 'prepare':await prepare();break;case 'merge':merge();break;case 'selftest':selfTest();break;default:throw Error('Use prepare, merge or selftest')}})().catch(e=>{console.error(e.message);process.exitCode=1});
