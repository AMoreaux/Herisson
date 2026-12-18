begin;

create or replace function aneto_private.race_summary(room jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object(
    'route', coalesce(room->>'route','aneto'),
    'mode', room->>'mode',
    'start', (room->>'start')::bigint,
    'timeScale', coalesce((room->>'timeScale')::integer,1),
    'entrants', count(*),
    'finished', count(*) >= 2 and bool_and(coalesce(p->'state'->>'status','running') <> 'running'),
    'replay', count(*) >= 2 and bool_and(p->'state'->'trace'->0 is not null)
  ) from jsonb_array_elements(room->'players') as p
$$;

update aneto_private.directory d
  set summary=aneto_private.race_summary(r.room)
  from aneto_private.rooms r where r.id=d.id and not (d.summary ? 'timeScale');

-- Align the next existing push claim with the start, then allow an accelerated
-- race to notify on alternate simulation ticks. Leave normal races unchanged.
create function aneto_private.accelerated_alerts()
returns trigger language plpgsql set search_path = '' as $$
declare
  departure timestamptz;
begin
  select to_timestamp((summary->>'start')::bigint / 1000.0) into departure
    from aneto_private.directory where id=new.id and (summary->>'timeScale')::integer > 1;
  if found then
    new.due := least(new.due, greatest(departure, now() + interval '10 seconds'));
  end if;
  return new;
end $$;
revoke all on function aneto_private.accelerated_alerts() from public, anon, authenticated;
create trigger aneto_accelerated_alerts before update of due on aneto_private.follows
  for each row when (new.due > old.due) execute function aneto_private.accelerated_alerts();

commit;
