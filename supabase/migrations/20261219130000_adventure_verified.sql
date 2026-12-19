-- The player JWT and the dedicated server capability are both required.
-- Ordinary saves are a source of avatar identity and display name only.
begin;
create schema adventure_private;
revoke all on schema adventure_private from public,anon,authenticated;
create table adventure_private.config (
    singleton boolean primary key default true check(singleton),
    digest text not null check(length(digest)=64)
);
create table adventure_private.live (
    owner_id uuid primary key references public.adventure_saves(owner_id) on delete cascade,
    avatar uuid not null, revision bigint not null, nonce uuid not null,
    at_ms bigint not null, credit numeric not null check (credit between 0 and 1000),
    display jsonb not null, checkpoint text not null check(octet_length(checkpoint)<=8000000),
    accepted integer not null, inventory jsonb not null,
    ticket uuid not null default gen_random_uuid(), award jsonb
);
create table adventure_private.arrivals (
    owner_id uuid primary key references adventure_private.live on delete cascade,
    avatar uuid not null, roster text not null, alias text not null, proof jsonb not null
);
-- Only the most recent movement window is needed to compare neighbours.
-- No public access and no link to the public ghost of any team member.
create table adventure_private.tracks (
    owner_id uuid primary key references adventure_private.live on delete cascade,
    epoch uuid not null, points jsonb not null
);
-- A leave and rejoin cannot be hidden between two heartbeats. Changes to
-- leadership alone leave the set of members, and therefore the clock, intact.
create table adventure_private.epochs (party uuid primary key, epoch uuid not null, invalid_ms bigint default 0);
create table adventure_private.links (
    party uuid not null references adventure_private.epochs on delete cascade,
    left_id uuid not null, right_id uuid not null, first_ms bigint not null, last_ms bigint not null,
    primary key(party,left_id,right_id)
);
create function adventure_private.bump() returns trigger
language plpgsql security definer set search_path='' as $$
declare g uuid:=coalesce(new.party,old.party);
begin
    if tg_op='UPDATE' and old.tied=new.tied then return null; end if;
    delete from adventure_private.epochs where party=g;
    if exists(select from public.adventure_party_members where party=g) then
        insert into adventure_private.epochs values(g,gen_random_uuid());
    end if;
    return null;
end $$;
create trigger adventure_epoch after insert or delete or update of tied on public.adventure_party_members
for each row execute function adventure_private.bump();
insert into adventure_private.epochs select party,gen_random_uuid()
from (select distinct party from public.adventure_party_members) groups;
create function adventure_private.reset() returns trigger
language plpgsql security definer set search_path='' as $$
begin
    if new.adventure_id<>old.adventure_id then
        delete from adventure_private.live where owner_id=old.owner_id;
    end if;
    return null;
end $$;
create trigger adventure_reset_verified after update of adventure_id on public.adventure_saves
for each row execute function adventure_private.reset();

-- An ordinary party receipt is necessary, never sufficient. Match one
-- independent authoritative crossing per member, in the same epoch.
create function adventure_private.tether(g uuid, token text, player uuid, samples jsonb, slack float8, ms bigint)
returns void language plpgsql set search_path='' as $$
declare
    last_points jsonb;
    latest bigint;
begin
    if jsonb_array_length(samples)=0 then return; end if;
    select points into last_points from adventure_private.tracks where owner_id=player and epoch=token::uuid;
    insert into adventure_private.tracks values(player,token::uuid,
        (select jsonb_agg(p) from jsonb_array_elements(coalesce(last_points,'[]')||samples) p
            where (p->>0)::bigint>=ms-20000))
    on conflict(owner_id) do update set epoch=excluded.epoch,points=excluded.points;
    -- Match the overlap at the actual sample times. Interpolate only
    -- between two server-simulated steps, never from broadcast poses.
    with roster as (
        select owner_id,row_number() over(order by ordinal) k from public.adventure_party_members where party=g
    ), ticks as (
        select r.k,r.owner_id,(p->>0)::bigint t,(p->>1)::float8 x,(p->>2)::float8 y
        from roster r join adventure_private.tracks q using(owner_id)
        cross join lateral jsonb_array_elements(q.points) p where q.epoch=token::uuid
    ), pieces as (
        select *,lead(t) over w t2,lead(x) over w x2,lead(y) over w y2
        from ticks window w as(partition by k order by t)
    )
    , checks as (
        select least(a.owner_id,b.owner_id) p,greatest(a.owner_id,b.owner_id) q,b.t,
            point(b.x,b.y)<->point(a.x+(a.x2-a.x)*(b.t-a.t)/nullif(a.t2-a.t,0),
                a.y+(a.y2-a.y)*(b.t-a.t)/nullif(a.t2-a.t,0)) gap
        from pieces a join ticks b on abs(a.k-b.k)=1
            and b.t between a.t and a.t2 and a.t2-a.t between 1 and 1500
        where a.owner_id=player or b.owner_id=player
    ), coverage as (
        insert into adventure_private.links as l
            select g,p,q,min(t),max(t) from checks group by p,q
        on conflict (party,left_id,right_id) do update set
            first_ms=case when excluded.first_ms-l.last_ms>20000 then excluded.first_ms else l.first_ms end,
            last_ms=greatest(l.last_ms,excluded.last_ms)
    )
    select max(t) into latest from checks where gap>slack+0.01;
    if latest is not null then
        update adventure_private.epochs set invalid_ms=greatest(invalid_ms,latest) where party=g;
    end if;
end $$;

create function adventure_private.finish(g uuid, token text, n int)
returns integer language plpgsql set search_path='' as $$
declare
    team uuid[];
    avatars uuid[];
    aliases text[];
    proof jsonb;
    first_departure bigint;
    last_arrival bigint;
    receipt_id uuid;
    aggregate_conditions jsonb;
begin
    select array_agg(m.owner_id order by m.owner_id),array_agg(m.avatar order by m.owner_id),
        array_agg(a.alias order by m.owner_id),(array_agg(a.proof order by (a.proof->>'lastArrivalMs')::bigint desc))[1],
        min((a.proof->>'firstDepartureMs')::bigint),max((a.proof->>'lastArrivalMs')::bigint)
      into team,avatars,aliases,proof,first_departure,last_arrival
      from public.adventure_party_members m join adventure_private.arrivals a
          on a.owner_id=m.owner_id and a.avatar=m.avatar and a.roster=token
      where m.party=g
      having count(*)=n and count(distinct a.proof->'checks')=1
        and max((a.proof->>'lastArrivalMs')::bigint)-min((a.proof->>'lastArrivalMs')::bigint)<=60000;
    if proof is null or exists(select from adventure_private.epochs where party=g and invalid_ms>=first_departure)
        then return 0; end if;
    -- A missing interval is not evidence that the rope was slack. Require
    -- an overlapping server window for each adjacent pair across this leg.
    if exists(
        select from (
            select owner_id a,lead(owner_id) over(order by ordinal) b
            from public.adventure_party_members where party=g
        ) pairs where b is not null and not exists(
            select from adventure_private.links l where l.party=g
                and l.left_id=least(a,b) and l.right_id=greatest(a,b)
                and l.first_ms<=first_departure+15000 and l.last_ms>=last_arrival-15000
        )
    ) then return 0; end if;
    select id into receipt_id from public.adventure_party_summits s
        where s.party=g and s.summit=proof#>>'{result,to}' and s.owners @> team
            and cardinality(s.owners)=n and s.members @> avatars
            and abs(extract(epoch from s.at)*1000-last_arrival)<=60000
            and not exists(select from public.adventure_attempts r where r.receipt=s.id)
        order by s.at desc limit 1;
    if receipt_id is null then return 0; end if;
    -- Retain the last finisher's measured distances. Condition ranges and
    -- weather flags, however, include every member of the timed traversal.
    select jsonb_build_object(
        'weather',bit_or((c->>'weather')::int),'light',bit_or((c->>'light')::int),
        'partial',bool_or((c->>'partial')::boolean),
        'wind',case when count(c#>>'{wind,0}')>0 then
            jsonb_build_array(min((c#>>'{wind,0}')::float8),max((c#>>'{wind,1}')::float8)) end,
        'temperature',case when count(c#>>'{temperature,0}')>0 then
            jsonb_build_array(min((c#>>'{temperature,0}')::float8),max((c#>>'{temperature,1}')::float8)) end)
    into aggregate_conditions from (
        select a.proof#>'{result,conditions}' c from adventure_private.arrivals a where owner_id=any(team)
    ) readings;
    proof:=jsonb_set(proof,'{result,conditions}',(proof#>'{result,conditions}')||aggregate_conditions);
    perform public.adventure_accept_replay(team,aliases,proof||jsonb_build_object(
        'avatars',avatars,'receipt',receipt_id,'rosterAtStart',team,'rosterAtEnd',team,
        'stable',true,'firstDepartureMs',first_departure,'lastArrivalMs',last_arrival));
    update adventure_private.live l set ticket=gen_random_uuid(),
        award=jsonb_build_object('self',l.avatar,'confirmed',true,'approved',proof#>>'{result,to}',
            'members',(select jsonb_agg(jsonb_build_object('id',x)) from unnest(avatars) x),
            'receipt',receipt_id,'minimum',n,'rope',30)
        where l.owner_id=any(team);
    delete from adventure_private.arrivals where owner_id=any(team);
    return 1;
end $$;

-- Ordinary gifts remain possible outside a verified journey. Mirror only
-- real, accepted exchanges between two attested inventories, atomically.
-- Never use a private save as proof that the donor owned a ration or rope.
alter function public.adventure_exchange(public.adventure_party_offers,text,bigint,boolean)
    rename to adventure_exchange_saves;
create function public.adventure_exchange(
    offer public.adventure_party_offers, target text, expected bigint, returning_rope boolean
) returns void language plpgsql security definer set search_path='' as $$
declare
    donor adventure_private.live%rowtype;
    receiver adventure_private.live%rowtype;
    kind text:=case when returning_rope then 'return' else offer.kind end;
    a jsonb;
    b jsonb;
begin
    perform public.adventure_exchange_saves(offer,target,expected,returning_rope);
    select l.* into donor from adventure_private.live l join public.adventure_party_members m
        using(owner_id,avatar) where m.party=offer.party and m.avatar=offer.sender for update of l;
    select l.* into receiver from adventure_private.live l join public.adventure_party_members m
        using(owner_id,avatar) where m.party=offer.party and m.avatar=offer.recipient for update of l;
    if donor.owner_id is null or receiver.owner_id is null then return; end if;
    if not returning_rope and (
        point((donor.display#>>'{position,0}')::float8,(donor.display#>>'{position,1}')::float8)
        <->point((receiver.display#>>'{position,0}')::float8,(receiver.display#>>'{position,1}')::float8)>5
        or least(donor.at_ms,receiver.at_ms)<extract(epoch from clock_timestamp())*1000-30000
    ) then return; end if;
    begin
        a:=public.adventure_transfer_pack(donor.inventory,kind,offer.item,false);
        b:=public.adventure_transfer_pack(receiver.inventory,kind,
            case when kind='water' then target else offer.item end,true);
    exception when raise_exception then return;
    end;
    update adventure_private.live set inventory=case when owner_id=donor.owner_id then a else b end,
        ticket=gen_random_uuid() where owner_id in (donor.owner_id,receiver.owner_id);
end $$;
revoke all on function public.adventure_exchange(public.adventure_party_offers,text,bigint,boolean)
    from public,anon,authenticated;

create function public.adventure_verified(p_owner uuid,p_avatar uuid,p_write jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
    supplied text:=current_setting('request.headers',true)::jsonb->>'x-adventure-secret';
    t timestamptz;
    ms bigint;
    name text;
    live adventure_private.live%rowtype;
    g uuid;
    token text:='solo';
    n int:=1;
    ready boolean;
    ropes int;
    proof jsonb;
    total int:=0;
    response jsonb;
begin
    if supplied is null or length(supplied)<>64 or not exists(
        select from adventure_private.config where digest=encode(sha256(convert_to(supplied,'UTF8')),'hex'))
       or auth.uid() is distinct from p_owner or not exists(
         select from auth.identities where user_id=p_owner and provider in ('custom:strava','custom:coros')) then
        raise insufficient_privilege using message='Access denied';
    end if;
    -- Serialize only the short commit section with changes of party.
    if p_write is not null then perform pg_advisory_xact_lock(19632,11); end if;
    select left(trim(payload::json#>>'{avatar,name}'),24) into name
        from public.adventure_saves where owner_id=p_owner and party_avatar=p_avatar::text for share;
    if not found then return '{"error":"avatar"}'; end if;
    name:=coalesce(nullif(name,''),'Aventurier');
    t:=clock_timestamp();
    ms:=floor(extract(epoch from t)*1000);
    select * into live from adventure_private.live where owner_id=p_owner;
    select party into g from public.adventure_party_members
        where owner_id=p_owner and avatar=p_avatar;
    if g is not null then
        select count(*),bool_and(m.tied and m.harness and m.seen>t-interval '3 seconds'
            and m.denied_from is null and m.equipped and l.avatar=m.avatar
            and coalesce((l.display#>>'{equipment,harness}')::boolean,false)
            and point(m.x,m.y)<->point((l.display#>>'{position,0}')::float8,
                (l.display#>>'{position,1}')::float8)<=45),
            count(*) filter(where m.rope and (l.display#>>'{equipment,rope}')::int>0)
          into n,ready,ropes
          from public.adventure_party_members m left join adventure_private.live l using(owner_id)
          where m.party=g;
        if n between 2 and 4 and ready and ropes>0 and not exists(
            select from (select point(x,y) p,lag(point(x,y)) over (order by ordinal) q
                from public.adventure_party_members where party=g) links
                where p<->q>30.0*ropes/(n-1)
        ) then
            select epoch::text into token from adventure_private.epochs where party=g;
        else n:=1;
        end if;
    end if;
    response:=jsonb_build_object('revision',coalesce(live.revision,0),'nonce',live.nonce,
        'display',live.display,'accepted',live.accepted);
    if p_write is null then
        return response||jsonb_build_object('team',n,'roster',token,'now',ms,'at',live.at_ms,
            'credit',live.credit,'previous',live.checkpoint,
            'inventory',live.inventory,'award',live.award,'ticket',live.ticket);
    end if;
    if (p_write->>'nonce')::uuid=live.nonce then return response; end if;
    if (p_write->>'revision')::bigint is distinct from coalesce(live.revision,0)
        or (p_write->>'at')::bigint not between greatest(ms-30000,coalesce(live.at_ms,0)) and ms
        or p_write->>'roster' is distinct from token or (p_write->>'team')::int is distinct from n then
        return '{"error":"conflict"}';
    end if;
    if (p_write->>'ticket')::uuid is distinct from live.ticket then return '{"error":"ticket"}'; end if;
    insert into adventure_private.live(owner_id,avatar,revision,nonce,at_ms,credit,display,checkpoint,accepted,inventory) values (p_owner,p_avatar,coalesce(live.revision,0)+1,
        (p_write->>'nonce')::uuid,(p_write->>'at')::bigint,(p_write->>'credit')::numeric,
        p_write->'display',p_write->>'previous',0,p_write->'inventory')
    on conflict(owner_id) do update set revision=excluded.revision,nonce=excluded.nonce,
        at_ms=excluded.at_ms,credit=excluded.credit,display=excluded.display,
        checkpoint=excluded.checkpoint,accepted=0,inventory=excluded.inventory,award=null;
    if n=1 then
        delete from adventure_private.arrivals where owner_id=p_owner;
        delete from adventure_private.tracks where owner_id=p_owner;
    else
        perform adventure_private.tether(g,token,p_owner,coalesce(p_write->'positions','[]'),30.*ropes/(n-1),ms);
    end if;
    for proof in select value from jsonb_array_elements(p_write->'proofs') loop
        if n=1 then
            perform public.adventure_accept_replay(array[p_owner],array[name],proof);
            total:=total+1;
        elsif proof#>>'{result,kind}'='summit' and (proof->>'members')::int=n then
            insert into adventure_private.arrivals values(p_owner,p_avatar,token,name,proof)
            on conflict(owner_id) do update set avatar=excluded.avatar,roster=token,alias=excluded.alias,proof=excluded.proof;
        end if;
    end loop;
    if n>1 then total:=total+adventure_private.finish(g,token,n); end if;
    update adventure_private.live set accepted=total where owner_id=p_owner;
    return jsonb_build_object('revision',coalesce(live.revision,0)+1,'accepted',total,'display',p_write->'display');
end $$;
revoke all on function public.adventure_verified(uuid,uuid,jsonb) from public,anon;
grant execute on function public.adventure_verified(uuid,uuid,jsonb) to authenticated;
commit;
