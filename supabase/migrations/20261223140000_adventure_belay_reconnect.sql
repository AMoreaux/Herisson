-- An inactive seat can be the first to poll after a gap. Its position update
-- would otherwise hide the interruption from all other members.
begin;
-- PL/pgSQL defers name resolution until the first call. Fail the migration
-- itself instead of discovering a missing prerequisite during a climb.
do $$
begin
    if to_regprocedure('adventure_private.rock_anchor(text)') is null
       or to_regprocedure('public.adventure_party_expedition(uuid,uuid,jsonb,jsonb)') is null then
        raise exception 'Apply adventure_belay and adventure_rock_anchors before adventure_belay_reconnect';
    end if;
end $$;

create or replace function public.adventure_party(p_session uuid,p_avatar uuid,p_step jsonb,p_action jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
    result jsonb;
    anchor text := p_step->>'relay';
    requested text := p_step->>'assure';
    partner uuid;
    generation uuid;
    seat public.adventure_party_members;
    location point;
    previous_seen timestamptz;
begin
    -- Only read our own previous heartbeat. No changes until authentication
    -- and the serialized party step have both succeeded.
    select seen into previous_seen from public.adventure_party_members
        where owner_id=auth.uid() and avatar=p_avatar;
    -- Checks session and avatar and holds the party advisory lock.
    result:=public.adventure_party_expedition(p_session,p_avatar,p_step,p_action);
    if result->>'party' is null then return result; end if;
    select * into seat from public.adventure_party_members where owner_id=auth.uid() and avatar=p_avatar;
    if not found then return result; end if;
    if (result->>'confirmed'='true' and result->>'paused'='false') is not true
        or seat.seen >= previous_seen + interval '3 seconds' then
        update public.adventure_party_members set belay_target=null, belay_anchor=null,
            belay_epoch=null, belay_since=null where party=seat.party and belay_target is not null;
        return result || '{"assuring":null,"belay":null}'::jsonb;
    end if;
    if requested is not null and not seat.moving and seat.equipped and seat.denied_from is null then
        -- Authored intermediate anchors only, in game metres.
        location:=adventure_private.rock_anchor(anchor);
        if location <-> point(seat.x,seat.y) <= 1 then
            select m.avatar,e.epoch into partner,generation
              from public.adventure_party_members m join adventure_private.epochs e using(party)
              where m.party=seat.party and m.avatar::text=requested and m.avatar<>p_avatar
                -- An automatic heartbeat may only extend the same live offer.
                and (p_step->>'renewBelay' is distinct from 'true' or
                     (seat.belay_target=m.avatar and seat.belay_anchor=anchor and seat.belay_epoch=e.epoch))
                and not exists(select from public.adventure_party_members other
                    where other.party=m.party and other.belay_epoch=e.epoch
                      and other.belay_target=m.avatar and other.avatar<>p_avatar)
                and m.denied_from is null and not exists(
                  select from public.adventure_party_members middle where middle.party=m.party
                    and middle.ordinal between least(m.ordinal,seat.ordinal)+1 and greatest(m.ordinal,seat.ordinal)-1);
        end if;
    end if;
    if partner is null then anchor:=null; end if;
    if (seat.belay_target,seat.belay_anchor,seat.belay_epoch) is distinct from (partner,anchor,generation) then
        update public.adventure_party_members set belay_target=partner,belay_anchor=anchor,
            belay_epoch=generation,belay_since=case when partner is not null then clock_timestamp() end
            where owner_id=seat.owner_id;
    end if;
    return result || jsonb_build_object('assuring',partner,
        'belay',adventure_private.belay(p_avatar,(p_step->>'verified'='true') is true)->>'anchor');
end $$;
commit;
