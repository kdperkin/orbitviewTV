-- Install only in OrbitView TV project after it is reactivated.
begin;
create table if not exists public.orbit_admins (
 user_id uuid primary key references auth.users(id) on delete cascade,
 created_at timestamptz not null default now()
);
alter table public.orbit_admins enable row level security;
revoke all on public.orbit_admins from public, anon, authenticated;
grant select on public.orbit_admins to authenticated;
create policy "admin can see own membership" on public.orbit_admins for select to authenticated using ((select auth.uid())=user_id);
create table if not exists public.orbit_validation_jobs (
 id uuid primary key default gen_random_uuid(),
 submitted_by uuid not null default auth.uid() references auth.users(id) on delete cascade,
 label text not null check (length(label) between 1 and 120),
 source_kind text not null check (source_kind in ('urls','playlist_text')),
 source_input text not null check (octet_length(source_input) between 1 and 1048576),
 rights_attested boolean not null check (rights_attested),
 status text not null default 'queued' check (status in ('queued','scanning','testing','review','publish_requested','published','failed')),
 report jsonb not null default '{}'::jsonb check (jsonb_typeof(report)='object' and octet_length(report::text)<=65536),
 workflow_url text,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
alter table public.orbit_validation_jobs enable row level security;
revoke all on public.orbit_validation_jobs from public, anon, authenticated;
grant select on public.orbit_validation_jobs to authenticated;
grant insert(label,source_kind,source_input,rights_attested) on public.orbit_validation_jobs to authenticated;
grant update(status) on public.orbit_validation_jobs to authenticated;
create policy "admin read own jobs" on public.orbit_validation_jobs for select to authenticated using (
 submitted_by=(select auth.uid()) and exists (select 1 from public.orbit_admins a where a.user_id=(select auth.uid()))
);
create policy "admin submit own queued job" on public.orbit_validation_jobs for insert to authenticated with check (
 submitted_by=(select auth.uid()) and status='queued' and rights_attested and exists (select 1 from public.orbit_admins a where a.user_id=(select auth.uid()))
);
create policy "admin request publish from review" on public.orbit_validation_jobs for update to authenticated using (
 submitted_by=(select auth.uid()) and status='review' and exists (select 1 from public.orbit_admins a where a.user_id=(select auth.uid()))
) with check (
 submitted_by=(select auth.uid()) and status='publish_requested' and rights_attested and exists (select 1 from public.orbit_admins a where a.user_id=(select auth.uid()))
);
commit;
-- Bootstrap only a verified owner UUID selected by the operator:
-- insert into public.orbit_admins(user_id) values ('<confirmed-owner-uuid>');
-- No account is automatically promoted. Authenticated customers cannot grant themselves membership.
