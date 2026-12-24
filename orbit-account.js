(() => {
  'use strict';
  if (!window.supabase) return;
  const client = window.supabase.createClient('https://rvzomzpwgjdkavuslpjh.supabase.co','sb_publishable_1EAERVoao6Y7WFoBOOdvQw_7HXX9ph6');
  let user=null, rows=[], loaded=false, error='', epoch=0, pending=0, recovery=false;
  const listeners=new Set();
  function emit(){for(const fn of listeners){try{fn()}catch(e){console.error(e)}}}
  function key(kind,p){return kind==='creator'?JSON.stringify([String(p.platform||''),String(p.id||'')]):String(p.id||'')}
  function compact(kind,p){const names=kind==='channel'?['id','name','number','group','country','logo']:kind==='creator'?['id','name','platform','type','creator','description','thumbnail','officialUrl','url','published']:['id','name','kind','type','poster','thumbnail','year','description','details','external','playable','sources','genres','rating','imdbRating'];const out={};for(const n of names){if(p[n]!==undefined&&typeof p[n]!=='function')out[n]=p[n]}return out}
  async function refresh(){if(!user)return;const e=epoch,u=user.id;if(pending)return;const res=await client.from('saved_items').select('kind,item_key,payload,created_at').eq('user_id',u).order('created_at',{ascending:false});if(e!==epoch||pending)return;loaded=true;error=res.error?.message||'';if(!res.error)rows=res.data||[];emit()}
  function change(session,event){const next=session?.user||null;if(event==='PASSWORD_RECOVERY')recovery=true;if(next?.id!==user?.id||!loaded){epoch++;rows=[];loaded=false;error='';user=next;emit();if(next)refresh();else{loaded=true;emit()}}else{user=next;emit()}}
  async function set(kind,p,on){if(!user||!loaded||error)throw Error(error||'Account library is not ready.');const u=user.id,e=epoch,k=key(kind,p);if(!k||k.length>512)throw Error('Invalid library item');pending++;try{let res;if(on){const row={user_id:u,kind,item_key:k,payload:compact(kind,p)};res=await client.from('saved_items').upsert(row,{onConflict:'user_id,kind,item_key'}).select('kind,item_key,payload,created_at').single()}else res=await client.from('saved_items').delete().eq('user_id',u).eq('kind',kind).eq('item_key',k);if(res.error)throw Error(res.error.message);if(e===epoch){rows=rows.filter(x=>!(x.kind===kind&&x.item_key===k));if(on)rows.unshift(res.data);emit()}}finally{pending--}}
  const api={client,get user(){return user},get loaded(){return loaded},get error(){return error},get recovery(){return recovery},finishRecovery(){recovery=false;emit()},get rows(){return rows.slice()},getItems(k){return rows.filter(x=>!k||x.kind===k).map(x=>x.payload)},key,set,refresh,subscribe(fn){listeners.add(fn);fn();return()=>listeners.delete(fn)}};
  window.OrbitAccount=api;
  client.auth.onAuthStateChange((event,session)=>{setTimeout(()=>change(session,event),0)});
  window.addEventListener('focus',()=>{if(user)refresh()});
})();