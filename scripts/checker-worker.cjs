'use strict';
// Private customer queue processor: no submitted URLs, files, results, or secrets are printed,
// committed, or uploaded as GitHub artifacts. Only generic progress is logged.
const fs=require('node:fs'),fsp=require('node:fs/promises'),os=require('node:os'),path=require('node:path'),{spawn}=require('node:child_process');
const root=path.resolve(__dirname,'..'),base='https://rvzomzpwgjdkavuslpjh.supabase.co',secret=process.env.ORBIT_CHECKER_SERVICE_ROLE;
if(!secret)throw Error('Worker credentials are not configured.');
const headers={apikey:secret,'Content-Type':'application/json'};if(secret.startsWith('eyJ'))headers.Authorization='Bearer '+secret;
async function rpc(name,b){const r=await fetch(base+'/rest/v1/rpc/'+name,{method:'POST',headers,body:JSON.stringify(b),signal:AbortSignal.timeout(30000)});if(!r.ok)throw Error('Database operation failed');return r.json()}
function run(script,arg,dir,extra,timeout){
 // Child browser/scanner processes do not receive service-role credentials or CI tokens.
 const env={};for(const k of ['PATH','HOME','USER','TMPDIR','LANG','LC_ALL','PLAYWRIGHT_BROWSERS_PATH','LD_LIBRARY_PATH','SYSTEMROOT'])if(process.env[k])env[k]=process.env[k];
 Object.assign(env,extra);
 return new Promise((resolve,reject)=>{
  const cp=spawn(process.execPath,[path.join(root,'scripts',script),arg],{cwd:dir,env,stdio:'ignore',detached:process.platform!=='win32'});
  let timed=false;
  const kill=()=>{timed=true;try{if(process.platform!=='win32')process.kill(-cp.pid,'SIGKILL');else cp.kill('SIGKILL')}catch{}};
  const timer=setTimeout(kill,timeout);
  cp.on('error',()=>{clearTimeout(timer);reject(Error('Worker launch failure'))});
  cp.on('exit',code=>{clearTimeout(timer);if(code===0&&!timed)resolve();else reject(Error('Validation step failed'))});
 });
}
function result(snapshot,audit){
 if(!audit.complete||audit.snapshot!==snapshot.created||audit.shard!==0||audit.total!==1||audit.channels.length!==snapshot.rows.length||audit.expected!==snapshot.rows.length)throw Error('Incomplete result');
 const byId=new Map(snapshot.rows.map(c=>[c.id,c])),seen=new Set(),rows=[];
 const stats={...snapshot.intakeStats,tested:0,played:0,failed:0,inconclusive:0};
 for(const row of audit.channels){
  const c=byId.get(row.id);if(!c||seen.has(row.id)||row.expected!==c.sources.length||row.checks.length!==c.sources.length)throw Error('Coverage mismatch');seen.add(row.id);
  const sources=new Map(c.sources.map(s=>[s.key,s]));
  for(const check of row.checks){
   const s=sources.get(check.key);if(!s)throw Error('Unexpected source');sources.delete(check.key);
   const played=check.status==='played'||check.recheck?.status==='played';
   const failed=check.status==='not-found'&&[404,410].includes(check.http)&&check.recheck?.status==='not-found'&&[404,410].includes(check.recheck.http)&&check.recheck.key===check.key;
   const status=played?'played':failed?'failed':'inconclusive';stats.tested++;stats[status]++;
   rows.push({key:s.key,name:c.name,group:c.group,country:c.country,url:s.url,status});
  }
 }
 if(seen.size!==snapshot.rows.length||stats.tested!==snapshot.rawSources)throw Error('Incomplete coverage');
 return {report:{...stats,complete:true},rows};
}
(async()=>{
 let job,dir;
 try{
  job=await rpc('orbit_checker_claim',{});
  if(!job){console.log('No queued customer checks.');return}
  if(!job.id||!job.lease||job.rights_attested!==true)throw Error('Invalid job');
  console.log('Processing one private playlist check.');
  dir=await fsp.mkdtemp(path.join(os.tmpdir(),'orbit-checker-'));await fsp.chmod(dir,0o700);
  await fsp.mkdir(path.join(dir,'validation'),{mode:0o700});
  await fsp.writeFile(path.join(dir,'validation','intake.json'),JSON.stringify({source_kind:job.source_kind,source_input:job.source_input,rights_attested:true}),{mode:0o600});
  await fsp.writeFile(path.join(dir,'audit-control.mp4'),Buffer.from(await fsp.readFile(path.join(root,'scripts','audit-control.mp4.b64'),'utf8'),'base64'),{mode:0o600});
  try{
   await run('playlist-validation.cjs','prepare',dir,{ORBIT_PERSONAL_CHECK:'1'},15*60*1000);
   const snapshot=JSON.parse(await fsp.readFile(path.join(dir,'audit-snapshot.json'),'utf8'));
   if(!snapshot.rawSources)throw Error('No compatible sources');
   await run('channel-audit.cjs','audit',dir,{SHARDS:'1',SHARD:'0'},165*60*1000);
   const audit=JSON.parse(await fsp.readFile(path.join(dir,'audit-result-0.json'),'utf8'));
   const {report,rows}=result(snapshot,audit);
   const done=await rpc('orbit_checker_finish',{p_job:job.id,p_lease:job.lease,p_report:report,p_results:rows,p_failed:false});
   if(!done?.accepted)throw Error('Worker lease rejected');
   console.log('Private playlist check completed.');
  }catch{
   const refunded=await rpc('orbit_checker_finish',{p_job:job.id,p_lease:job.lease,p_report:{message:'The playlist could not be validated. Use an accessible public M3U with 1–500 compatible unique sources. Your credit was refunded.'},p_results:[],p_failed:true});
   if(!refunded?.accepted)throw Error('Unable to finalize job');
   console.log('Check could not complete; credit refunded.');
  }
 }finally{if(dir)await fsp.rm(dir,{recursive:true,force:true})}
})().catch(()=>{console.error('Private checker worker stopped; database lease recovery handles unfinished jobs.');process.exitCode=1});
