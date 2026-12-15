-- Only the Edge Function may access encrypted OAuth grants. No client policy.
begin;
create table if not exists public.strava_connections (
  user_id uuid primary key references auth.users(id) on delete cascade,
  link_id uuid not null default gen_random_uuid(),
  sealed text not null,
  connected_at timestamptz not null default now(),
  last_read_at timestamptz,
  busy_until timestamptz not null default 'epoch',
  revision uuid not null default gen_random_uuid()
);
alter table public.strava_connections enable row level security;
revoke all on public.strava_connections from public, anon, authenticated;
grant select,insert,update,delete on public.strava_connections to service_role;

-- Only the selected field names and a link identifier, no token or activity.
alter table public.profil_physio add column if not exists strava_sync jsonb;
alter table public.profil_physio drop constraint if exists profil_physio_source_check;
alter table public.profil_physio add constraint profil_physio_source_check
  check (source in ('manuel', 'coros', 'strava'));

-- Deleting a profile (withdrawal of health consent) unlinks Strava atomically.
create or replace function public.strava_detach_profile()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  delete from public.strava_connections where user_id = old.user_id;
  return old;
end;
$$;
revoke all on function public.strava_detach_profile() from public, anon, authenticated;
drop trigger if exists strava_detach on public.profil_physio;
create trigger strava_detach after delete on public.profil_physio
  for each row execute function public.strava_detach_profile();
commit;
