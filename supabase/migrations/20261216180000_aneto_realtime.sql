-- One replaceable frame per active race. The immutable inputs, decisions
-- and final results remain authoritative in rooms.
begin;
create table aneto_private.live (
  id text primary key references aneto_private.rooms(id) on delete cascade,
  due timestamptz not null,
  frame jsonb
);
create index on aneto_private.live(due);
alter table aneto_private.live enable row level security;
revoke all on aneto_private.live from public, anon, authenticated;

-- Includes races created by a previous version during the rollout.
create function aneto_private.enqueue() returns trigger
language plpgsql set search_path='' as $$
begin
  insert into aneto_private.live(id,due)
    values(new.id,to_timestamp((new.room->>'start')::bigint / 1000.0));
  return new;
end $$;
revoke all on function aneto_private.enqueue() from public, anon, authenticated;
create trigger aneto_enqueue after insert on aneto_private.rooms
  for each row execute function aneto_private.enqueue();
insert into aneto_private.live(id,due)
  select id,to_timestamp((room->>'start')::bigint / 1000.0)
  from aneto_private.rooms where expires>now() and exists (
    select from jsonb_array_elements(room->'players') p where not (p ? 'state')
  );

-- Spectators need an invitation link. Personal topics also require the
-- exact same room-scoped owner digest used by the authenticated HTTP API.
create policy "aneto receive" on realtime.messages for select to authenticated
using (
  extension='broadcast' and topic=(select realtime.topic())
  and (select auth.uid()) is not null
  and coalesce((select auth.jwt()->>'is_anonymous'),'false')='false'
  and (
    topic ~ '^aneto:[0-9a-f]{32}$'
    or (topic ~ '^aneto:[0-9a-f]{32}:[0-9a-f]{64}$'
      and split_part(topic,':',3)=encode(sha256(convert_to(
        split_part(topic,':',2)||':'||(select auth.uid())::text,'UTF8')),'hex'))
  )
);
create policy "aneto server sends" on realtime.messages as restrictive
  for insert to anon,authenticated with check (topic not like 'aneto:%');

create function aneto_private.publish(f jsonb) returns void
language plpgsql set search_path='' as $$
declare
  shared jsonb := f->'shared';
  race text := shared->>'id';
  channel text := 'aneto:'||race;
  item record;
  done boolean := shared->>'phase' in ('finished','cancelled');
begin
  -- Same lock order as a player write. Discard a delayed batch if anyone
  -- changed the journal or a later simulation already won.
  perform 1 from aneto_private.rooms where id=race and expires>now()
    and version=(shared->>'version')::integer for update;
  if not found then return; end if;
  if done then
    delete from aneto_private.live where id=race;
    -- The authenticated HTTP response carries the replay just once.
    shared := jsonb_build_object('id',race,'refresh',true);
  else
    update aneto_private.live set frame=f,
      due=case when shared->>'phase'='waiting'
        then to_timestamp((shared->>'start')::bigint/1000.0)
        else to_timestamp((shared->>'now')::bigint/1000.0)+interval '4 seconds' end
      where id=race and (frame is null
        or (frame->'shared'->>'version')::integer < (shared->>'version')::integer
        or (frame->'shared'->>'now')::bigint < (shared->>'now')::bigint);
    if not found then return; end if;
  end if;
  -- Broadcast failure must never roll back a decision. The HTTP watchdog
  -- reads the same versioned frame when the socket is unavailable.
  begin
    perform realtime.send(shared,'frame',channel,true);
    for item in select * from jsonb_each(f->'personal') loop
      perform realtime.send(case when done then shared else shared||item.value end,
        'frame',channel||':'||item.key,true);
    end loop;
  exception when others then
    raise warning 'Aneto broadcast unavailable (%)',sqlstate;
  end;
end $$;
revoke all on function aneto_private.publish(jsonb) from public, anon, authenticated;

create function public.aneto_live(op text,payload jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  result jsonb;
  f jsonb;
  supplied text := current_setting('request.headers',true)::jsonb->>'x-aneto-secret';
begin
  if supplied is null or not exists (
    select 1 from aneto_private.config where digest=encode(sha256(convert_to(supplied,'UTF8')),'hex')
  ) then raise insufficient_privilege using message='Access denied'; end if;
  case op
    when 'live_load' then
      select jsonb_build_object('room',r.room,'version',r.version,
        'frame',case when (payload->>'read')::boolean then l.frame end)
        into result from aneto_private.rooms r left join aneto_private.live l using(id)
        where r.id=payload->>'id' and r.expires>now();
    when 'live_save' then
      result := public.aneto_exchange('save',payload);
      if result='true'::jsonb then perform aneto_private.publish(payload->'frame'); end if;
    when 'live_claim' then
      with batch as (
        select id from aneto_private.live where due<=now() order by due,id
          limit 16 for update skip locked
      ), taken as (
        update aneto_private.live l set due=now()+interval '25 seconds'
          from batch b where l.id=b.id returning l.id
      )
      select coalesce(jsonb_agg(jsonb_build_object('room',r.room,'version',r.version)),'[]')
        into result from taken join aneto_private.rooms r using(id) where r.expires>now();
    when 'live_publish' then
      for f in select value from jsonb_array_elements(payload->'frames') order by value->'shared'->>'id' loop
        perform aneto_private.publish(f);
      end loop;
      result := 'true';
    else raise invalid_parameter_value;
  end case;
  return result;
end $$;
revoke all on function public.aneto_live(text,jsonb) from public,anon,authenticated;
grant execute on function public.aneto_live(text,jsonb) to anon;

create function aneto_private.simulate() returns void language plpgsql set search_path='' as $$
declare
  batches integer;
begin
  select (count(*)+15)/16 into batches from (
    select 1 from aneto_private.live where due<=now() limit 256
  ) active;
  for i in 1..batches loop
    perform net.http_post(
      url:='https://pyrenees-3d.vercel.app/api/aneto',
      headers:=jsonb_build_object('content-type','application/json','x-aneto-simulation','1',
        'x-aneto-tick',(select tick from aneto_private.config)),
      body:='{}'::jsonb,timeout_milliseconds:=25000
    );
  end loop;
end $$;
revoke all on function aneto_private.simulate() from public,anon,authenticated;
select cron.schedule('aneto-simulation','6 seconds','select aneto_private.simulate()');
commit;
