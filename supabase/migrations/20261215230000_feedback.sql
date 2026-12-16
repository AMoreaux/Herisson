-- Private inbox. The last outing is stored locally, not in public.tracks
-- (which contains GPX imports). run_id is a correlation ID, not a credential.
create table public.feedback (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  user_id uuid default auth.uid() references auth.users(id) on delete set null,
  kind text not null check (kind in ('bug', 'improvement')),
  message text not null check (char_length(message) between 1 and 2000 and message ~ '[^[:space:]]'),
  screen text not null check (screen in ('monde', 'preparation', 'course', 'bilan')),
  run_id uuid
);

alter table public.feedback enable row level security;
revoke all on public.feedback from public, anon, authenticated;
grant insert (kind, message, screen, run_id) on public.feedback to anon, authenticated;
grant select on public.feedback to service_role;

create policy "Submit feedback with server-assigned identity" on public.feedback
  for insert to anon, authenticated
  with check (user_id is not distinct from (select auth.uid()));
