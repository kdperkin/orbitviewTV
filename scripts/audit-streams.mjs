// Actual OrbitView player audit. No credentials, no proxies, no access-control bypass.
import { chromium } from 'playwright';
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
const origin='https://orbitview-tv.vercel.app';
const shard=Number(process.env.SHARD||0), shards=Number(process.env.SHARDS||20);
const hash=s=>crypto.createHash('sha256').update(s).digest('hex');
const delay=ms=>new Promise(r=>setTimeout(r,ms));
const publicIP=ip=>{
 if(net.isIP(ip)!==4)return false; // conservative: do not connect to private or IPv6-only hosts
 const [a,b]=ip.split('.').map(Number);
 return a>0&&a<224&&a!==10&&a!==127&&a!==169&&!(a===172&&b>=16&&b<=31)&&!(a===192&&(b===168||b===0))&&!(a===100&&b>=64&&b<=127)&&!(a===198&&(b===18||b===19));
};
const dnsCache=new Map();
async function allowed(raw){
 try{const u=new URL(raw);if(u.protocol!=='https:'||u.username||u.password||u.port&&u.port!=='443')return false;
 if(!dnsCache.has(u.hostname))dnsCache.set(u.hostname,Promise.race([dns.lookup(u.hostname,{all:true}).then(a=>a.length>0&&a.every(x=>publicIP(x.address))).catch(()=>false),delay(2500).then(()=>false)]));
 return await dnsCache.get(u.hostname)
 }catch{return false}
}
function eligible(s){try{const u=new URL(s.url);return u.protocol==='https:'&&!u.username&&!u.password&&!/(^|\.)(youtube\.com|youtu\.be|facebook\.com|twitch\.tv|vimeo\.com|dailymotion\.com)$/i.test(u.hostname)&&!/\.(html?|php)$/i.test(u.pathname)&&!s.user_agent&&!s.referrer}catch{return false}}
const catalog=JSON.parse(await fs.readFile('audit-catalog.json','utf8'));
const all=catalog.channels.map(c=>({id:c.id,name:c.name,country:c.country,group:c.group,sources:[...new Map((c.sources||[]).filter(eligible).map(s=>[s.url,s])).values()]})).filter(c=>c.sources.length&&!/\b(adult|xxx|porn|nsfw)\b/i.test(c.name+' '+c.group));
if(all.length<1000)throw Error('Catalog unexpectedly small; aborting.');
const work=all.filter(c=>parseInt(hash(c.id).slice(0,8),16)%shards===shard);
console.log(JSON.stringify({shard,shards,totalEligible:all.length,channels:work.length,sources:work.reduce((n,c)=>n+c.sources.length,0)}));
const html=await fs.readFile('index.html','utf8');
const hls=await fs.readFile('node_modules/hls.js/dist/hls.min.js','utf8');
const browser=await chromium.launch({headless:true,args:['--autoplay-policy=no-user-gesture-required','--disable-background-networking','--disable-dev-shm-usage']});
let cursor=0;const results=[];const retry=[];
async function worker(){
 const context=await browser.newContext({serviceWorkers:'block',acceptDownloads:false});
 const page=await context.newPage();let hardCodes=[],blocked=false;
 await context.route('**/*',async route=>{
  const request=route.request(),raw=request.url(),u=new URL(raw);
  try{
   if(u.origin===origin){
    if(request.isNavigationRequest()&&u.pathname==='/'){return route.fulfill({contentType:'text/html',body:html})}
    if(u.pathname==='/api/catalog')return route.fulfill({contentType:'application/json',body:'{"channels":[],"guides":[]}'});
    if(u.pathname==='/api/guide')return route.fulfill({contentType:'application/json',body:'{"programs":{}}'});
    return route.abort();
   }
   if(u.hostname==='cdn.jsdelivr.net'&&u.pathname.includes('/hls.js@'))return route.fulfill({contentType:'application/javascript',body:hls});
   if(!['media','xhr','fetch'].includes(request.resourceType()))return route.abort();
   if(!await allowed(raw)){blocked=true;return route.abort()}
   // No custom provider headers, cookies, authentication or geolocation bypass.
   return route.continue();
  }catch{return route.abort().catch(()=>{})}
 });
 page.on('response',r=>{if([404,410].includes(r.status())&&['media','xhr','fetch'].includes(r.request().resourceType()))hardCodes.push({url:r.url(),code:r.status()})});
 await page.goto(origin+'/?audit=1',{waitUntil:'domcontentloaded',timeout:30000});
 await page.waitForFunction(()=>typeof chooseChannel==='function'&&!!document.querySelector('#video')&&!!window.Hls,{timeout:20000});
 await delay(600);
 async function probe(c,s){
  hardCodes=[];blocked=false;
  const checkedAt=new Date().toISOString();
  let observation;
  try{
   observation=await page.evaluate(async ({c,s})=>{
    const v=document.getElementById('video');v.muted=true;
    const getFrames=()=>v.getVideoPlaybackQuality?.().totalVideoFrames??v.webkitDecodedFrameCount??0;
    chooseChannel({...c,sources:[s],url:s.url,alternates:[],number:0},{scroll:false});
    const start=performance.now();let baseline=null,frames=null;
    while(performance.now()-start<18500){
     if(v.readyState>=2&&!v.paused&&v.videoWidth>0){
      if(baseline===null){baseline=v.currentTime;frames=getFrames()}
      if(v.currentTime-baseline>=2&&getFrames()>frames)return {status:'playing',seconds:Math.round((v.currentTime-baseline)*10)/10,frames:getFrames()-frames};
     }
     if(v.error||document.getElementById('status').textContent.startsWith('No playable source responded'))break;
     await new Promise(r=>setTimeout(r,300));
    }
    return {status:'failed',audioOnly:v.readyState>=2&&!v.paused&&v.videoWidth===0,mediaError:v.error?.code||null};
   },{c:{id:c.id,name:c.name,group:c.group,country:c.country},s});
  }catch{observation={status:'inconclusive',reason:'browser_error'}}
  const exact=hardCodes.find(x=>x.url===s.url);
  if(observation.status!=='playing')observation.status=exact&&!blocked?'hard_missing':'inconclusive';
  if(exact)observation.http=exact.code;
  if(blocked)observation.networkBlocked=true;
  // Stop the stream immediately; do not leave thousands of players running.
  await page.evaluate(()=>{const v=document.getElementById('video');v.pause();v.removeAttribute('src');v.load();if(typeof hls!=='undefined'&&hls){hls.destroy();hls=null}}).catch(()=>{});
  return {source:hash(s.url),checkedAt,...observation};
 }
 while(true){
  const i=cursor++;if(i>=work.length)break;const c=work[i];const row={id:c.id,name:c.name,country:c.country,sources:[]};
  for(const s of c.sources){const first=await probe(c,s);const entry={first};row.sources.push(entry);if(first.status!=='playing')retry.push({c,s,entry});await delay(250)}
  results.push(row);
  if(results.length%20===0)console.log('First pass '+results.length+'/'+work.length);
 }
 await context.close();
}
try{
 await Promise.all([worker(),worker()]);
 // Separate observations in time, rather than immediately declaring an outage permanent.
 console.log('First pass complete; '+retry.length+' failed sources need retry.');
 const firstPass=results.reduce((n,c)=>n+c.sources.length,0);
 await fs.writeFile('audit-first-'+shard+'.json',JSON.stringify({shard,shards,firstPass,results}));
 await delay(15*60*1000);
 cursor=0;
 // New browser contexts for retries; reuse the actual player through the same worker logic.
 // Each retry is represented as a single-source channel, then joined by exact source hash.
 const original=work.splice(0,work.length,...retry.map(x=>({...x.c,sources:[x.s]})));
 const prior=results.splice(0,results.length);
 const pending=retry.splice(0,retry.length);
 await Promise.all([worker(),worker()]);
 const lookup=new Map(results.flatMap(c=>c.sources.map(s=>[c.id+'|'+s.first.source,s.first])));
 for(const x of pending)x.entry.second=lookup.get(x.c.id+'|'+x.entry.first.source)||{status:'inconclusive'};
 const summary={shard,shards,eligibleTotal:all.length,channels:prior.length,sources:firstPass,working:0,hardMissing:0,inconclusive:0,results:prior};
 for(const c of prior){
  c.status=c.sources.some(s=>s.first.status==='playing'||s.second?.status==='playing')?'working':c.sources.every(s=>s.first.status==='hard_missing'&&s.second?.status==='hard_missing')?'hard_missing':'inconclusive';
  summary[c.status==='working'?'working':c.status==='hard_missing'?'hardMissing':'inconclusive']++;
 }
 await fs.writeFile('audit-result-'+shard+'.json',JSON.stringify(summary));
 console.log('AUDIT SUMMARY '+JSON.stringify({...summary,results:undefined}));
}finally{await browser.close()}
