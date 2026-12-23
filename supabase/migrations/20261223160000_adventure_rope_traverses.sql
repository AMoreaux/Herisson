-- Each replay supplies its own ordered stamps and active clock. Summit
-- arrivals and rewards remain independent of a multi-night traverse.
begin;
create table adventure_private.traverse_arrivals (
    owner_id uuid primary key references adventure_private.live on delete cascade,
    party uuid not null references adventure_private.epochs on delete cascade,
    avatar uuid not null, epoch uuid not null, alias text not null, proof jsonb not null
);
create index on adventure_private.traverse_arrivals(party);
revoke all on adventure_private.traverse_arrivals from public, anon, authenticated;

-- The summit verifier needs only the latest continuous window. Retain the
-- earlier time intervals (no positions) for traverses split by long rests.
alter table adventure_private.links add column prior int8multirange not null default '{}';
create function adventure_private.keep_link_window() returns trigger
language plpgsql set search_path='' as $$
begin
    if new.first_ms > old.last_ms and old.last_ms>old.first_ms then
        new.prior:=old.prior + int8multirange(int8range(old.first_ms-15000,old.last_ms+15000,'[]'));
    end if;
    return new;
end $$;
create trigger keep_link_window before update on adventure_private.links
for each row execute function adventure_private.keep_link_window();

-- Called under the same advisory lock as the authoritative live write.
-- A roster change or untying deletes the epoch and all pending evidence.
create function adventure_private.finish_traverse(g uuid, token text, n int)
returns integer language plpgsql set search_path='' as $$
declare
    owners_sorted uuid[];
    aliases_sorted text[];
    slowest jsonb;
    departure bigint;
    required int8multirange;
    team uuid;
    attempt_id uuid;
    result jsonb;
begin
    if n not between 2 and 4 then return 0; end if;
    select array_agg(m.owner_id order by m.owner_id),array_agg(a.alias order by m.owner_id),
        (array_agg(a.proof->'result' order by (a.proof->>'ticks')::bigint desc,m.owner_id))[1],
        min((a.proof->>'firstDepartureMs')::bigint)
      into owners_sorted,aliases_sorted,slowest,departure
      from public.adventure_party_members m
      join adventure_private.traverse_arrivals a using(owner_id,avatar,party)
      where m.party=g and a.epoch=token::uuid and m.tied
      having count(*)=n and count(distinct a.proof->'checks')=1
        and count(distinct a.proof#>>'{result,id}')=n;
    if slowest is null or not exists(select from adventure_private.epochs
        where party=g and epoch=token::uuid and invalid_ms<departure) then return 0; end if;

    -- Each control must have been reached by everyone within one minute.
    if exists (
        select from adventure_private.traverse_arrivals a
        cross join lateral jsonb_array_elements_text(a.proof#>'{result,gates}') with ordinality t(ms,k)
        where a.party=g group by k having count(*)<>n or max(ms::bigint)-min(ms::bigint)>60000
    ) then return 0; end if;

    -- Require server-measured overlap for every adjacent pair during all
    -- walking intervals. A whole night in a refuge needs no moving samples.
    select range_agg(int8range((w->>0)::bigint,(w->>1)::bigint,'[]')) into required
      from adventure_private.traverse_arrivals a
      cross join lateral jsonb_array_elements(a.proof#>'{result,movement}') w where a.party=g;
    if required is null or exists(
        select from (
            select owner_id a,lead(owner_id) over(order by ordinal) b
            from public.adventure_party_members where party=g
        ) pairs where b is not null and not exists(
            select from adventure_private.links l where l.party=g
              and l.left_id=least(a,b) and l.right_id=greatest(a,b)
              and (l.prior + case when l.last_ms>l.first_ms then
                int8multirange(int8range(l.first_ms-15000,l.last_ms+15000,'[]'))
                else '{}'::int8multirange end) @> required
        )
    ) then return 0; end if;

    insert into public.adventure_record_teams(owners) values(owners_sorted) on conflict(owners) do nothing;
    select team_id into team from public.adventure_record_teams where owners=owners_sorted;
    -- Same summary allow-list and unanimous votes as a collective summit.
    -- No individual pack, coordinates, active intervals or owner identifiers.
    result:=jsonb_build_object('kind','traverse','from',slowest->'from','to',slowest->'to',
        'startName',slowest->'startName','finishName',slowest->'finishName',
        'via',slowest->'via','route',slowest->'route','at',departure/1000,
        'seconds',slowest->'seconds','metres',slowest->'metres','ascent',slowest->'ascent',
        'catalogue','2026-12-17','conditions',jsonb_build_object('team',n,'partial',true));
    insert into public.adventure_attempts(source,team_id,label,aliases,summary,weight_g,trace)
      values('rope:'||(slowest->>'id'),team,array_to_string(aliases_sorted,' · '),aliases_sorted,result,0,'[]')
      on conflict(source) do nothing returning id into attempt_id;
    delete from adventure_private.traverse_arrivals where party=g;
    if attempt_id is null then return 0; end if;
    insert into public.adventure_record_votes(attempt,owner_id)
        select attempt_id,member from unnest(owners_sorted) member;
    return 1;
end $$;

create function adventure_private.store_traverse(player uuid, avatar_id uuid, g uuid,
    token text, n int, nickname text, proof jsonb) returns void language plpgsql set search_path='' as $$
declare
    r jsonb:=proof->'result';
    controls jsonb:=jsonb_build_array(r->'from')||(r->'via')||jsonb_build_array(r->'to');
    gates jsonb:=r->'gates';
    previous bigint:=-1;
    prev_tick bigint:=-1;
    i int;
    t bigint;
    tick bigint;
begin
    if n not between 2 and 4 or proof->>'start' is distinct from 'replayed-v1'
       or proof->>'rules' is distinct from '1' or proof->>'terrain' is distinct from 'maladeta-4'
       or proof->>'catalogue' is distinct from '2026-12-17'
       or r->>'kind' is distinct from 'traverse' or nullif(r->>'id','') is null
       or (proof->>'members')::int is distinct from n or (r#>>'{conditions,team}')::int is distinct from n
       or r#>'{conditions,changed}' is distinct from 'false'::jsonb
       or controls is distinct from proof->'checks' or jsonb_array_length(controls) not in (3,4,6)
       or (select count(distinct id) from jsonb_array_elements_text(controls) id
             where id ~ '^refuge:(way|node)/[0-9]+$')<>jsonb_array_length(controls)
       or jsonb_array_length(r->'route') is distinct from jsonb_array_length(controls)-2
       or jsonb_array_length(gates) is distinct from jsonb_array_length(controls)
       or jsonb_array_length(r->'trace') is distinct from jsonb_array_length(controls)
       or (gates->0) is distinct from proof->'firstDepartureMs'
       or (gates->-1) is distinct from proof->'lastArrivalMs'
       or coalesce(jsonb_array_length(r->'movement'),0)=0
       or coalesce((r->>'metres')::numeric,0)<=0 or coalesce((r->>'ascent')::numeric,-1)<0
       or (r->'seconds') is distinct from proof->'ticks' then
        raise exception 'invalid rope traverse' using errcode='22023';
    end if;
    for i in 0..jsonb_array_length(controls)-1 loop
        t:=(gates->>i)::bigint;
        tick:=(r->'trace'->i->>2)::bigint;
        if t is null or t<=previous or tick is null or tick<=prev_tick or (i=0 and tick<>0) then
            raise exception 'invalid rope control' using errcode='22023';
        end if;
        previous:=t;
        prev_tick:=tick;
    end loop;
    if prev_tick is distinct from (proof->>'ticks')::bigint or exists(
        select from jsonb_array_elements(r->'movement') w where
          not coalesce((w->>0)::bigint between (gates->>0)::bigint and (w->>1)::bigint
            and (w->>1)::bigint<=previous,false)
    ) then raise exception 'invalid rope clock' using errcode='22023'; end if;
    -- Only times are needed for matching. No coordinates or pack data
    -- need to wait in the staging row for the other players to arrive.
    insert into adventure_private.traverse_arrivals values(player,g,avatar_id,token::uuid,nickname,
        jsonb_set(proof,'{result}',r-'trace'-'packG'))
      on conflict(owner_id) do update set party=excluded.party,avatar=excluded.avatar,
        epoch=excluded.epoch,alias=excluded.alias,proof=excluded.proof;
end $$;
revoke all on function adventure_private.keep_link_window(),
    adventure_private.store_traverse(uuid,uuid,uuid,text,int,text,jsonb),
    adventure_private.finish_traverse(uuid,text,int) from public,anon,authenticated;

-- Preserve the existing transaction, credentials, replay nonce and belay checks.
do $migration$
declare
    body text:=pg_get_functiondef('public.adventure_verified_step(uuid,uuid,jsonb)'::regprocedure);
    updated text;
begin
    updated:=replace(body,
      $old$elsif proof#>>'{result,kind}'='summit'$old$,
      $new$elsif proof#>>'{result,kind}'='traverse' then
            perform adventure_private.store_traverse(p_owner,p_avatar,g,token,n,name,proof);
        elsif proof#>>'{result,kind}'='summit'$new$);
    if updated=body then raise exception 'Unexpected verified proof dispatch'; end if;
    body:=updated;
    updated:=replace(body,
      $old$total:=total+adventure_private.finish(g,token,n);$old$,
      $new$total:=total+adventure_private.finish(g,token,n)+adventure_private.finish_traverse(g,token,n);$new$);
    if updated=body then raise exception 'Unexpected party verification'; end if;
    execute updated;
end
$migration$;
commit;
