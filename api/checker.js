'use strict';
// All credit and ownership decisions are made by server-only database RPCs.
const crypto=require('node:crypto'),net=require('node:net');
const base='https://rvzomzpwgjdkavuslpjh.supabase.co';
const publishable='sb_publishable_1EAERVoao6Y7WFoBOOdvQw_7HXX9ph6';
const secret=process.env.ORBIT_CHECKER_SERVICE_ROLE, signKey=process.env.ORBIT_CHECKER_COOKIE_KEY;
const ready=()=>process.env.ORBIT_CHECKER_ENABLED==='true'&&!!secret&&typeof signKey==='string'&&signKey.length>=32;
const uuid=s=>typeof s==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(s);
const mac=s=>crypto.createHmac('sha256',signKey).update(s).digest('hex');
function equal(a,b){return typeof a==='string'&&a.length===b.length&&crypto.timingSafeEqual(Buffer.from(a),Buffer.from(b))}
function guest(req,res){const raw=String(req.headers.cookie||'').split(';').map(x=>x.trim()).find(x=>x.startsWith('orbit_checker='))?.slice(14)||'';const [id,sig]=raw.split('.');
 if(uuid(id)&&/^[a-f0-9]{64}$/.test(sig||'')&&equal(sig,mac('guest:'+id)))return id;
 const next=crypto.randomUUID();res.setHeader('Set-Cookie','orbit_checker='+next+'.'+mac('guest:'+next)+'; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=31536000');return next;
}
function adminHeaders(){const h={apikey:secret,'Content-Type':'application/json'};if(secret.startsWith('eyJ'))h.Authorization='Bearer '+secret;return h}
async function rpc(name,body){const r=await fetch(base+'/rest/v1/rpc/'+name,{method:'POST',headers:adminHeaders(),body:JSON.stringify(body),signal:AbortSignal.timeout(15000)});if(!r.ok)throw Error('Database unavailable');return r.json()}
async function currentUser(req){const auth=String(req.headers.authorization||'');if(!auth)return null;if(!/^Bearer [A-Za-z0-9._-]{20,8192}$/.test(auth))throw Object.assign(Error('Invalid session'),{status:401});const r=await fetch(base+'/auth/v1/user',{headers:{apikey:publishable,Authorization:auth},signal:AbortSignal.timeout(10000)});if(r.status===401||r.status===403)throw Object.assign(Error('Sign in again to continue.'),{status:401});if(!r.ok)throw Error('Account service unavailable');const d=await r.json();if(!uuid(d.id))throw Error('Invalid account response');return d.id}
function safePlaylistURL(raw){try{const u=new URL(raw);return u.protocol==='https:'&&!u.username&&!u.password&&!u.hash&&!u.search&&(!u.port||u.port==='443')&&u.hostname.includes('.')&&!net.isIP(u.hostname.replace(/[\[\]]/g,''))&&!/(^|\.)(localhost|local|internal|test|invalid|example|onion|home|lan)$/i.test(u.hostname)&&/\.(m3u|m3u8)$/i.test(u.pathname)&&raw.length<=2048}catch{return false}}
const reply=(res,n,d)=>res.status(n).json(d);
function outcome(res,r){if(r?.error)return reply(res,r.code==='not_found'?404:r.code==='signin_required'?401:r.code==='paid_required'?403:['credits','network_limit','pending','capacity'].includes(r.code)?429:400,r);return reply(res,200,r)}
module.exports=async(req,res)=>{
 res.setHeader('Cache-Control','private, no-store, max-age=0');res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('Vary','Cookie, Authorization');
 if(!['GET','POST'].includes(req.method))return reply(res,405,{error:'Method not allowed.'});
 // Do not offer a working scan or take a credit while the database/worker is not configured.
 if(!ready())return reply(res,503,{error:'Playlist checking is being activated. No credits have been used.',code:'not_ready'});
 try{
 const action=String(req.query.action||'context');
 if(req.method==='POST'){
  const origin=String(req.headers.origin||'');
  if(origin!=='https://orbitview-tv.vercel.app'||!String(req.headers['content-type']||'').startsWith('application/json'))return reply(res,403,{error:'Invalid request origin.'});
 }
 const uid=await currentUser(req),gid=guest(req,res),identity={p_guest:gid,p_user:uid};
 if(action==='context'&&req.method==='GET')return outcome(res,await rpc('orbit_checker_context',identity));
 if(action==='start'&&req.method==='POST'){
  let b=req.body;if(typeof b==='string'){try{b=JSON.parse(b)}catch{return reply(res,400,{error:'Invalid request.'})}}
  if(!b||!uuid(b.request_id)||b.rights_attested!==true||!['url','playlist_text'].includes(b.source_kind)||typeof b.source_input!=='string'||Buffer.byteLength(b.source_input)>1048576||!b.source_input.trim())return reply(res,400,{error:'Enter a public playlist and confirm permission.'});
  const input=b.source_input.trim();
  if(b.source_kind==='url'&&!safePlaylistURL(input))return reply(res,400,{error:'Use a public HTTPS .m3u or .m3u8 URL without credentials, query strings or fragments.'});
  if(b.source_kind==='playlist_text'&&!input.replace(/^\uFEFF/,'').startsWith('#EXTM3U'))return reply(res,400,{error:'Playlist must start with #EXTM3U.'});
  // Vercel's platform-provided client address; never trust arbitrary forwarding headers.
  const ip=String(req.headers['x-vercel-forwarded-for']||'').split(',')[0].trim();
  if(!net.isIP(ip))return reply(res,503,{error:'Network verification unavailable. No credit was used.'});
  const r=await rpc('orbit_checker_start',{...identity,p_network:mac('network:'+ip),p_request:b.request_id,p_kind:b.source_kind,p_input:input,p_rights:true});
  // A configured worker can also run on its own schedule. Do not expose playlist data in GitHub dispatch.
  if(!r.error&&r.status==='queued'&&process.env.ORBIT_CHECKER_DISPATCH_TOKEN){
   try{await fetch('https://api.github.com/repos/kdperkin/orbitviewTV/actions/workflows/customer-checker.yml/dispatches',{method:'POST',headers:{Authorization:'Bearer '+process.env.ORBIT_CHECKER_DISPATCH_TOKEN,Accept:'application/vnd.github+json','Content-Type':'application/json','User-Agent':'OrbitView Checker'},body:JSON.stringify({ref:'main'}),signal:AbortSignal.timeout(5000)})}catch{}
  }
  return outcome(res,r);
 }
 if((action==='read'||action==='export')&&req.method==='GET'){
  const id=req.query.id;if(!uuid(id))return reply(res,400,{error:'Invalid check ID.'});
  const r=await rpc('orbit_checker_read',{...identity,p_job:id,p_export:action==='export'});
  if(r.error)return outcome(res,r);
  if(action==='export'){
   // JSON export preserves exact data without spreadsheet formula injection.
   res.setHeader('Content-Disposition','attachment; filename="orbitview-check-'+id+'.json"');return reply(res,200,r);
  }
  return outcome(res,r);
 }
 if(action==='save'&&req.method==='POST'){
  let b=req.body;if(typeof b==='string')b=JSON.parse(b);
  if(!b||!uuid(b.id)||typeof b.key!=='string'||!/^[a-f0-9]{64}$/.test(b.key))return reply(res,400,{error:'Invalid channel.'});
  return outcome(res,await rpc('orbit_checker_save',{...identity,p_job:b.id,p_key:b.key}));
 }
 if(action==='admin'&&req.method==='GET'){
  if(!uid)return reply(res,401,{error:'Administrator sign-in required.'});
  const check=await fetch(base+'/rest/v1/orbit_admins?select=user_id&user_id=eq.'+uid,{headers:adminHeaders(),signal:AbortSignal.timeout(10000)});
  if(!check.ok)throw Error('Admin verification unavailable');if(!(await check.json()).length)return reply(res,403,{error:'Administrator access required.'});
  return outcome(res,await rpc('orbit_checker_admin_summary',{}));
 }
 return reply(res,404,{error:'Unknown checker action.'});
 }catch(e){return reply(res,e.status===401?401:503,{error:e.status===401?'Sign in again to continue.':'The validation service is unavailable. Refresh to check your existing jobs and credits.'})}
};
