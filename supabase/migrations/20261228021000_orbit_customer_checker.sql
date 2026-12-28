-- OrbitView customer playlist checks. Apply after project reactivation and the admin migration.
-- All checker tables and RPCs are server-only; service credentials never go to a browser.
begin;
create table public.orbit_checker_guests (
 id uuid primary key,
 claimed_by uuid references auth.users(id) on delete cascade,
 created_at timestamptz not null default now()
);
create table public.orbit_checker_entitlements (
 user_id uuid primary key references auth.users(id) on delete cascade,
 paid_access boolean not null default false,
 remaining integer not null default 0 check (remaining between 0 and 100000),
 updated_at timestamptz not null default now()
);
create table public.orbit_checker_jobs (
 id uuid primary key,
 guest_id uuid references public.orbit_checker_guests(id) on delete cascade,
 user_id uuid references auth.users(id) on delete cascade,
 network_hash text not null check (network_hash ~ '^[a-f0-9]{64}$'),
 source_kind text not null check (source_kind in ('url','playlist_text')),
 source_input text not null check (octet_length(source_input) between 1 and 1048576),
 rights_attested boolean not null check (rights_attested),
 paid boolean not null default false,
 refunded boolean not null default false,
 status text not null default 'queued' check (status in ('queued','running','completed','failed')),
 report jsonb not null default '{}'::jsonb check (jsonb_typeof(report)='object' and octet_length(report::text)<=16384),
 results jsonb not null default '[]'::jsonb check (jsonb_typeof(results)='array' and octet_length(results::text)<=2097152),
 attempts integer not null default 0 check (attempts between 0 and 2),
 lease uuid,
 lease_until timestamptz,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 check (guest_id is not null or user_id is not null)
);
create index orbit_checker_jobs_user on public.orbit_checker_jobs(user_id,created_at desc);
create index orbit_checker_jobs_guest on public.orbit_checker_jobs(guest_id,created_at desc);
create index orbit_checker_jobs_network on public.orbit_checker_jobs(network_hash,created_at desc);
create index orbit_checker_jobs_queue on public.orbit_checker_jobs(status,created_at);
alter table public.orbit_checker_guests enable row level security;
alter table public.orbit_checker_entitlements enable row level security;
alter table public.orbit_checker_jobs enable row level security;
revoke all on public.orbit_checker_guests,public.orbit_checker_entitlements,public.orbit_checker_jobs from public,anon,authenticated;
grant select,insert,update,delete on public.orbit_checker_guests,public.orbit_checker_entitlements,public.orbit_checker_jobs to service_role;

-- Refund only infrastructure/invalid-input failures. Failed but completed playback tests consume a credit.
create function public.orbit_checker_reap() returns void language plpgsql security invoker set search_path='' as $$
declare j record;
begin
 perform pg_advisory_xact_lock(68421701);
 for j in select id,user_id,paid from public.orbit_checker_jobs
  where not refunded and ((status='queued' and created_at<now()-interval '24 hours') or (status='running' and lease_until<now() and attempts>=2))
  for update
 loop
  update public.orbit_checker_jobs set status='failed',refunded=true,lease=null,lease_until=null,updated_at=now(),
   report=jsonb_build_object('message','Validation worker unavailable; credit refunded.') where id=j.id;
  if j.paid then update public.orbit_checker_entitlements set remaining=least(remaining+1,100000),updated_at=now() where user_id=j.user_id; end if;
 end loop;
end $$;

create function public.orbit_checker_context(p_guest uuid,p_user uuid) returns jsonb language plpgsql security invoker set search_path='' as $$
declare owner_id uuid; used integer; paid_on boolean:=false; paid_left integer:=0; history jsonb; blocked boolean:=false;
begin
 perform pg_advisory_xact_lock(68421701);
 perform public.orbit_checker_reap();
 insert into public.orbit_checker_guests(id) values(p_guest) on conflict do nothing;
 select claimed_by into owner_id from public.orbit_checker_guests where id=p_guest;
 if p_user is not null then
  if owner_id is null then
   update public.orbit_checker_guests set claimed_by=p_user where id=p_guest;
   update public.orbit_checker_jobs set user_id=p_user where guest_id=p_guest and user_id is null;
  end if;
  select count(*) into used from public.orbit_checker_jobs where user_id=p_user and not paid and not refunded;
  select paid_access,remaining into paid_on,paid_left from public.orbit_checker_entitlements where user_id=p_user;
 else
  blocked:=owner_id is not null;
  select count(*) into used from public.orbit_checker_jobs where guest_id=p_guest and user_id is null and not paid and not refunded;
 end if;
 select coalesce(jsonb_agg(to_jsonb(q) order by q.created_at desc),'[]'::jsonb) into history from (
  select id,status,paid,refunded,report,created_at,updated_at from public.orbit_checker_jobs
  where (p_user is not null and user_id=p_user) or (p_user is null and not blocked and guest_id=p_guest and user_id is null)
  order by created_at desc limit 30
 ) q;
 return jsonb_build_object('signed_in',p_user is not null,'paid_access',coalesce(paid_on,false),
 'remaining',case when blocked then 0 when coalesce(paid_on,false) then coalesce(paid_left,0) else greatest(2-used,0) end,
 'claimed_guest',blocked,'jobs',history);
end $$;

create function public.orbit_checker_start(p_guest uuid,p_user uuid,p_network text,p_request uuid,p_kind text,p_input text,p_rights boolean) returns jsonb language plpgsql security invoker set search_path='' as $$
declare ctx jsonb; j public.orbit_checker_jobs%rowtype; use_paid boolean; waiting integer;
begin
 perform pg_advisory_xact_lock(68421701);
 ctx:=public.orbit_checker_context(p_guest,p_user);
 if p_network is null or p_network !~ '^[a-f0-9]{64}$' or p_rights is distinct from true or p_kind not in ('url','playlist_text') or p_input is null or octet_length(p_input) not between 1 and 1048576 then
  return jsonb_build_object('error','Invalid playlist submission.'); end if;
 select * into j from public.orbit_checker_jobs where id=p_request;
 if found then
  if (p_user is not null and j.user_id=p_user) or (p_user is null and j.user_id is null and j.guest_id=p_guest and not (ctx->>'claimed_guest')::boolean) then return jsonb_build_object('id',j.id,'status',j.status,'remaining',(ctx->>'remaining')::integer); end if;
  return jsonb_build_object('error','Invalid request identifier.');
 end if;
 if (ctx->>'remaining')::integer<=0 then return jsonb_build_object('error','No checks remaining. Sign in or upgrade to continue.','code','credits'); end if;
 if exists(select 1 from public.orbit_checker_jobs where status in ('queued','running') and ((p_user is not null and user_id=p_user) or (p_user is null and guest_id=p_guest and user_id is null))) then return jsonb_build_object('error','You already have a check in progress.','code','pending'); end if;
 select count(*) into waiting from public.orbit_checker_jobs where status in ('queued','running');
 if waiting>=20 then return jsonb_build_object('error','The validation queue is full. No credit was used.','code','capacity'); end if;
 use_paid:=coalesce((ctx->>'paid_access')::boolean,false);
 if not use_paid then
  -- Guest cookies are not strong identities. A privacy-preserving, daily network limit prevents simple cookie resets.
  if (select count(*) from public.orbit_checker_jobs where network_hash=p_network and created_at>=now()-interval '24 hours' and not paid and not refunded)>=2
     or (select count(*) from public.orbit_checker_jobs where network_hash=p_network and created_at>=now()-interval '24 hours' and not paid)>=6 then
   return jsonb_build_object('error','The free-check limit for this network has been reached. No credit was used.','code','network_limit');
  end if;
 else
  update public.orbit_checker_entitlements set remaining=remaining-1,updated_at=now() where user_id=p_user and paid_access and remaining>0;
  if not found then return jsonb_build_object('error','No paid checks remaining.','code','credits');end if;
 end if;
 insert into public.orbit_checker_jobs(id,guest_id,user_id,network_hash,source_kind,source_input,rights_attested,paid)
 values(p_request,case when p_user is null then p_guest else null end,p_user,p_network,p_kind,p_input,true,use_paid);
 return jsonb_build_object('id',p_request,'status','queued','remaining',(ctx->>'remaining')::integer-1);
end $$;

create function public.orbit_checker_read(p_guest uuid,p_user uuid,p_job uuid,p_export boolean default false) returns jsonb language plpgsql security invoker set search_path='' as $$
declare j public.orbit_checker_jobs%rowtype; ctx jsonb; safe_results jsonb;
begin
 ctx:=public.orbit_checker_context(p_guest,p_user);
 select * into j from public.orbit_checker_jobs where id=p_job and ((p_user is not null and user_id=p_user) or (p_user is null and user_id is null and guest_id=p_guest and not (ctx->>'claimed_guest')::boolean));
 if not found then return jsonb_build_object('error','Check not found.','code','not_found'); end if;
 if p_export and (p_user is null or not (ctx->>'paid_access')::boolean) then return jsonb_build_object('error','Downloading results requires an active paid account.','code','paid_required'); end if;
 if p_export and j.status<>'completed' then return jsonb_build_object('error','Results are not complete.');end if;
 if p_export then safe_results:=j.results;
 else select coalesce(jsonb_agg(x-'url'),'[]'::jsonb) into safe_results from jsonb_array_elements(j.results) x; end if;
 return jsonb_build_object('id',j.id,'status',j.status,'report',j.report,'results',safe_results,'refunded',j.refunded,'created_at',j.created_at);
end $$;

create function public.orbit_checker_save(p_guest uuid,p_user uuid,p_job uuid,p_key text) returns jsonb language plpgsql security invoker set search_path='' as $$
declare j public.orbit_checker_jobs%rowtype; src jsonb; item_id text;
begin
 if p_user is null then return jsonb_build_object('error','Sign in to add channels to your personal guide.','code','signin_required');end if;
 perform public.orbit_checker_context(p_guest,p_user);
 select * into j from public.orbit_checker_jobs where id=p_job and user_id=p_user and status='completed';
 if not found then return jsonb_build_object('error','Completed check not found.','code','not_found');end if;
 select x into src from jsonb_array_elements(j.results) x where x->>'key'=p_key and x->>'status'='played' limit 1;
 if src is null or p_key !~ '^[a-f0-9]{64}$' or coalesce(src->>'url','') !~ '^https://[^[:space:]]+$' then return jsonb_build_object('error','Only verified playable streams can be saved.');end if;
 item_id:='personal:'||p_key;
 insert into public.saved_items(user_id,kind,item_key,payload) values(p_user,'channel',item_id,
 jsonb_build_object('id',item_id,'name',left(coalesce(src->>'name','Personal channel'),160),'group',left(coalesce(src->>'group','Personal'),160),'country',left(coalesce(src->>'country',''),12),'personal',true,'personalSource',src->>'url'))
 on conflict(user_id,kind,item_key) do update set payload=excluded.payload;
 return jsonb_build_object('saved',true,'id',item_id);
end $$;

create function public.orbit_checker_claim() returns jsonb language plpgsql security invoker set search_path='' as $$
declare j public.orbit_checker_jobs%rowtype;
begin
 perform pg_advisory_xact_lock(68421701);
 perform public.orbit_checker_reap();
 select * into j from public.orbit_checker_jobs where status='queued' or (status='running' and lease_until<now() and attempts<2) order by created_at limit 1 for update skip locked;
 if not found then return null;end if;
 update public.orbit_checker_jobs set status='running',attempts=attempts+1,lease=gen_random_uuid(),lease_until=now()+interval '4 hours',updated_at=now() where id=j.id returning * into j;
 return jsonb_build_object('id',j.id,'lease',j.lease,'source_kind',j.source_kind,'source_input',j.source_input,'rights_attested',j.rights_attested);
end $$;

create function public.orbit_checker_finish(p_job uuid,p_lease uuid,p_report jsonb,p_results jsonb,p_failed boolean) returns jsonb language plpgsql security invoker set search_path='' as $$
declare j public.orbit_checker_jobs%rowtype;
begin
 perform pg_advisory_xact_lock(68421701);
 select * into j from public.orbit_checker_jobs where id=p_job and status='running' and lease=p_lease for update;
 if not found then return jsonb_build_object('error','Stale worker lease.');end if;
 if p_failed then
  if j.paid and not j.refunded then update public.orbit_checker_entitlements set remaining=least(remaining+1,100000),updated_at=now() where user_id=j.user_id;end if;
  update public.orbit_checker_jobs set status='failed',refunded=true,report=p_report,results='[]',lease=null,lease_until=null,updated_at=now() where id=j.id;
 else
  update public.orbit_checker_jobs set status='completed',report=p_report,results=p_results,lease=null,lease_until=null,updated_at=now() where id=j.id;
 end if;
 return jsonb_build_object('accepted',true);
end $$;

create function public.orbit_checker_admin_summary() returns jsonb language sql security invoker set search_path='' as $$
select jsonb_build_object(
 'checks',count(*),'queued',count(*) filter(where status='queued'),'running',count(*) filter(where status='running'),
 'completed',count(*) filter(where status='completed'),'refunded',count(*) filter(where refunded),
 'guest_checks',count(*) filter(where guest_id is not null),'paid_checks',count(*) filter(where paid and not refunded),
 'paid_accounts',(select count(*) from public.orbit_checker_entitlements where paid_access),
 'paid_credits_remaining',(select coalesce(sum(remaining),0) from public.orbit_checker_entitlements where paid_access)
 ) from public.orbit_checker_jobs;
$$;
-- PostgreSQL grants EXECUTE to PUBLIC by default: explicitly revoke it.
revoke execute on function public.orbit_checker_reap(),public.orbit_checker_context(uuid,uuid),
 public.orbit_checker_start(uuid,uuid,text,uuid,text,text,boolean),public.orbit_checker_read(uuid,uuid,uuid,boolean),
 public.orbit_checker_save(uuid,uuid,uuid,text),public.orbit_checker_claim(),public.orbit_checker_finish(uuid,uuid,jsonb,jsonb,boolean),
 public.orbit_checker_admin_summary() from public,anon,authenticated;
grant execute on function public.orbit_checker_reap(),public.orbit_checker_context(uuid,uuid),
 public.orbit_checker_start(uuid,uuid,text,uuid,text,text,boolean),public.orbit_checker_read(uuid,uuid,uuid,boolean),
 public.orbit_checker_save(uuid,uuid,uuid,text),public.orbit_checker_claim(),public.orbit_checker_finish(uuid,uuid,jsonb,jsonb,boolean),
 public.orbit_checker_admin_summary() to service_role;
-- Server-only payment event ledger: the operator or a future verified webhook may grant exactly 20 credits once per event.
create table public.orbit_checker_credit_grants (
 event_id text primary key check (length(event_id) between 1 and 200),
 user_id uuid not null references auth.users(id) on delete cascade,
 credits integer not null default 20 check (credits=20),
 created_at timestamptz not null default now()
);
alter table public.orbit_checker_credit_grants enable row level security;
revoke all on public.orbit_checker_credit_grants from public,anon,authenticated;
grant select,insert on public.orbit_checker_credit_grants to service_role;
grant select on public.orbit_admins to service_role;
grant select,insert,update on public.saved_items to service_role;
create function public.orbit_checker_grant_pack(p_user uuid,p_event text) returns jsonb language plpgsql security invoker set search_path='' as $
declare new_event text; left_count integer;
begin
 perform pg_advisory_xact_lock(68421701);
 if p_user is null or p_event is null or length(p_event) not between 1 and 200 then return jsonb_build_object('error','Invalid verified payment event.');end if;
 insert into public.orbit_checker_credit_grants(event_id,user_id) values(p_event,p_user) on conflict do nothing returning event_id into new_event;
 if new_event is null then
  if not exists(select 1 from public.orbit_checker_credit_grants where event_id=p_event and user_id=p_user) then return jsonb_build_object('error','Payment event already belongs to another account.');end if;
  return jsonb_build_object('granted',false,'duplicate',true);
 end if;
 insert into public.orbit_checker_entitlements(user_id,paid_access,remaining) values(p_user,true,20)
 on conflict(user_id) do update set paid_access=true,remaining=public.orbit_checker_entitlements.remaining+20,updated_at=now() returning remaining into left_count;
 return jsonb_build_object('granted',true,'remaining',left_count);
end $;
revoke execute on function public.orbit_checker_grant_pack(uuid,text) from public,anon,authenticated;
grant execute on function public.orbit_checker_grant_pack(uuid,text) to service_role;
commit;
-- Paid access is granted only by the operator or a future verified payment webhook.
-- Do not let customers write their own entitlement records. Price, billing cadence, and payment provider are not yet configured.
