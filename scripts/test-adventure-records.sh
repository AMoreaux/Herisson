#!/usr/bin/env bash
# Offline, disposable PostgreSQL cluster. No remote URL, public credentials,
# network listener or dependency on a live account.
set -euo pipefail
cd "$(dirname "$0")/.."
prefix=$(mktemp -d "${TMPDIR:-/tmp}/advrecords.XXXXXX")
unset PGHOST PGHOSTADDR PGPORT PGUSER PGDATABASE PGPASSWORD PGSERVICE PGOPTIONS
trap 'pg_ctl -D "$prefix/db" -m fast -w stop >/dev/null 2>&1 || true; rm -rf "$prefix"' EXIT
cargo build -p pyren3d-terrain --example adventure_verify
worker="${CARGO_TARGET_DIR:-target}/debug/examples/adventure_verify"
python3 -B scripts/test-adventure-trial.py "$prefix"
field() {
  python3 -c 'import json,sys; print(json.dumps(json.load(sys.stdin)[sys.argv[1]], separators=(",",":")))' "$2" < "$prefix/$1.json"
}
journal=$(field parking journal)
proof=$("$worker" <<< "$journal")
advanced=$("$worker" <<< "$(field advanced journal)")
test "$proof" = "$(field parking proof)"
test "$advanced" = "$(field advanced proof)"
if "$worker" <<< "${journal//parking:way\/1530149422/unverified}" >/dev/null 2>&1; then
  echo 'Unknown start accepted' >&2
  exit 1
fi
if "$worker" <<< "${journal/\{\"attempt\"/\{\"vo2max\":80,\"attempt\"}" >/dev/null 2>&1; then
  echo 'Untrusted athlete accepted' >&2
  exit 1
fi
initdb -D "$prefix/db" -U test_admin --auth-local=trust --auth-host=reject --no-locale -E UTF8 >/dev/null
pg_ctl -D "$prefix/db" -o "-h '' -k $prefix" -l "$prefix/server.log" -w start >/dev/null
psql -X -v ON_ERROR_STOP=1 -v proof="$proof" -v advanced="$advanced" -h "$prefix" -U test_admin postgres <<'SQL'
create role anon;
create role authenticated;
create schema auth;
create table auth.users(id uuid primary key);
create table auth.identities(user_id uuid,provider text);
create function auth.uid() returns uuid language sql as
  'select current_setting(''request.jwt.claim.sub'', true)::uuid';
insert into auth.users values ('00000000-0000-0000-0000-000000000001'),
    ('00000000-0000-0000-0000-000000000002');
insert into auth.identities select id,'custom:coros' from auth.users;
create table public.adventure_party_summits(id uuid,party uuid,summit text,at timestamptz,members uuid[],owners uuid[] not null);
\i supabase/migrations/20261219123000_adventure_records.sql
\i supabase/migrations/20261223153000_adventure_traverses.sql
create temporary table replay as select :'proof'::jsonb p, :'advanced'::jsonb advanced;
do $$
declare
  a uuid:='00000000-0000-0000-0000-000000000001';
  b uuid:='00000000-0000-0000-0000-000000000002';
  team uuid:=gen_random_uuid();
  receipt uuid:=gen_random_uuid();
  av_a uuid:=gen_random_uuid();
  av_b uuid:=gen_random_uuid();
  forged jsonb;
  p jsonb:=(select p from replay);
  q jsonb;
  solo uuid;
  party uuid;
  endurance uuid;
  revisited uuid;
  r jsonb;
begin
  raise notice 'La Besurta to La Rencluse: % metres, % seconds',p->'result'->'metres',p->'ticks';
  assert (p->'result'->>'from')='parking:way/1530149422';
  assert (select advanced->'result'->>'from' from replay)='start:besurta-sentier';
  assert (select (advanced->>'ticks')::int from replay) between 975 and 1950;
  assert (p->'result'->>'to')='refuge:way/220270171';
  assert (p->'result'->>'metres')::numeric>2000;
  assert (p->'result'->>'seconds')::integer>105;
  begin
    perform public.adventure_accept_replay(array[a],array['Lou'],p-'start');
    raise exception 'missing start proof accepted';
  exception when invalid_parameter_value then null;
  end;
  begin
    perform public.adventure_accept_replay(array[a],array['Lou'],jsonb_set(p,'{checks}','[]'));
    raise exception 'missing checkpoint accepted';
  exception when invalid_parameter_value then null;
  end;
  solo:=public.adventure_accept_replay(array[a],array['Lou'],p);
  assert public.adventure_accept_replay(array[a],array['Lou'],p)=solo;
  assert public.adventure_accept_replay(array[a],array['Lou'],(select advanced from replay))<>solo;
  insert into public.adventure_party_summits values(receipt,team,'sommet:1',now(),array[av_b,av_a],array[b,a]);
  q:=p||jsonb_build_object('members',2,'stable',true,'rosterAtStart',array[a,b],
      'rosterAtEnd',array[a,b],'receipt',receipt,'avatars',array[av_a,av_b],
      'firstDepartureMs',10000,'lastArrivalMs',130000,'checks',array['parking:way/1530149422','sommet:1']);
  q:=jsonb_set(jsonb_set(jsonb_set(jsonb_set(q,'{result,id}','"group"'),'{result,to}','"sommet:1"'),
      '{result,kind}','"summit"'),'{result,conditions,team}','2');
  begin
    perform public.adventure_accept_replay(array[a,b],array['Lou','Toni'],q||'{"rosterAtEnd":[]}');
    raise exception 'recomposed team accepted';
  exception when invalid_parameter_value then null;
  end;
  foreach forged in array array[
    to_jsonb(array[av_a,av_a]), to_jsonb(array[av_b,av_a]),
    to_jsonb(array[av_a,gen_random_uuid()]), to_jsonb(array[av_a,null])
  ] loop
    begin
      perform public.adventure_accept_replay(array[a,b],array['Lou','Toni'],jsonb_set(q,'{avatars}',forged));
      raise exception 'invalid owner/avatars pair accepted';
    exception when invalid_parameter_value then null;
    end;
  end loop;
  party:=public.adventure_accept_replay(array[b,a],array['Toni · 2','Lou'],
      jsonb_set(q,'{avatars}',to_jsonb(array[av_b,av_a])));
  endurance:=public.adventure_accept_replay(array[a],array['Lou'],
      jsonb_set(jsonb_set(p,'{result,id}','"outing"'),'{result,kind}','"endurance"'));
  assert (select trace from public.adventure_attempts where id=endurance)='[]'::jsonb;
  revisited:=public.adventure_accept_replay(array[a],array['Lou'],
      jsonb_set(jsonb_set(jsonb_set(p,'{result,id}','"single-peak"'),'{result,kind}','"summit"'),
        '{result,to}','"sommet:1"')||jsonb_build_object('checks',q->'checks'));
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',a::text,true);
  begin
    perform public.adventure_accept_replay(array[a],array['Lou'],p);
    raise exception 'client trusted as replay worker';
  exception when insufficient_privilege then null;
  end;
  begin
    perform 1 from public.adventure_attempts;
    raise exception 'client can read private traces';
  exception when insufficient_privilege then null;
  end;
  assert public.adventure_records(a)->'board'='[]'::jsonb;
  r:=public.adventure_records(a,'publish',party,1);
  assert r->'board'='[]'::jsonb;
  assert r->'explorers'='[]'::jsonb;
  assert (select v->>'approvalCount' from jsonb_array_elements(r->'mine') v where v->>'id'=party::text)='1';
  perform set_config('request.jwt.claim.sub',b::text,true);
  r:=public.adventure_records(b,'publish',party,2);
  assert (r->'board'->0->>'seconds')='390';
  assert r->'counts'->>'sommet:1'='2';
  assert jsonb_array_length(r->'explorers')=2;
  assert (select v->>'name' from jsonb_array_elements(r->'explorers') v where (v->>'mine')::boolean)='Toni · 2';
  assert not (r::text like '%'||a::text||'%' or r::text like '%'||b::text||'%');
  assert not (r->'board'->0 ?| array['aliases','approvalCount','packG']);
  assert (r->'board'->0->>'ghost')='false';
  perform set_config('request.jwt.claim.sub',a::text,true);
  r:=public.adventure_records(a,'publish',revisited,1);
  assert jsonb_array_length(r->'board')=2;
  assert (select v->>'count' from jsonb_array_elements(r->'explorers') v where (v->>'mine')::boolean)='2';
  assert r->'counts'->>'sommet:1'='2';
  perform public.adventure_records(a,'remove',revisited,2);
  perform set_config('request.jwt.claim.sub',b::text,true);
  perform public.adventure_records(b,'remove',party,3);
  assert public.adventure_records(b)->'board'='[]'::jsonb;
  assert public.adventure_records(b)->'explorers'='[]'::jsonb;
  begin
    perform public.adventure_records(b,'publish',solo,1);
    raise exception 'foreign vote';
  exception when insufficient_privilege then null;
  end;
  perform set_config('request.jwt.claim.sub',a::text,true);
  r:=public.adventure_records(a,'publish',endurance,1);
  assert not (r->'board'->0 ? 'packG');
  assert (select v ? 'packG' from jsonb_array_elements(r->'mine') v where v->>'id'=endurance::text);
  begin
    perform public.adventure_records(a,'share',endurance,2);
    raise exception 'full outing publicly shared';
  exception when invalid_parameter_value then null;
  end;
  r:=public.adventure_records(a,'weight',endurance,2);
  assert r->'board'->0 ? 'packG';
  r:=public.adventure_records(a,'private',endurance,3);
  assert not (r->'board'->0 ? 'packG');
  perform public.adventure_records(a,'remove',endurance,4);
  r:=public.adventure_records(a,'publish',solo,1);
  assert jsonb_array_length(r->'board')=1;
  assert not (r->'board'->0 ?| array['packG','trace','controls','weather']);
  assert (r->'board'->0->>'ghost')='false';
  perform public.adventure_records(a,'share',solo,2);
  perform set_config('request.jwt.claim.sub',b::text,true);
  r:=public.adventure_records(b,'trace',solo,3);
  assert jsonb_array_length(r->'trace')>10;
  assert r-array['trace','from','to']='{}'::jsonb;
  perform set_config('request.jwt.claim.sub',a::text,true);
  perform public.adventure_records(a,'hide',solo,3);
  perform set_config('request.jwt.claim.sub',b::text,true);
  assert (public.adventure_records(b,'trace',solo,3)->>'available')='false';
  assert jsonb_array_length(public.adventure_records(b)->'board')=1;
  perform set_config('request.jwt.claim.sub',a::text,true);
  perform public.adventure_records(a,'share',solo,4);
  perform public.adventure_records(a,'remove',solo,5);
  r:=public.adventure_records(a,'publish',solo,1);
  assert r->>'conflict'='true' and r->'board'='[]'::jsonb;
  reset role;
  assert public.adventure_accept_replay(array[a],array['Lou'],p)=solo;
  assert public.adventure_records(a)->'board'='[]'::jsonb;
end;
$$;
\i scripts/test-adventure-traverses.sql
SQL
