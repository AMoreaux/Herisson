-- Keep the authoritative relay list private and independent of client positions.
begin;
create function adventure_private.rock_anchor(anchor text)
returns point language sql immutable strict set search_path = '' as $$
    select case anchor
        when 'dalles:1' then point(2566.92,5589.85)
        when 'pilier:1' then point(-494.02,5334.02)
        when 'pilier:2' then point(-501.02,5327.02)
        when 'ecole:1' then point(2651.85,2592.42)
        when 'eperon:1' then point(6650.9,819.67)
        when 'eperon:2' then point(6646.73,808.41)
    end
$$;
revoke all on function adventure_private.rock_anchor(text) from public,anon,authenticated;

-- Preserve the existing RPC, grants and partner checks.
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
        location:=adventure_private.rock_anchor(anchor);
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
commit;
