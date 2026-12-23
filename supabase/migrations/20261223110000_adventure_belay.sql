-- A single, short-lived offer per seat. No new public read surface.
begin;
alter table public.adventure_party_members
    add column belay_target uuid,
    add column belay_anchor text,
    add column belay_since timestamptz,
    add column belay_epoch uuid;

-- The verified replay additionally requires an independent, recent checkpoint
-- of the belayer at this exact relay, with a working climbing kit.
create function adventure_private.belay(player uuid, verified boolean)
returns jsonb language sql stable set search_path = '' as $$
    select jsonb_build_object('anchor',m.belay_anchor,
        'since',ceil(extract(epoch from m.belay_since)*1000)::bigint)
    from public.adventure_party_members m
    join public.adventure_party_members target on target.party=m.party and target.avatar=player
    join adventure_private.epochs e on e.party=m.party and e.epoch=m.belay_epoch
    left join adventure_private.live l on l.owner_id=m.owner_id and l.avatar=m.avatar
    where m.belay_target=player and m.avatar<>player and m.tied and target.tied
      and m.harness and target.harness and not m.moving and m.equipped
      and m.denied_from is null and target.denied_from is null
      and m.seen>clock_timestamp()-interval '3 seconds'
      and target.seen>clock_timestamp()-interval '3 seconds'
      and (not verified or (l.display->>'relay'=m.belay_anchor
        and l.at_ms>extract(epoch from clock_timestamp())*1000-15000))
    order by m.belay_since, m.ordinal limit 1
$$;
revoke all on function adventure_private.belay(uuid,boolean) from public,anon,authenticated;

alter function public.adventure_party(uuid,uuid,jsonb,jsonb) rename to adventure_party_expedition;
revoke all on function public.adventure_party_expedition(uuid,uuid,jsonb,jsonb) from public,anon,authenticated;
create function public.adventure_party(p_session uuid,p_avatar uuid,p_step jsonb,p_action jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
    result jsonb;
    anchor text := p_step->>'relay';
    requested text := p_step->>'assure';
    partner uuid;
    generation uuid;
    seat public.adventure_party_members;
    location point;
    ready boolean;
begin
    -- Checks session and avatar and holds the party advisory lock.
    result:=public.adventure_party_expedition(p_session,p_avatar,p_step,p_action);
    if result->>'party' is null then return result; end if;
    select * into seat from public.adventure_party_members where owner_id=auth.uid() and avatar=p_avatar;
    if not found then return result; end if;
    ready:=result->>'confirmed'='true' and result->>'paused'='false';
    if not ready then
        update public.adventure_party_members set belay_target=null, belay_anchor=null,
            belay_epoch=null, belay_since=null where party=seat.party and belay_target is not null;
        return result || '{"assuring":null,"belay":null}'::jsonb;
    end if;
    if requested is not null and not seat.moving and seat.equipped and seat.denied_from is null then
        -- Authored intermediate anchors only, in game metres.
        location:=case anchor when 'dalles:1' then point(2566.92,5589.85)
            when 'pilier:1' then point(-494.02,5334.02)
            when 'pilier:2' then point(-501.02,5327.02) end;
        if location <-> point(seat.x,seat.y) <= 1 then
            select m.avatar,e.epoch into partner,generation
              from public.adventure_party_members m join adventure_private.epochs e using(party)
              where m.party=seat.party and m.avatar::text=requested and m.avatar<>p_avatar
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
revoke all on function public.adventure_party(uuid,uuid,jsonb,jsonb) from public,anon;
grant execute on function public.adventure_party(uuid,uuid,jsonb,jsonb) to authenticated;

alter function public.adventure_verified(uuid,uuid,jsonb) rename to adventure_verified_step;
revoke all on function public.adventure_verified_step(uuid,uuid,jsonb) from public,anon,authenticated;
create function public.adventure_verified(p_owner uuid,p_avatar uuid,p_write jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare result jsonb;
begin
    if p_write is null then
        result:=public.adventure_verified_step(p_owner,p_avatar,null);
        if (result->>'team')::int>1 then
            result:=result||jsonb_build_object('belay',adventure_private.belay(p_avatar,true));
        end if;
        return result;
    end if;
    -- Recheck only grants actually used, inside the existing commit lock.
    -- The underlying RPC authenticates the host before any result is returned.
    if p_write->>'belay' is not null then
        perform pg_advisory_xact_lock(19632,11);
        result:=public.adventure_verified_step(p_owner,p_avatar,null);
        if result->>'nonce'=p_write->>'nonce' then
            return public.adventure_verified_step(p_owner,p_avatar,p_write);
        end if;
        if (result->>'team')::int<2 or p_write->'belay' is distinct from adventure_private.belay(p_avatar,true)
            then return '{"error":"ticket"}'; end if;
    end if;
    return public.adventure_verified_step(p_owner,p_avatar,p_write);
end $$;
revoke all on function public.adventure_verified(uuid,uuid,jsonb) from public,anon;
grant execute on function public.adventure_verified(uuid,uuid,jsonb) to authenticated;
commit;
