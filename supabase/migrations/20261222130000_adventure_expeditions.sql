-- A shared goal belongs to the private group, independently of its rope.
-- No client-reported expedition state grants a passage, receipt or drops.
begin;
create table public.adventure_expeditions (
    party uuid primary key,
    id uuid not null default gen_random_uuid(),
    goal text not null,
    origin text not null,
    phase text not null default 'preparing',
    participants jsonb not null default '{}'
);
alter table public.adventure_expeditions enable row level security;
revoke all on public.adventure_expeditions from public, anon, authenticated;

create function public.adventure_expedition_leave()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
    if not exists (select from public.adventure_party_members where party=old.party) then
        delete from public.adventure_expeditions where party=old.party;
    else
        update public.adventure_expeditions set participants=participants-old.avatar::text,
            phase=case when phase='live' and (
                select count(*) from jsonb_each(participants-old.avatar::text)
                where value->>'state'<>'withdrawn'
            )<2 then 'interrupted' else phase end
        where party=old.party;
    end if;
    return old;
end $$;
revoke all on function public.adventure_expedition_leave() from public, anon, authenticated;
create trigger adventure_expedition_leave after delete on public.adventure_party_members
    for each row execute function public.adventure_expedition_leave();

-- Keep the existing session checks, position checks and transaction lock.
alter function public.adventure_party(uuid,uuid,jsonb,jsonb) rename to adventure_party_step;
revoke all on function public.adventure_party_step(uuid,uuid,jsonb,jsonb) from public, anon, authenticated;
create function public.adventure_party(
    p_session uuid, p_avatar uuid, p_step jsonb, p_action jsonb default '{}'
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
    op text := p_action->>'op';
    special boolean := op in ('preview','propose','ready','unready','launch','cancel','decline');
    action jsonb := case when special then '{"op":"ping"}'::jsonb else p_action end;
    result jsonb;
    team uuid;
    player text := p_avatar::text;
    lead boolean;
    trip public.adventure_expeditions;
    prior public.adventure_expeditions;
    room text := p_step->>'room';
    goal_id text := p_action->>'goal';
    quest text := nullif(p_step->>'quest','');
    progress jsonb;
    stage text;
    eligible boolean;
    everyone boolean;
    remaining integer;
begin
    result := public.adventure_party_step(p_session,p_avatar,p_step,action);
    team := (result->>'party')::uuid;
    -- The public invitation contains only the nonce. Reveal the objective
    -- solely to its recipient while the invitation remains valid.
    if op='preview' then
        select e.* into trip from public.adventure_party_offers o
          join public.adventure_expeditions e on e.party=o.party
          where o.nonce=(p_action->>'nonce')::uuid and o.recipient=p_avatar
            and o.sender=(p_action->>'sender')::uuid and o.kind='invite'
            and o.accepted is null and o.expires>clock_timestamp()
            and e.phase='preparing' and e.origin=room;
        return result || jsonb_build_object('invitedGoal',trip.goal);
    end if;
    if op='propose' and team is null then
        team := gen_random_uuid();
        insert into public.adventure_party_members(owner_id,avatar,party,ordinal,x,y,seen)
            values(auth.uid(),p_avatar,team,1,(p_step->>'x')::float,(p_step->>'y')::float,clock_timestamp());
        result := public.adventure_party_step(p_session,p_avatar,p_step,action);
    end if;
    if team is null and not coalesce(special,false) then return result; end if;
    lead := result->>'leader'=player;
    select * into trip from public.adventure_expeditions where party=team;
    if op='propose' then
        if not lead or trip.id is not null then raise exception 'Seul le chef peut proposer un nouvel objectif.'; end if;
        if coalesce(room,'') !~ '^refuge:[A-Za-z0-9/_:-]{1,100}$' or quest is not null
           or coalesce(goal_id,'') !~ '^(isard|dplus1500|[a-z]+:[A-Za-z0-9/_:-]{1,100})$' then
            raise exception 'Choisis un objectif au refuge sans expédition active.';
        end if;
        insert into public.adventure_expeditions(party,goal,origin) values(team,goal_id,room) returning * into trip;
    elsif special and (trip.id is null or trip.id::text is distinct from p_action->>'trip') then
        raise exception 'Cette expédition a changé.';
    end if;
    if trip.id is null then return result; end if;
    if op='cancel' then
        if not lead or trip.phase='live' then raise exception 'Action réservée au chef avant ou après le départ.'; end if;
        delete from public.adventure_expeditions where party=team;
        return result;
    end if;
    prior := trip;
    progress := trip.participants->player;
    stage := progress->>'state';
    if trip.phase<>'preparing' and (op='invite' or progress is null) then
        raise exception 'Le groupe est déjà parti.';
    end if;
    if op in ('ready','unready','launch') and trip.phase<>'preparing' then
        raise exception 'Préparation terminée.';
    end if;
    if trip.phase='preparing' then
        eligible := room is not distinct from trip.origin and quest is null and p_step->>'available'='true'
            and jsonb_typeof(p_step#>'{success,0}')='number';
        if op='ready' and eligible is not true then
            raise exception 'Rejoins le refuge de départ et vérifie ton objectif.';
        end if;
        if eligible is not true or op='unready' then
            progress := jsonb_build_object('state',case when room is distinct from trip.origin then 'away' else 'packing' end);
        elsif op='ready' or stage is distinct from 'ready' then
            progress := jsonb_build_object('state',case when op='ready' then 'ready' else 'packing' end,
                'before',p_step#>'{success,0}');
        end if;
    elsif trip.phase='live' and stage not in ('arrived','withdrawn') then
        if p_step#>>'{success,1}'=trip.goal and (p_step#>'{success,0}') > (progress->'before') then
            progress := '{"state":"arrived"}';
        elsif quest=trip.goal then
            progress := progress || jsonb_build_object('state',case when room is null then 'walking' else 'hut' end);
        elsif stage in ('walking','hut') or quest is not null or room is distinct from trip.origin or op='decline' then
            progress := '{"state":"withdrawn"}';
        end if;
    end if;
    trip.participants := jsonb_set(trip.participants,array[player],progress);
    -- Leaving the quest keeps the social group, rope and personal recordings
    -- independent. A withdrawn member cannot rejoin by pinning the same site.
    select count(*),bool_and(coalesce(trip.participants->(m.avatar::text)->>'state','')=
            case when trip.phase='preparing' then 'ready' else 'arrived' end
            and m.seen>clock_timestamp()-interval '3 seconds')
      into remaining,everyone from public.adventure_party_members m
      where m.party=team and trip.participants->(m.avatar::text)->>'state' is distinct from 'withdrawn';
    if op='launch' then
        if not lead then raise exception 'Seul le chef lance le départ.'; end if;
        if remaining<2 or not everyone then raise exception 'Attends tous les partenaires au refuge.'; end if;
        trip.phase := 'live';
    elsif trip.phase='live' and remaining<2 then
        trip.phase := 'interrupted';
    elsif trip.phase='live' and everyone then
        trip.phase := 'done';
    end if;
    if trip is distinct from prior then
        update public.adventure_expeditions set participants=trip.participants,phase=trip.phase where party=team;
    end if;
    return result || jsonb_build_object('expedition',jsonb_build_object('id',trip.id,
        'goal',trip.goal,'origin',trip.origin,'phase',trip.phase,
        'states',(select jsonb_object_agg(key,value->>'state') from jsonb_each(trip.participants))));
end $$;
revoke all on function public.adventure_party(uuid,uuid,jsonb,jsonb) from public, anon;
grant execute on function public.adventure_party(uuid,uuid,jsonb,jsonb) to authenticated;
commit;
