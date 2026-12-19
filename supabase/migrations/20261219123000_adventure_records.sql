-- Private verified attempts, public summaries by unanimous opt-in. Neither
-- saved payloads nor the presence service are authoritative replay sources.
begin;
create table public.adventure_record_teams (
  team_id uuid primary key default gen_random_uuid(),
  owners uuid[] unique not null
);
create table public.adventure_attempts (
  id uuid primary key default gen_random_uuid(),
  source text unique not null,
  team_id uuid not null references public.adventure_record_teams,
  revision bigint not null default 1,
  label text not null,
  -- Private aliases in canonical owner order. Never split the display label.
  aliases text[] not null,
  summary jsonb not null,
  weight_g integer not null check (weight_g >= 0),
  trace jsonb not null,
  receipt uuid unique,
  created_at timestamptz not null default now()
);
create table public.adventure_record_votes (
  attempt uuid not null references public.adventure_attempts on delete cascade,
  owner_id uuid not null references auth.users on delete cascade,
  result boolean not null default false,
  ghost boolean not null default false,
  weight boolean not null default false,
  primary key (attempt,owner_id)
);
alter table public.adventure_record_teams enable row level security;
alter table public.adventure_attempts enable row level security;
alter table public.adventure_record_votes enable row level security;
revoke all on public.adventure_record_teams, public.adventure_attempts,
  public.adventure_record_votes from public,anon,authenticated;

-- Called solely by the trusted replay worker in the same private session.
-- No RPC for posting a claimed elapsed time, movement log or receipt.
create function public.adventure_accept_replay(p_owners uuid[],p_names text[],p_proof jsonb)
returns uuid language plpgsql set search_path = '' as $$
declare
  r jsonb := p_proof->'result';
  conditions jsonb := r->'conditions';
  positions jsonb := r->'trace';
  n integer := cardinality(p_owners);
  roster uuid[] := array(select distinct u from unnest(p_owners) u order by u);
  required jsonb;
  elapsed integer;
  receipt_id uuid;
  avatars uuid[];
  team uuid;
  result_id uuid;
  person uuid;
  record_summary jsonb;
  prev integer := -1;
  p jsonb;
  x integer; y integer; t integer;
  px integer; py integer;
begin
  if n is null or n not between 1 and 4 or cardinality(roster) <> n
    or cardinality(p_names) is distinct from n or array_position(p_owners,null) is not null
    or exists(select 1 from unnest(p_names) v where v is null or length(trim(v)) not between 1 and 24)
    or (p_proof->>'rules') is distinct from '1' or (p_proof->>'terrain') is distinct from 'maladeta-4'
    or (p_proof->>'catalogue') is distinct from '2026-12-17'
    or coalesce(p_proof->>'start','') not in ('fresh-v1','replayed-v1')
    or nullif(p_proof->>'weather','') is null
    or (p_proof->>'members')::integer is distinct from n
    or (conditions->>'team')::integer is distinct from n
    or (conditions->'changed') is distinct from 'false'::jsonb
    or nullif(r->>'id','') is null
    or coalesce(r->>'kind','') not in ('segment','summit','endurance')
    or nullif(r->>'from','') is null or nullif(r->>'to','') is null
    or r->>'from'=r->>'to' or jsonb_typeof(r->'via') is distinct from 'array'
    or jsonb_typeof(positions) is distinct from 'array'
    or jsonb_array_length(positions) not between 2 and 50000
    or coalesce((r->>'metres')::numeric,0)<=0 or coalesce((r->>'ascent')::numeric,-1)<0
    or (p_proof->>'ticks')::integer is distinct from (r->>'seconds')::integer
    or coalesce((r->>'seconds')::integer,0)<=0 then
    raise exception 'unverifiable attempt' using errcode='22023';
  end if;
  required := jsonb_build_array(r->>'from') || (r->'via') || jsonb_build_array(r->>'to');
  if required is distinct from p_proof->'checks' then
    raise exception 'missing or misordered controls' using errcode='22023';
  end if;
  for p in select value from jsonb_array_elements(positions) loop
    if jsonb_typeof(p)<>'array' or jsonb_array_length(p)<>3
       or jsonb_typeof(p->0)<>'number' or jsonb_typeof(p->1)<>'number' or jsonb_typeof(p->2)<>'number' then
      raise exception 'unsafe track' using errcode='22023';
    end if;
    x:=(p->>0)::integer; y:=(p->>1)::integer; t:=(p->>2)::integer;
    if (prev=-1 and t<>0) or t<=prev or (prev>=0 and
      sqrt((x-px::numeric)^2+(y-py::numeric)^2)>300::numeric*(t-prev)+2) then
      raise exception 'invalid movement' using errcode='22023';
    end if;
    prev:=t; px:=x; py:=y;
  end loop;
  if prev<>(r->>'seconds')::integer then
    raise exception 'incomplete replay' using errcode='22023';
  end if;
  elapsed:=prev;
  if n>1 then
    -- Server-recorded first departure to last arrival, with no membership change.
    receipt_id:=(p_proof->>'receipt')::uuid;
    -- The proof lists avatars in p_owners order. The receipt can use a
    -- different order, but each owner must match the same unique avatar.
    avatars:=array(select jsonb_array_elements_text(p_proof->'avatars')::uuid);
    if p_proof->'rosterAtStart' is distinct from to_jsonb(roster)
      or p_proof->'rosterAtEnd' is distinct from to_jsonb(roster)
      or p_proof->'stable' is distinct from 'true'::jsonb
      or cardinality(avatars)<>n or (select count(distinct av) from unnest(avatars) av)<>n
      or not exists (select 1 from public.adventure_party_summits s
        where s.id=receipt_id and s.summit=r->>'to' and cardinality(s.members)=n
          and cardinality(s.owners)=n
          and not exists (
            select * from unnest(p_owners,avatars)
            except select * from unnest(s.owners,s.members)
          )) then
      raise exception 'unverified team' using errcode='22023';
    end if;
    elapsed:=floor(((p_proof->>'lastArrivalMs')::bigint-(p_proof->>'firstDepartureMs')::bigint)*3.25/1000);
    if elapsed is null or elapsed<=0 then raise exception 'invalid team clock' using errcode='22023'; end if;
  end if;
  insert into public.adventure_record_teams(owners) values(roster)
    on conflict (owners) do nothing;
  select team_id into team from public.adventure_record_teams where owners=roster;
  -- Explicit allow-list. A new replay field cannot silently become public.
  record_summary:=jsonb_build_object(
    'kind',r->'kind','from',r->'from','to',r->'to','startName',r->'startName','finishName',r->'finishName',
    'via',r->'via','route',r->'route',
    'at',case when n>1 then to_jsonb((p_proof->>'firstDepartureMs')::bigint/1000) else r->'at' end,
    'seconds',elapsed,'metres',r->'metres','ascent',r->'ascent',
    'catalogue',p_proof->'catalogue','passportPct',case
      when n=1 and (p_proof->>'visited')::integer between 0 and 624 then round((p_proof->>'visited')::integer*100.0/624,1)
      end,'conditions',jsonb_build_object(
      'team',n,'weather',conditions->'weather','temperature',conditions->'temperature','wind',conditions->'wind',
      'light',conditions->'light','partial',conditions->'partial','snowM',conditions->'snowM','unknownM',conditions->'unknownM'
    ));
  insert into public.adventure_attempts(source,team_id,label,aliases,summary,weight_g,trace,receipt)
    values (r->>'id',team,array_to_string(p_names,' · '),
      array(select z.alias from unnest(p_owners,p_names) z(owner_id,alias) order by z.owner_id),
      record_summary,(r->>'packG')::integer,
      case when n=1 and r->>'kind'<>'endurance' then positions else '[]'::jsonb end,receipt_id)
    on conflict (source) do nothing returning id into result_id;
  if result_id is null then
    select id into result_id from public.adventure_attempts
      where source=r->>'id' and team_id=team and summary=record_summary;
    if result_id is null then raise exception 'conflicting replay' using errcode='22023'; end if;
    return result_id;
  end if;
  foreach person in array roster loop
    insert into public.adventure_record_votes(attempt,owner_id) values(result_id,person);
  end loop;
  return result_id;
end;
$$;
revoke all on function public.adventure_accept_replay(uuid[],text[],jsonb) from public,anon,authenticated;

-- Only the owner can change a vote. Every change advances the revision
-- checked by other devices. A retry of the original replay never resets it.
create function public.adventure_records(p_owner uuid,p_action text default 'list',p_id uuid default null,
  p_revision bigint default null) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  uid uuid:=auth.uid();
  entry public.adventure_attempts%rowtype;
  conflict boolean:=false;
  available boolean;
  response jsonb;
begin
  if uid is null or uid is distinct from p_owner or not exists(
    select 1 from auth.identities where user_id=uid and provider in ('custom:strava','custom:coros')
  ) then raise exception 'not an adventure account' using errcode='42501'; end if;
  if p_action in ('trace','check') then
    select a.* into entry from public.adventure_attempts a
      join public.adventure_record_teams t on t.team_id=a.team_id
      where a.id=p_id and a.revision=p_revision and cardinality(t.owners)=1
        and a.summary->>'kind'<>'endurance'
        and exists(select from public.adventure_record_votes v where v.attempt=a.id and v.result and v.ghost);
    available:=found;
    if not available or p_action='check' then return jsonb_build_object('available',available); end if;
    return jsonb_build_object('trace',entry.trace,'from',entry.summary->'from','to',entry.summary->'to');
  elsif p_action in ('publish','remove','share','hide','weight','private') then
    select a.* into entry from public.adventure_attempts a
      join public.adventure_record_votes v on v.attempt=a.id
      where a.id=p_id and v.owner_id=uid for update of a;
    if not found then raise exception 'not your result' using errcode='42501'; end if;
    if entry.revision is distinct from p_revision then
      conflict:=true;
    else
      if p_action='share' and entry.summary->>'kind'='endurance' then
        raise exception 'private expedition trace' using errcode='22023';
      end if;
      if p_action in ('share','weight') and
        (entry.summary->'conditions'->>'team'<>'1' or not exists(
           select from public.adventure_record_votes where attempt=p_id and owner_id=uid and result
        )) then raise exception 'private result' using errcode='22023'; end if;
      update public.adventure_record_votes set
        result=case p_action when 'publish' then true when 'remove' then false else result end,
        ghost=case when p_action='share' then true when p_action in ('remove','hide') then false else ghost end,
        weight=case when p_action='weight' then true when p_action in ('remove','private') then false else weight end
        where attempt=p_id and owner_id=uid;
      update public.adventure_attempts set revision=revision+1 where id=p_id;
    end if;
  elsif p_action is distinct from 'list' then
    raise exception 'unknown operation' using errcode='22023';
  end if;
  with approved as (
    select a.id,a.team_id,a.revision,a.label,a.aliases,a.summary,a.weight_g,
      count(*) filter(where v.result) as approval_count,
      count(*)=cardinality(t.owners) and bool_and(v.result) as published,
      bool_and(v.ghost) as shared,bool_and(v.weight) as weighed,bool_or(v.owner_id=uid) as mine,
      bool_or(v.result and v.owner_id=uid) as consent
    from public.adventure_attempts a join public.adventure_record_teams t on t.team_id=a.team_id
    join public.adventure_record_votes v on v.attempt=a.id
    group by a.id,t.owners
  ), views as (
    select *,summary||jsonb_build_object('id',id,'revision',revision,'name',label,
      'runner',team_id,'mine',mine,'published',published,'ghost',published and shared) as common
      from approved where published or mine
  ), ascents as (
    -- One entry per public summit and participant, including shared climbs.
    -- Per-response ordinals let clients count distinct summits without IDs.
    select p.person,p.alias,v.summary->>'catalogue' as catalogue,v.summary->>'to' as summit,
      (v.summary->>'at')::bigint as departed
    from views v join public.adventure_record_teams t on t.team_id=v.team_id
    cross join lateral unnest(t.owners,v.aliases) p(person,alias)
    where v.published and v.summary->>'kind'='summit'
  ), explorers as (
    select dense_rank() over(order by person) as runner,person=uid as mine,
      (array_agg(alias order by departed desc,alias))[1] as name,catalogue,summit,count(*) as count
    from ascents group by person,catalogue,summit
  )
  select jsonb_build_object('conflict',conflict,
    'explorers',coalesce((select jsonb_agg(to_jsonb(e) order by runner,catalogue,summit) from explorers e),'[]'),
    'counts',coalesce((select jsonb_object_agg(summit,people) from (
      select summit,count(distinct person) as people from ascents group by summit
    ) c),'{}'),
    'board',coalesce(jsonb_agg(common||case when weighed then jsonb_build_object('packG',weight_g) else '{}'::jsonb end
      order by id)
      filter(where published),'[]'),
    'mine',coalesce(jsonb_agg(common||jsonb_build_object('consent',consent,'traceConsent',shared,
      'weightConsent',weighed,'approvalCount',approval_count) ||
      case when summary->'conditions'->>'team'='1' then jsonb_build_object('packG',weight_g)
      else '{}'::jsonb end order by id) filter(where mine),'[]')) into response from views;
  return response;
end;
$$;
revoke all on function public.adventure_records(uuid,text,uuid,bigint) from public,anon;
grant execute on function public.adventure_records(uuid,text,uuid,bigint) to authenticated;
commit;
