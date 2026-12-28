'use strict';
// One-off channel quality audit. Uses only the public OrbitView catalog and real player.
// Run: node scripts/channel-audit.cjs snapshot | audit | merge
const fs=require('node:fs'), crypto=require('node:crypto'), dns=require('node:dns').promises, net=require('node:net');
const base='https://orbitview-tv.vercel.app', hash=s=>crypto.createHash('sha256').update(s).digest('hex');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const read=p=>JSON.parse(fs.readFileSync(p,'utf8'));
const write=(p,v)=>fs.writeFileSync(p,JSON.stringify(v,null,2)+'\n');
const key=(id,url)=>hash(JSON.stringify([String(id),url]));
function candidate(s){
 try{const u=new URL(s.url);return u.protocol==='https:'&&!s.referrer&&!s.user_agent&&!/(^|\.)(youtube\.com|youtu\.be|facebook\.com|twitch\.tv|vimeo\.com|dailymotion\.com)$/i.test(u.hostname)&&!/\.(html?|php)$/i.test(u.pathname)}catch{return false}
}
function publicURL(url){
 try{const u=new URL(url);return u.protocol==='https:'&&(!u.port||u.port==='443')&&!u.username&&!u.password&&!net.isIP(u.hostname.replace(/[\[\]]/g,''))&&!/(^|\.)(localhost|local|internal|test|invalid|example|onion|home|lan)$/i.test(u.hostname)&&u.hostname.includes('.')}catch{return false}
}
function noCredentialURL(url){try{const u=new URL(url);return publicURL(url)&&![...u.searchParams.keys()].some(k=>/token|auth|signature|password|secret|jwt|expires|api.?key|session|^key$/i.test(k))}catch{return false}}
function safeIP(ip){if(net.isIPv4(ip)){const [a,b]=ip.split('.').map(Number);return ![0,10,127,169,224,240,255].includes(a)&&a<224&&!(a===100&&b>=64&&b<=127)&&!(a===172&&b>=16&&b<=31)&&!(a===192&&[0,168].includes(b))&&!(a===198&&[18,19].includes(b))}return false}
const hosts=new Map();
async function allowed(url){
 if(!publicURL(url))return false;const h=new URL(url).hostname;
 if(!hosts.has(h))hosts.set(h,Promise.race([dns.lookup(h,{all:true,family:4}).then(a=>a.length>0&&a.every(x=>safeIP(x.address)),()=>false),sleep(2500).then(()=>false)]));
 return hosts.get(h);
}
async function snapshot(){
 const r=await fetch(base+'/api/catalog',{signal:AbortSignal.timeout(60000)});if(!r.ok)throw Error('Catalog '+r.status);
 const d=await r.json();if(!Array.isArray(d.channels)||d.channels.length<1000)throw Error('Unexpectedly small catalog: refuse incomplete audit');
 const rows=d.channels.map(c=>({id:String(c.id),name:String(c.name),group:String(c.group||''),country:String(c.country||''),sources:[...new Map((c.sources||[]).filter(candidate).map(s=>[s.url,s])).values()].map(s=>({key:key(c.id,s.url),...(noCredentialURL(s.url)?{url:s.url}:{skip:'protected or nonstandard URL'})}))}));
 if(new Set(rows.map(c=>c.id)).size!==rows.length)throw Error('Duplicate channel IDs');
 const out={created:new Date().toISOString(),rawChannels:rows.length,rawSources:d.channels.reduce((n,c)=>n+(c.sources||[]).length,0),rows};
 write('audit-snapshot.json',out);console.log('Snapshot',rows.length,'channels;',rows.reduce((n,c)=>n+c.sources.length,0),'player-eligible sources.');
}
async function audit(){
 const {chromium}=require('playwright');const data=read('audit-snapshot.json'),shard=Number(process.env.SHARD||0),total=Number(process.env.SHARDS||12);
 if(!Number.isInteger(shard)||shard<0||shard>=total)throw Error('Invalid shard');
 const all=data.rows.filter(c=>parseInt(hash(c.id).slice(0,8),16)%total===shard);
 const browser=await chromium.launch({headless:true, args:['--autoplay-policy=no-user-gesture-required','--disable-background-timer-throttling','--disable-backgrounding-occluded-windows']});
 const result={snapshot:data.created,shard,total,expected:all.length,complete:false,channels:[]};
 const output='audit-result-'+shard+'.json';let cursor=0,done=0;
 async function worker(workerId){
 const context=await browser.newContext({serviceWorkers:'block',ignoreHTTPSErrors:false});let page=await context.newPage(), current=null;
 await context.route('**/*',async route=>{
   const req=route.request(),u=req.url(),t=req.resourceType();
   if(u===base+'/api/catalog')return route.fulfill({json:{channels:[],guides:[],status:{}}});
   if(u.startsWith(base+'/api/guide'))return route.fulfill({json:{programs:{}}});
   if(u===base+'/__audit-control.mp4')return route.fulfill({path:'audit-control.mp4',contentType:'video/mp4'});
   if(['image','font','stylesheet'].includes(t))return route.abort();
   if(!current&&!(u.startsWith(base+'/')||u.startsWith('https://cdn.jsdelivr.net/npm/')))return route.abort();
   if(current&&(!['media','xhr','fetch','other'].includes(t)||req.method()!=='GET'))return route.abort();
   if(!await allowed(u))return route.abort();
   return route.continue();
 });
 await page.goto(base+'/live-tv?view=audit',{waitUntil:'domcontentloaded',timeout:45000});
 await page.waitForFunction(()=>typeof chooseChannel==='function'&&!!document.querySelector('video#video')&&!!window.Hls,{},{timeout:45000});
 async function probe(c,s,control=false){
   if(s.skip)return {key:s.key,status:'skipped'};
   let exactStatus=0;let accessBlocked=false;
   const onResponse=r=>{if(r.url()===s.url){exactStatus=r.status();if([401,403,429,451].includes(exactStatus))accessBlocked=true}};
   page.on('response',onResponse);current=s;
   try{
     await page.evaluate(({c,s})=>{const v=document.getElementById('video');v.muted=true;chooseChannel({...c,number:0,sources:[{url:s.url}]},{scroll:false})},{c:{id:c.id,name:c.name,group:c.group},s:{url:s.url}});
     const deadline=Date.now()+15500;let previous=null;
     while(Date.now()<deadline){
       const v=await page.evaluate(()=>{const v=document.getElementById('video');return {time:v.currentTime,frames:v.getVideoPlaybackQuality?.().totalVideoFrames||0,width:v.videoWidth,paused:v.paused,ready:v.readyState,error:v.error?.code||0,status:document.getElementById('status').textContent}});
       const radio=/radio/i.test(c.group);
       if(previous&&v.time-previous.time>.7&&!v.paused&&v.ready>=2&&((v.width>0&&v.frames>previous.frames)||radio))return {key:s.key,status:'played'};
       if(v.ready>=2&&!v.paused){if(!previous)previous=v}else previous=null;
       if(/No playable source responded|No direct video stream|No direct video source/.test(v.status))break;
       await sleep(450);
     }
     return {key:s.key,status:accessBlocked?'restricted':([404,410].includes(exactStatus)?'not-found':'inconclusive'),http:exactStatus||undefined};
   }catch{return {key:s.key,status:'inconclusive'}}finally{
     await page.evaluate(()=>{const v=document.getElementById('video');v.pause();v.removeAttribute('src');v.load()}).catch(()=>{});
     page.off('response',onResponse);current=null;await sleep(control?100:750);
   }
 }
 try{
   const control=await probe({id:'control',name:'Synthetic playback control',group:'Test'}, {key:'control',url:base+'/__audit-control.mp4'},true);
   if(control.status!=='played')throw Error('Playback control failed; no stream failures will be trusted.');
   while(cursor<all.length){
     const c=all[cursor++],checks=[];
     for(const s of c.sources)checks.push(await probe(c,s));
     result.channels.push({id:c.id,expected:c.sources.length,checks,worker:workerId});
     done++;if(done%20===0||done===all.length){write(output,result);console.log('Progress',shard,done,'/',all.length)}
   }
   // A second real playback test after a cooling-off period. Only exact HTTP 404/410
   // responses are eligible for quarantine. Timeouts, geo, CORS and 403 remain inconclusive.
   const candidates=result.channels.filter(c=>c.worker===workerId&&c.checks.some(s=>s.status==='not-found')&&!c.checks.some(s=>s.status==='played'));
   if(candidates.length)await sleep(300000);
   const byId=new Map(all.map(c=>[c.id,c]));
   for(const row of candidates){
     const c=byId.get(row.id);
     for(const check of row.checks.filter(s=>s.status==='not-found')){
       const source=c.sources.find(s=>s.key===check.key);
       if(source)check.recheck=await probe(c,source);
     }
     write(output,result);
   }
 }finally{await context.close()}
 }
 try{const workers=await Promise.allSettled([worker(0),worker(1)]);if(workers.some(w=>w.status==='rejected'))throw Error(workers.filter(w=>w.status==='rejected').map(w=>String(w.reason)).join('; '));result.complete=result.channels.length===all.length; if(!result.complete)throw Error('Incomplete shard');}finally{write(output,result);await browser.close()}
}
function merge(){
 const snap=read('audit-snapshot.json'),total=Number(process.env.SHARDS||12),seen=new Set(),quarantine=new Set(),stats={channels:snap.rows.length,rawSources:snap.rawSources,eligibleSources:0,checkedSources:0,playedChannels:0,failedChannels:0,inconclusiveChannels:0,noEligibleSources:0,confirmedDeadSources:0,complete:false};
 const byId=new Map(snap.rows.map(c=>[c.id,c]));
 for(let i=0;i<total;i++){
   const d=read('audit-result-'+i+'.json');
   if(!d.complete||d.snapshot!==snap.created||d.shard!==i||d.total!==total||d.expected!==d.channels.length)throw Error('Incomplete or mismatched shard '+i);
   for(const row of d.channels){
     const c=byId.get(row.id);
     if(!c||seen.has(row.id)||parseInt(hash(row.id).slice(0,8),16)%total!==i)throw Error('Invalid channel report');
     seen.add(row.id);const expected=new Set(c.sources.map(s=>s.key));if(expected.size!==row.checks.length||row.expected!==expected.size||row.checks.some(s=>!expected.delete(s.key)))throw Error('Missing or duplicate source results');
     stats.eligibleSources+=row.checks.length;stats.checkedSources+=row.checks.filter(s=>s.status!=='skipped').length;
     if(!row.checks.length){stats.noEligibleSources++;continue}
     if(row.checks.some(s=>s.status==='played')){stats.playedChannels++;continue}
     const dead=row.checks.filter(s=>s.status==='not-found'&&[404,410].includes(s.http)&&s.recheck?.status==='not-found'&&[404,410].includes(s.recheck.http)&&s.recheck.key===s.key);
     // Quarantine only when every eligible source for the channel has hard-failed twice.
     if(dead.length===row.checks.length){stats.failedChannels++;for(const s of dead)quarantine.add(s.key)}
     else stats.inconclusiveChannels++;
   }
 }
 if(seen.size!==snap.rows.length)throw Error('Not all snapshot channels audited');
 stats.confirmedDeadSources=quarantine.size;stats.complete=true;
 write('audit-summary.json',stats);write('audit-quarantine-candidates.json',{snapshot:snap.created,summary:stats,keys:[...quarantine].sort()});
 console.log('AUDIT_SUMMARY '+JSON.stringify(stats));
}
(async()=>{switch(process.argv[2]){case 'snapshot':await snapshot();break;case 'audit':await audit();break;case 'merge':merge();break;default:throw Error('Use snapshot, audit or merge')}})().catch(e=>{console.error(e.message);process.exitCode=1});
