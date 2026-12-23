#!/usr/bin/env bash
# Run only against an isolated, temporary local PostgreSQL cluster. No URL,
# credentials, Supabase instance or network listener are needed.
set -euo pipefail
cd "$(dirname "$0")/.."
prefix=$(mktemp -d "${TMPDIR:-/tmp}/advverified.XXXXXX")
unset PGHOST PGHOSTADDR PGPORT PGUSER PGDATABASE PGPASSWORD PGSERVICE PGOPTIONS
trap 'pg_ctl -D "$prefix/db" -m fast -w stop >/dev/null 2>&1 || true; rm -rf "$prefix"' EXIT
cargo build --locked --release --bin adventure
initdb -D "$prefix/db" -U test_admin --auth-local=trust --auth-host=reject --no-locale -E UTF8 >/dev/null
pg_ctl -D "$prefix/db" -o "-h '' -k $prefix" -l "$prefix/server.log" -w start >/dev/null
psql -X -v ON_ERROR_STOP=1 -h "$prefix" -U test_admin postgres <<'SQL'
create role anon;
create role authenticated;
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

create schema realtime;
create function realtime.topic() returns text language sql as 'select null::text';
create table realtime.messages(extension text);
\i supabase/migrations/20261219121000_adventure_presence.sql
\i supabase/migrations/20261219122000_adventure_party.sql
\i supabase/migrations/20261219125500_adventure_passages.sql
\i supabase/migrations/20261219123000_adventure_records.sql
\i supabase/migrations/20261219130000_adventure_verified.sql
\i supabase/migrations/20261219140000_adventure_equipment.sql
\i supabase/migrations/20261221123000_adventure_calendar.sql
\i supabase/migrations/20261222130000_adventure_expeditions.sql
alter table auth.users add column email text, add column email_confirmed_at timestamptz,
    add column is_anonymous boolean default false;
\i supabase/migrations/20261220120000_email_members.sql
\i supabase/migrations/20261223110000_adventure_belay.sql
\i supabase/migrations/20261223123000_adventure_rock_anchors.sql
do $$
declare player uuid := '00000000-0000-0000-0000-000000000003';
begin
    perform set_config('request.jwt.claim.sub',player::text,true);
    update auth.users set email='player@example.org' where id=player;
    begin perform public.adventure_sync(player);
        raise exception 'unconfirmed account accepted'; exception when insufficient_privilege then null; end;
    update auth.users set email_confirmed_at=now() where id=player;
    perform public.adventure_sync(player);
    begin perform public.adventure_sync('00000000-0000-0000-0000-000000000001');
        raise exception 'wrong owner accepted'; exception when insufficient_privilege then null; end;
    update auth.users set email_confirmed_at=null where id=player;
end $$;
insert into adventure_private.config(digest) values(encode(sha256(convert_to(repeat('a',64),'UTF8')),'hex'));
insert into public.adventure_saves(owner_id,adventure_id,revision,write_id,payload)
  select id,gen_random_uuid(),1,gen_random_uuid(),jsonb_build_object('avatar',jsonb_build_object('id',id,'name','Marcheur '||right(id::text,1)),
   'runner','{}'::jsonb,'simulation','{"vo2max":1000}'::jsonb,'journey','{"drops":800000}'::jsonb)::text from auth.users;
set role authenticated;
do $$
declare a uuid:='00000000-0000-0000-0000-000000000001';
begin
    perform set_config('request.jwt.claim.sub',a::text,true);
    begin perform public.adventure_verified(a,a,null);
        raise exception 'missing capability accepted'; exception when insufficient_privilege then null; end;
    perform set_config('request.headers',jsonb_build_object('x-adventure-secret',repeat('a',64))::text,true);
    begin perform public.adventure_verified('00000000-0000-0000-0000-000000000002',a,null);
        raise exception 'wrong owner accepted'; exception when insufficient_privilege then null; end;
    begin perform * from adventure_private.live;
        raise exception 'private checkpoint accessible'; exception when insufficient_privilege then null; end;
    assert public.adventure_verified(a,a,null)->>'revision'='0';
end $$;
\i scripts/test-adventure-belay.sql
SQL
node scripts/test-adventure-verified.mjs "$prefix"
# Mock only the independently attested summit proofs here. Exercise the
# actual roster epoch, save locks, transfer bridge and collective clock.
psql -X -v ON_ERROR_STOP=1 -h "$prefix" -U test_admin postgres <<'SQL'
set role test_admin;
do $$
declare
    a uuid:='00000000-0000-0000-0000-000000000001';
    b uuid:='00000000-0000-0000-0000-000000000002';
    g uuid:=gen_random_uuid();
    summit_receipt uuid:=gen_random_uuid();
    summit text:='sommet:node/4252339778';
    team uuid[]:=array[a,b];
    player uuid;
    c jsonb;
    previous jsonb;
    before jsonb;
    proof jsonb;
    packet jsonb;
    entry jsonb;
    start_tick bigint;
    ms bigint:=floor(extract(epoch from clock_timestamp())*1000);
    cargo jsonb:='{"busy":0,"stock":{"maurten-gel-100":{"carried":1,"total":1,"slot":"hand"}}}';
    empty_pack jsonb:='{"busy":0,"stock":{}}';
    gift public.adventure_party_offers;
begin
    perform set_config('request.headers',jsonb_build_object('x-adventure-secret',repeat('a',64))::text,true);
    select (summary-'catalogue'-'passportPct')||jsonb_build_object('trace',trace,'packG',weight_g)
        into entry from public.adventure_attempts where summary->>'kind'='segment';
    entry:=jsonb_set(jsonb_set(entry,'{conditions,team}','2'),'{conditions,changed}','false')||
        jsonb_build_object('kind','summit','to',summit,'id','team-fixture','finishName','Aneto');
    proof:=jsonb_build_object('rules',1,'terrain','maladeta-4','catalogue','2026-12-17','members',2,
        'start','replayed-v1','weather','partial','result',entry,'checks',jsonb_build_array(entry->'from',summit),
        'ticks',entry->'seconds');
    insert into adventure_private.live select b,b,1,gen_random_uuid(),ms,0,display,checkpoint,0,
        empty_pack,gen_random_uuid(),null from adventure_private.live where owner_id=a;
    foreach player in array team loop
        update public.adventure_saves set payload=jsonb_set(payload::jsonb,'{pack}',
            case when player=a then cargo else empty_pack end)::text where owner_id=player;
        insert into public.adventure_party_members(owner_id,avatar,party,ordinal,x,y,seen,harness,rope,tied)
            values(player,player,g,case when player=a then 1 else 2 end,2,2,clock_timestamp(),true,player=a,true);
        update adventure_private.live set inventory=case when player=a then cargo else empty_pack end,
            at_ms=ms,display='{"position":[2,2],"equipment":{"harness":true,"rope":1}}' where owner_id=player;
    end loop;
    perform set_config('request.jwt.claim.sub',a::text,true);
    before:=public.adventure_verified(a,a,null);
    assert before->>'team'='2';
    gift.sender:=a; gift.recipient:=b; gift.party:=g; gift.kind:='food'; gift.item:='maurten-gel-100'; gift.revision:=1;
    perform public.adventure_exchange(gift,null,1,false);
    previous:=public.adventure_verified(a,a,null);
    assert previous->>'ticket'<>before->>'ticket';
    assert previous#>'{inventory,stock,maurten-gel-100}' is null;
    assert (select inventory#>>'{stock,maurten-gel-100,total}'='1' from adventure_private.live where owner_id=b);
    update public.adventure_party_members set tied=false where owner_id=a;
    assert public.adventure_verified(a,a,null)->>'team'='1';
    update public.adventure_party_members set tied=true where owner_id=a;
    assert public.adventure_verified(a,a,null)->>'roster'<>previous->>'roster';
    -- A false public pose cannot hide a stretched line in the verified steps.
    perform adventure_private.tether(g,previous->>'roster',a,jsonb_build_array(
        jsonb_build_array(ms-500,0,0),jsonb_build_array(ms,1,1)),30,ms);
    perform adventure_private.tether(g,previous->>'roster',b,jsonb_build_array(
        jsonb_build_array(ms-350,31,0),jsonb_build_array(ms,0,0)),30,ms);
    assert (select invalid_ms=ms-350 from adventure_private.epochs where party=g);
    update public.adventure_party_members set tied=false where owner_id=a;
    update public.adventure_party_members set tied=true where owner_id=a;
    assert (select invalid_ms=0 from adventure_private.epochs where party=g);
    insert into public.adventure_party_summits values(summit_receipt,g,summit,clock_timestamp(),team,team);
    foreach player in array team loop
        perform set_config('request.jwt.claim.sub',player::text,true);
        c:=public.adventure_verified(player,player,null);
        packet:=c||jsonb_build_object('nonce',gen_random_uuid(),'at',c->'now','proofs',jsonb_build_array(proof||
            jsonb_build_object('firstDepartureMs',ms-case when player=a then 120000 else 110000 end,
                'lastArrivalMs',ms-case when player=a then 3000 else 0 end)));
        assert public.adventure_verified(player,player,packet||jsonb_build_object('roster',previous->>'roster'))->>'error'='conflict';
        assert (public.adventure_verified(player,player,packet)->>'accepted')::int=0;
    end loop;
    assert not exists(select from public.adventure_attempts where receipt=summit_receipt);
    -- Real overlap across two minutes, not just a pair of final positions.
    for start_tick in select generate_series(ms-120000,ms-10000,10000) loop
        foreach player in array team loop
            perform adventure_private.tether(g,c->>'roster',player,(
                select jsonb_agg(jsonb_build_array(t,(t-ms)/1000.,case when player=a then 0 else 5 end) order by t)
                from generate_series(start_tick,start_tick+10000,500) t
            ),30,start_tick+10000);
        end loop;
    end loop;
    assert adventure_private.finish(g,c->>'roster',2)=1;
    assert (select summary->>'seconds'='390' and (summary->>'at')::bigint=(ms-120000)/1000
        and summary->>'passportPct' is null from public.adventure_attempts where receipt=summit_receipt);
    assert (select count(*)=2 from public.adventure_record_votes v join public.adventure_attempts r
        on v.attempt=r.id where receipt=summit_receipt and not v.result and not v.ghost);
    assert (select count(*)=2 from adventure_private.live where award->>'receipt'=summit_receipt::text);
    assert not exists(select from adventure_private.arrivals);
    update public.adventure_saves set adventure_id=gen_random_uuid() where owner_id=b;
    assert not exists(select from adventure_private.live where owner_id=b);
    raise notice 'Cordée, transfert et renouvellement vérifiés, 120 s réelles donnent 390 s simulées';
end $$;
SQL
