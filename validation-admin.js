(() => {
'use strict';
const $=id=>document.getElementById(id);
const status=(id,msg,error=false)=>{$(id).textContent=msg;$(id).classList.toggle('error',error)};
let client,admin=null,generation=0,refreshing=false;
function locked(msg){admin=null;generation++;$('workspace').hidden=true;$('auth').hidden=false;$('jobs').replaceChildren();status('authStatus',msg,true)}
function safeWorkflow(raw){try{const u=new URL(raw);return u.protocol==='https:'&&u.hostname==='github.com'&&/^\/kdperkin\/orbitviewTV\/actions\/runs\/\d+\/?$/.test(u.pathname)?u.href:null}catch{return null}}
async function authorize(session){
 const seq=++generation;admin=null;$('workspace').hidden=true;$('jobs').replaceChildren();
 if(!session?.user){$('auth').hidden=false;status('authStatus','Sign in with an assigned administrator account.');return}
 try{
 const {data,error}=await client.from('orbit_admins').select('user_id').eq('user_id',session.user.id).maybeSingle();
 if(seq!==generation)return;if(error)throw error;
 if(!data){locked('This account does not have administrator access. Ask the project owner to assign access.');return}
 admin=session.user;$('identity').textContent='Administrator';$('auth').hidden=true;$('workspace').hidden=false;await load();
 }catch(e){if(seq===generation)locked('Administrator verification unavailable. Check that the OrbitView database is active and the admin migration is installed.')}
}
async function loadCustomerStats(){
 if(!admin)return;const seq=generation;
 try{
  const {data,error}=await client.auth.getSession();if(error||!data.session)throw Error();
  const r=await fetch('/api/checker?action=admin',{headers:{Authorization:'Bearer '+data.session.access_token},cache:'no-store'});
  if(!r.ok)throw Error();const d=await r.json();if(seq!==generation)return;
  const grid=$('customerStats');grid.replaceChildren();
  for(const [k,label] of [['checks','Customer checks'],['queued','Queued'],['running','Running'],['completed','Completed'],['refunded','Refunded'],['guest_checks','Guest checks'],['paid_checks','Paid checks'],['paid_accounts','Paid accounts'],['paid_credits_remaining','Paid credits remaining']]){
   const card=document.createElement('div');card.className='stat';const small=document.createElement('small');small.textContent=label;const b=document.createElement('b');b.textContent=Number.isFinite(d[k])?String(d[k]):'—';card.append(small,b);grid.append(card);
  }status('customerStatus','Customer usage verified from the private database.');
 }catch{if(seq===generation)status('customerStatus','Customer credit and queue service is not activated or is unavailable.',true)}
}
async function load(){
 void loadCustomerStats();
 if(!admin||refreshing)return;refreshing=true;const seq=generation;
 try{
 const {data,error}=await client.from('orbit_validation_jobs').select('id,label,status,report,workflow_url,created_at').order('created_at',{ascending:false}).limit(100);
 if(error)throw error;if(seq!==generation)return;
 $('total').textContent=data.length;$('pending').textContent=data.filter(x=>['queued','scanning','testing','publish_requested'].includes(x.status)).length;$('review').textContent=data.filter(x=>x.status==='review').length;$('published').textContent=data.filter(x=>x.status==='published').length;
 $('jobs').replaceChildren();
 if(!data.length){const p=document.createElement('p');p.textContent='No validation batches submitted.';$('jobs').append(p)}
 for(const j of data){const item=document.createElement('article');item.className='job';const h=document.createElement('h3');h.textContent=j.label;const badge=document.createElement('span');badge.className='pill';badge.textContent=j.status.replaceAll('_',' ');h.append(badge);item.append(h);const p=document.createElement('p');p.textContent=new Date(j.created_at).toLocaleString();item.append(p);
 const report=j.report||{};const keys=['discovered','duplicates','skipped','tested','played','failed','inconclusive','published'];const counts=keys.filter(k=>Number.isFinite(report[k])).map(k=>k+': '+report[k].toLocaleString());if(counts.length){const n=document.createElement('p');n.textContent=counts.join(' · ');item.append(n)}if(typeof report.message==='string'){const n=document.createElement('p');n.textContent=report.message.slice(0,1000);item.append(n)}
 const actions=document.createElement('div');actions.className='actions';const url=safeWorkflow(j.workflow_url);if(url){const a=document.createElement('a');a.href=url;a.target='_blank';a.rel='noopener noreferrer';a.className='btn';a.textContent='View audit evidence';actions.append(a)}
 if(j.status==='review'&&Number(report.played)>0){const b=document.createElement('button');b.type='button';b.className='primary';b.textContent='Request publish';b.onclick=async()=>{if(!admin||!confirm('Request publication of only validated and authorized streams from this batch?'))return;b.disabled=true;try{const {data,error}=await client.from('orbit_validation_jobs').update({status:'publish_requested'}).eq('id',j.id).eq('status','review').select('id');if(error)throw error;if(!data?.length)throw Error('Request not accepted');status('jobStatus','Publication requested. Live catalog changes require the authorized worker.');await load()}catch{status('jobStatus','Could not request publication. Refresh and retry.',true)}finally{b.disabled=false}};actions.append(b)}
 item.append(actions);$('jobs').append(item)}
 }catch{if(seq===generation)status('jobStatus','Could not read the validation queue. Administrator access or database availability may have changed.',true)}finally{refreshing=false}
}
$('kind').onchange=()=>{$('fileBox').hidden=$('kind').value!=='playlist_text';$('source').placeholder=$('kind').value==='playlist_text'?'#EXTM3U…':'One public repository or playlist URL per line';$('source').value='';$('file').value=''};
$('file').onchange=async()=>{const f=$('file').files[0];if(!f)return;if(f.size>1048576){status('jobStatus','Playlist exceeds the 1 MiB limit.',true);$('file').value='';return}try{$('source').value=await f.text();status('jobStatus','Playlist loaded. Review before submission.')}catch{status('jobStatus','Unable to read the selected file.',true)}};
$('submission').onsubmit=async e=>{e.preventDefault();if(!admin)return;const input=$('source').value.trim(),kind=$('kind').value,label=$('label').value.trim();if(!label||!input||!$('rights').checked||new TextEncoder().encode(input).length>1048576){status('jobStatus','Complete all fields and confirm distribution permission.',true);return}
 if(kind==='urls'){const urls=input.split(/\r?\n/).map(s=>s.trim()).filter(Boolean);if(urls.length>25||urls.some(s=>{try{const u=new URL(s);return u.protocol!=='https:'||u.username||u.password||u.port||u.search||u.hash}catch{return true}})){status('jobStatus','Submit up to 25 public HTTPS URLs without credentials, queries or fragments.',true);return}}
 else if(!input.startsWith('#EXTM3U')){status('jobStatus','An uploaded playlist must start with #EXTM3U.',true);return}
 $('submitBtn').disabled=true;try{const {data,error}=await client.from('orbit_validation_jobs').insert({label,source_kind:kind,source_input:input,rights_attested:true}).select('id').single();if(error||!data)throw error||Error('No job');$('submission').reset();$('fileBox').hidden=true;status('jobStatus','Validation request saved. The worker must run before any channels can be published.');await load()}catch{status('jobStatus','Unable to queue this submission. Check administrator access and database status.',true)}finally{$('submitBtn').disabled=false}};
$('reload').onclick=load;$('logout').onclick=async()=>{if(client)await client.auth.signOut();locked('Signed out.')};
$('login').onsubmit=async e=>{e.preventDefault();if(!client)return;const b=$('loginBtn');b.disabled=true;status('authStatus','Signing in…');try{const {data,error}=await client.auth.signInWithPassword({email:$('email').value.trim(),password:$('password').value});if(error)throw error;$('password').value='';await authorize(data.session)}catch(err){locked(err?.code==='email_not_confirmed'?'This account still requires confirmation in Supabase.': 'Sign-in unsuccessful. Check your credentials and whether the OrbitView Supabase project is active.')}finally{b.disabled=false}};
if(!window.supabase){locked('Authentication library unavailable. Refresh or check the database setup.');$('loginBtn').disabled=true;return}
client=window.supabase.createClient('https://rvzomzpwgjdkavuslpjh.supabase.co','sb_publishable_1EAERVoao6Y7WFoBOOdvQw_7HXX9ph6',{auth:{storageKey:'orbitview-admin-session'}});
client.auth.onAuthStateChange((event,session)=>{if(event==='SIGNED_OUT')locked('Signed out.');else if(event==='TOKEN_REFRESHED')setTimeout(()=>authorize(session),0)});
client.auth.getSession().then(({data,error})=>{if(error)locked('Account service unavailable.');else authorize(data.session)}).catch(()=>locked('Account service unavailable.'));
})();