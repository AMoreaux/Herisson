#!/usr/bin/env bash
# Run only against an isolated, temporary local PostgreSQL cluster. No URL,
# credentials, Supabase instance or network listener are needed.
set -euo pipefail
cd "$(dirname "$0")/.."
prefix=$(mktemp -d "${TMPDIR:-/tmp}/advsql.XXXXXX")
unset PGHOST PGHOSTADDR PGPORT PGUSER PGDATABASE PGPASSWORD PGSERVICE PGOPTIONS
trap 'pg_ctl -D "$prefix/db" -m fast -w stop >/dev/null 2>&1 || true; rm -rf "$prefix"' EXIT
initdb -D "$prefix/db" -U test_admin --auth-local=trust --auth-host=reject --no-locale -E UTF8 >/dev/null
pg_ctl -D "$prefix/db" -o "-h '' -k $prefix" -l "$prefix/server.log" -w start >/dev/null
psql -X -v ON_ERROR_STOP=1 -h "$prefix" -U test_admin postgres <<'SQL'
create role anon;
create role authenticated;
create schema realtime;
create table realtime.messages(extension text, topic text);
alter table realtime.messages enable row level security;
create function realtime.topic() returns text language sql as
  'select current_setting(''app.topic'', true)';
grant usage on schema realtime to authenticated;
grant select,insert on realtime.messages to authenticated;
create schema auth;
create table auth.users(id uuid primary key);
create table auth.identities(user_id uuid, provider text);
create function auth.uid() returns uuid language sql as
  'select current_setting(''request.jwt.claim.sub'', true)::uuid';
insert into auth.users values ('00000000-0000-0000-0000-000000000001'),
    ('00000000-0000-0000-0000-000000000002'), ('00000000-0000-0000-0000-000000000003');
insert into auth.identities values
    ('00000000-0000-0000-0000-000000000001','custom:strava'),
    ('00000000-0000-0000-0000-000000000002','custom:coros'),
    ('00000000-0000-0000-0000-000000000003','email');
\i supabase/migrations/20261219120000_adventure_saves.sql
\i supabase/migrations/20261219121000_adventure_presence.sql

\i supabase/migrations/20261222120000_adventure_sessions.sql
\i supabase/migrations/20261226115847_adventure_handoff.sql
set role anon;
do $$
begin
  perform public.adventure_sync(null);
  raise exception 'anonymous RPC';
exception when insufficient_privilege then null;
end $$;

set role authenticated;
do $$
declare
  a uuid := '00000000-0000-0000-0000-000000000001';
  b uuid := '00000000-0000-0000-0000-000000000002';
  c uuid := '00000000-0000-0000-0000-000000000003';
  first_id uuid := gen_random_uuid();
  new_id uuid := gen_random_uuid();
  write_id uuid := gen_random_uuid();
  data text := '{"simulation":{"seed":18446744073709551615},"runner":{}}';
  next_data text := '{"simulation":{},"runner":{"x":42}}';
  result jsonb;
begin
  perform set_config('request.jwt.claim.sub', c::text, true);
  begin
    perform public.adventure_sync(c);
    raise exception 'unexpected access by non-sports user';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claim.sub', a::text, true);
  begin
    perform 1 from public.adventure_saves;
    raise exception 'unexpected direct table access';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.adventure_sync(a, 0, first_id, write_id, '{}');
    raise exception 'invalid payload accepted';
  exception when invalid_parameter_value then null;
  end;
  result := public.adventure_sync(a, 0, first_id, write_id, data);
  assert result->>'revision' = '1' and result->>'payload' = data;
  assert public.adventure_sync(a, 0, first_id, write_id, data) = result;
  assert public.adventure_sync(a, 0, first_id, write_id, next_data)->>'conflict' = 'true';
  assert public.adventure_sync(a, 0, new_id, gen_random_uuid(), next_data)->>'conflict' = 'true';
  assert public.adventure_sync(a, 1, new_id, gen_random_uuid(), next_data)->>'conflict' = 'true';
  assert public.adventure_sync(a, 1, first_id, gen_random_uuid(), next_data)->>'revision' = '2';
  assert public.adventure_sync(a, 1, first_id, gen_random_uuid(), data)->>'conflict' = 'true';
  assert public.adventure_sync(a, 2, new_id, gen_random_uuid(), data, true)->>'revision' = '3';
  assert public.adventure_sync(a, 3, first_id, gen_random_uuid(), next_data)->>'conflict' = 'true';
  assert public.adventure_sync(a)->>'id' = new_id::text;
  assert public.adventure_sync(a,p_session=>first_id,p_action=>'claim')->>'revision'='3';
  assert public.adventure_sync(a,p_session=>new_id,p_action=>'claim')->>'busy'='true';
  assert public.adventure_sync(a,p_session=>first_id,p_action=>'history')->>'payload'=next_data;
  assert public.adventure_sync(a,p_session=>new_id,p_action=>'takeover')->>'revision'='3';
  assert public.adventure_sync(a,3,new_id,gen_random_uuid(),data,false,first_id)->>'busy'='true';
  assert public.adventure_sync(a,p_session=>first_id,p_action=>'release')->>'busy'='true';
  assert public.adventure_sync(a,3,new_id,gen_random_uuid(),data)->>'conflict'='true';
  assert public.adventure_sync(a,p_session=>new_id,p_action=>'renew')->>'revision'='0';
  for i in 1..6 loop
    perform public.adventure_sync(a,3,p_payload=>replace(next_data,'42',i::text),p_session=>new_id,p_action=>'archive');
  end loop;
  assert public.adventure_sync(a,p_session=>new_id,p_action=>'history',p_index=>4)->>'payload'=replace(next_data,'42','2');
  assert public.adventure_sync(a,p_session=>new_id,p_action=>'history')->>'payload'=replace(next_data,'42','6');
  assert public.adventure_sync(a,3,gen_random_uuid(),gen_random_uuid(),replace(next_data,'42','6'),
    true,new_id,'restore')->>'revision'='4';
  assert public.adventure_sync(a,p_session=>new_id,p_action=>'history')->>'payload'=data;
  perform public.adventure_sync(a,4,p_payload=>'{"simulation":{},"runner":{},"pack":{"transfer_seq":1}}',
    p_session=>new_id,p_action=>'archive');
  begin
    perform public.adventure_sync(a,4,gen_random_uuid(),gen_random_uuid(),
      '{"simulation":{},"runner":{},"pack":{"transfer_seq":1}}',true,new_id,'restore');
    raise exception 'stale transfer restored';
  exception when raise_exception then
    assert sqlerrm='history unavailable after transfer';
  end;
  assert public.adventure_sync(a,p_session=>first_id,p_action=>'claim',p_previous=>new_id)->>'revision'='4';
  perform public.adventure_sync(a,p_session=>first_id,p_action=>'release');
  assert public.adventure_sync(a,p_session=>new_id,p_action=>'claim')->>'revision'='4';
  perform set_config('request.jwt.claim.sub', b::text, true);
  assert public.adventure_sync(b)->>'revision' = '0';
  begin
    perform public.adventure_sync(a, 3, new_id, gen_random_uuid(), next_data);
    raise exception 'cross-account write';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.adventure_sync(a);
    raise exception 'cross-account read';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;
update public.adventure_sessions set expires_at=now()-interval '1 second';
set role authenticated;
do $$
declare uid uuid := '00000000-0000-0000-0000-000000000001';
begin
  perform set_config('request.jwt.claim.sub',uid::text,true);
  assert public.adventure_sync(uid,p_session=>gen_random_uuid(),p_action=>'claim')->>'revision'='4';
  assert not has_function_privilege('authenticated','public.adventure_checkpoint(uuid,bigint,uuid,uuid,text,boolean)','execute');
  assert not has_table_privilege('authenticated','public.adventure_history','select');
end $$;
reset role;
insert into auth.users select ('00000000-0000-0000-0000-'||lpad(i::text,12,'0'))::uuid
    from generate_series(10,20) as i;
insert into auth.identities select id,'custom:coros' from auth.users
    where id::text like '00000000-0000-0000-0000-00000000001%' or id::text like '%000000000020';
set role authenticated;
do $$
declare
    uid uuid;
    session_id uuid := gen_random_uuid();
    avatar text;
    role_id integer;
begin
    perform set_config('app.topic','aventure-maladeta',true);
    for i in 10..20 loop
        uid := ('00000000-0000-0000-0000-'||lpad(i::text,12,'0'))::uuid;
        avatar := 'player-'||i;
        perform set_config('request.jwt.claim.sub',uid::text,true);
        assert not public.adventure_admitted();
        perform public.adventure_sync(uid,0,gen_random_uuid(),gen_random_uuid(),
            '{"simulation":{},"runner":{},"avatar":{"id":"'||avatar||'"}}');
        role_id := public.adventure_seat(uid,avatar,session_id);
        if i = 20 then
            assert role_id = -1;
            assert not public.adventure_admitted();
            assert not exists(select 1 from realtime.messages);
        else
            assert role_id = i-10;
            assert public.adventure_admitted();
            assert public.adventure_seat(uid,avatar,gen_random_uuid()) = -1;
            assert public.adventure_seat(uid,avatar,session_id) = role_id;
            insert into realtime.messages values ('presence'),('broadcast');
            assert (select count(*) from realtime.messages) = (i-9)*2;
        end if;
    end loop;
    perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000010',true);
    perform set_config('app.topic','other',true);
    assert not exists(select 1 from realtime.messages);
    perform public.adventure_seat('00000000-0000-0000-0000-000000000010','player-10',session_id,true);
    assert not public.adventure_admitted();
    perform set_config('request.jwt.claim.sub',uid::text,true);
    assert public.adventure_seat(uid,avatar,session_id)=0;
end $$;

-- Only the player's private channel accepts the handoff signal.
do $$
declare
  uid uuid := '00000000-0000-0000-0000-000000000002';
  channel text := 'aventure-reprise:' || uid::text;
  token uuid := gen_random_uuid();
  slot uuid := gen_random_uuid();
  snapshot text;
begin
  -- The previous block's local claim expired. Try the other signed-in player first.
  perform set_config('request.jwt.claim.sub','00000000-0000-0000-0000-000000000001',true);
  perform set_config('app.topic', channel, true);
  assert not exists(select from realtime.messages);
  begin
    insert into realtime.messages values ('broadcast', channel);
    raise exception 'cross-account handoff';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claim.sub',uid::text,true);
  insert into realtime.messages values ('broadcast', channel);
  assert (select count(*) from realtime.messages) = 1;
  perform public.adventure_sync(uid,p_session=>token,p_action=>'claim');
  for i in 0..10 loop
    snapshot := jsonb_build_object('simulation','{}'::jsonb,'runner',jsonb_build_object('x',i),
      'book',jsonb_build_object('shelter',case when i in (1,2) then 'refuge' end),
      'journey',jsonb_build_object('last_success',jsonb_build_array((i>=3)::int,'peak')))::text;
    assert public.adventure_sync(uid,i,slot,gen_random_uuid(),snapshot,false,token)->>'revision'=(i+1)::text;
  end loop;
  assert (public.adventure_sync(uid,p_session=>token,p_action=>'history',p_index=>0)->>'payload')::jsonb #>> '{runner,x}'='9';
  assert (public.adventure_sync(uid,p_session=>token,p_action=>'history',p_index=>3)->>'payload')::jsonb #>> '{runner,x}'='3';
  assert (public.adventure_sync(uid,p_session=>token,p_action=>'history',p_index=>4)->>'payload')::jsonb #>> '{runner,x}'='1';
end $$;
SQL
