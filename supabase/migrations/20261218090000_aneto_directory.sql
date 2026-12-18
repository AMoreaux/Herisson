-- Keep gallery reads independent of the size of replay traces and private plans.
begin;
create table aneto_private.directory(
  id text primary key references aneto_private.rooms(id) on delete cascade,
  summary jsonb not null
);
alter table aneto_private.directory enable row level security;
revoke all on aneto_private.directory from public, anon, authenticated;

create function aneto_private.race_summary(room jsonb)
returns jsonb language sql immutable set search_path = '' as $$
  select jsonb_build_object(
    'route', coalesce(room->>'route','aneto'),
    'mode', room->>'mode',
    'start', (room->>'start')::bigint,
    'entrants', count(*),
    'finished', count(*) >= 2 and bool_and(coalesce(p->'state'->>'status','running') <> 'running'),
    'replay', count(*) >= 2 and bool_and(p->'state'->'trace'->0 is not null)
  ) from jsonb_array_elements(room->'players') as p
$$;

create function aneto_private.refresh_directory()
returns trigger language plpgsql set search_path = '' as $$
begin
  insert into aneto_private.directory as d(id,summary)
    values(new.id,aneto_private.race_summary(new.room))
    on conflict(id) do update set summary=excluded.summary
      where d.summary is distinct from excluded.summary;
  return new;
end $$;
create trigger aneto_directory after insert or update of room on aneto_private.rooms
  for each row execute function aneto_private.refresh_directory();

insert into aneto_private.directory(id,summary)
  select id,aneto_private.race_summary(room) from aneto_private.rooms where expires>now();

create function public.aneto_directory()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  supplied text := current_setting('request.headers',true)::jsonb->>'x-aneto-secret';
begin
  if supplied is null or not exists(
    select 1 from aneto_private.config where digest=encode(sha256(convert_to(supplied,'UTF8')),'hex')
  ) then raise insufficient_privilege using message='Access denied'; end if;
  return (
    select coalesce(jsonb_agg(d.summary || jsonb_build_object('id',d.id) order by d.id),'[]'::jsonb)
      from aneto_private.directory d join aneto_private.rooms r using(id)
      where r.expires>now()
  );
end $$;
revoke all on function public.aneto_directory() from public,anon,authenticated;
grant execute on function public.aneto_directory() to anon;
commit;
