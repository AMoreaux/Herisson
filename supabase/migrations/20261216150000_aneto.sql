-- No direct API access to plans, ratings, replay journals or push endpoints.
begin;
create schema aneto_private;
revoke all on schema aneto_private from public, anon, authenticated;
create table aneto_private.config(
  singleton boolean primary key default true check(singleton),
  digest text not null check(length(digest)=64),
  tick text not null check(length(tick)=64)
);
create table aneto_private.rooms(
  id text primary key, version integer not null, expires timestamptz not null, room jsonb not null
);
create table aneto_private.grants(
  ticket uuid primary key, expires timestamptz not null, entry jsonb not null
);
create table aneto_private.follows(
  id text references aneto_private.rooms(id) on delete cascade, endpoint text,
  owner text not null, data jsonb not null, level text not null,
  sent jsonb not null default '[]', due timestamptz not null, expires timestamptz not null,
  primary key(id,endpoint)
);
create index on aneto_private.follows(due);
create index on aneto_private.rooms(expires);
create index on aneto_private.grants(expires);
revoke all on all tables in schema aneto_private from public,anon,authenticated;
alter table aneto_private.config enable row level security;
alter table aneto_private.rooms enable row level security;
alter table aneto_private.grants enable row level security;
alter table aneto_private.follows enable row level security;

-- A dedicated server capability, independent of all Supabase admin keys.
-- Its SHA-256 digest is provisioned separately. No public client gets the secret.
create function public.aneto_exchange(op text,payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  supplied text := current_setting('request.headers',true)::jsonb->>'x-aneto-secret';
  result jsonb;
  room_id text := payload->>'id';
  account text := payload->>'owner';
  destination text := payload->>'endpoint';
  start_at timestamptz;
  snapshot jsonb := payload->'room';
begin
  if supplied is null or not exists (
    select 1 from aneto_private.config where digest=encode(sha256(convert_to(supplied,'UTF8')),'hex')
  ) then raise insufficient_privilege using message='Access denied'; end if;

  case op
    when 'load' then
      select jsonb_build_object('room',room,'version',version) into result
        from aneto_private.rooms where id=room_id and expires>now();
    when 'save' then
      if (payload->>'version')::integer=0 then
        start_at:=to_timestamp((snapshot->>'start')::bigint/1000.0);
        insert into aneto_private.rooms values(snapshot->>'id',1,start_at+interval '30 days',snapshot)
          on conflict do nothing;
      else
        update aneto_private.rooms set room=snapshot,version=version+1
          where id=snapshot->>'id' and version=(payload->>'version')::integer and expires>now();
      end if;
      return to_jsonb(found);
    when 'issue' then
      insert into aneto_private.grants values((payload->>'ticket')::uuid,now()+interval '15 minutes',payload->'entry');
      return 'true';
    when 'take' then
      delete from aneto_private.grants where ticket=(payload->>'ticket')::uuid
        and expires>now() and entry->>'uid'=payload->>'uid' returning entry into result;
    when 'follow' then
      perform 1 from aneto_private.rooms where id=room_id for update;
      if not found or (select count(*) from aneto_private.follows
        where id=room_id and owner=account and endpoint<>destination)>=4 then return 'false'; end if;
      start_at:=to_timestamp((payload->>'start')::bigint/1000.0);
      insert into aneto_private.follows as f(id,endpoint,owner,data,level,due,expires)
        values(room_id,destination,account,jsonb_build_object('endpoint',destination,'keys',payload->'keys'),
        payload->>'level',start_at-interval '10 minutes',start_at+interval '13 hours')
        on conflict(id,endpoint) do update set level=excluded.level,data=excluded.data,owner=excluded.owner,
          sent=case when f.owner=excluded.owner then f.sent else '[]'::jsonb end;
      return 'true';
    when 'remove' then
      delete from aneto_private.follows where id=room_id and endpoint=destination and owner=account;
    when 'sent' then
      update aneto_private.follows set sent=payload->'sent'
        where id=room_id and endpoint=destination and owner=account;
    when 'due' then
      -- Claim each batch once even if two invocations overlap.
      with batch as (
        select id,endpoint from aneto_private.follows where due<=now() and expires>now()
        order by due limit 32 for update skip locked
      ), taken as (
        update aneto_private.follows f set due=now()+interval '25 seconds'
          from batch b where f.id=b.id and f.endpoint=b.endpoint
          returning f.id,f.owner,f.endpoint,f.level,f.data::text,f.sent::text
      ) select coalesce(jsonb_agg(taken),'[]') into result from taken;
    else raise invalid_parameter_value;
  end case;
  return result;
end $$;
revoke all on function public.aneto_exchange(text,jsonb) from public,authenticated,anon;
grant execute on function public.aneto_exchange(text,jsonb) to anon;

-- No background HTTP calls unless an opted-in player is due.
create extension if not exists pg_cron;
create extension if not exists pg_net with schema extensions;
create function aneto_private.maintain() returns void language plpgsql set search_path='' as $$
begin
  delete from aneto_private.grants where expires<=now();
  delete from aneto_private.rooms where expires<=now();
  delete from aneto_private.follows where expires<=now();
  if exists(select 1 from aneto_private.follows where due<=now()) then
    perform net.http_post(
      url:='https://pyrenees-3d.vercel.app/api/aneto',
      headers:=jsonb_build_object('content-type','application/json','x-aneto-tick',(select tick from aneto_private.config)),
      body:='{}'::jsonb,timeout_milliseconds:=25000
    );
  end if;
end $$;
revoke all on function aneto_private.maintain() from public,anon,authenticated;
select cron.schedule('aneto-maintenance','30 seconds','select aneto_private.maintain()');
commit;
