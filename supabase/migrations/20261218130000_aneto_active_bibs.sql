-- The protected server RPC gets race-scoped owner hashes. No extra reads
-- of plans, frames or replay traces are needed to identify a running bib.
begin;
lock table aneto_private.rooms in share row exclusive mode;

create or replace function aneto_private.race_summary(room jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object(
    'route', coalesce(room->>'route','aneto'),
    'mode', room->>'mode',
    'start', (room->>'start')::bigint,
    'timeScale', coalesce((room->>'timeScale')::integer,1),
    'entrants', count(*),
    'activeOwners', coalesce(jsonb_agg(p->>'owner') filter (
      where coalesce(p->'state'->>'status','running') = 'running'
    ), '[]'::jsonb),
    'finished', count(*) >= 2 and bool_and(coalesce(p->'state'->>'status','running') <> 'running'),
    'replay', count(*) >= 2 and bool_and(p->'state'->'trace'->0 is not null)
  ) from jsonb_array_elements(room->'players') as p
$$;

-- Include existing registrations even if no runner has acted since deployment.
update aneto_private.directory d
  set summary = aneto_private.race_summary(r.room)
  from aneto_private.rooms r
  where r.id = d.id and r.expires > now() and not (r.room ? 'closed');
commit;
