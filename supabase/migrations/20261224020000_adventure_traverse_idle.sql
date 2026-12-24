-- A successful replay confirms that the last checkpoint stayed fixed until
-- the first input in this batch. Compare it with actual neighbour samples
-- before tether() rotates the tracks. Never interpolate across a pause.
begin;
create function adventure_private.check_idle_rope(
    g uuid, token uuid, player uuid, pos jsonb, stopped bigint, resumed bigint, slack float8
) returns void language plpgsql set search_path='' as $$
declare
    peer record;
begin
    -- Require the original checkpoint in this epoch, including its position.
    if not exists (
        select from adventure_private.tracks where owner_id=player and epoch=token
            and (points->-1->>0)::bigint between stopped-1 and stopped
            and points->-1->1=pos->0 and points->-1->2=pos->1
    ) then return; end if;
    for peer in
        with roster as (
            select owner_id,row_number() over(order by ordinal) k
            from public.adventure_party_members where party=g
        ), samples as (
            select b.owner_id,(p->>0)::bigint t,
                point((pos->>0)::float8,(pos->>1)::float8)
                    <->point((p->>1)::float8,(p->>2)::float8) gap
            from roster a join roster b on abs(a.k-b.k)=1
            join adventure_private.tracks q on q.owner_id=b.owner_id and q.epoch=token
            cross join lateral jsonb_array_elements(q.points) p
            where a.owner_id=player and (p->>0)::bigint between stopped and resumed
        )
        select owner_id, max(t) filter(where gap>slack+0.01) breach, min(t)<max(t) paired,
            range_agg(int8range(greatest(stopped,t-15000),least(resumed,t+15000),'[]')) windows
        from samples group by owner_id
    loop
        if peer.breach is not null then
            update adventure_private.epochs set invalid_ms=greatest(invalid_ms,peer.breach)
                where party=g and epoch=token;
        elsif peer.paired then
            -- Only traverses use prior. Keep the existing summit window intact.
            update adventure_private.links set prior=prior+peer.windows
                where party=g and left_id=least(player,peer.owner_id)
                    and right_id=greatest(player,peer.owner_id);
        end if;
    end loop;
end $$;
revoke all on function adventure_private.check_idle_rope(uuid,uuid,uuid,jsonb,bigint,bigint,float8)
    from public,anon,authenticated;

do $migration$
declare
    body text:=pg_get_functiondef('public.adventure_verified_step(uuid,uuid,jsonb)'::regprocedure);
    updated text;
begin
    updated:=replace(body,
        $old$perform adventure_private.tether(g,token,p_owner,$old$,
        $new$if live.display->>'traverseTeam'=n::text
            and (p_write->>'batchStart')::bigint between live.at_ms+1501
                and least(live.at_ms+180000,(p_write->>'at')::bigint)
            and (p_write#>>'{display,traverseTeam}'=n::text or exists (
                select from jsonb_array_elements(p_write->'proofs') proof_item
                where proof_item#>>'{result,kind}'='traverse'
            )) then
            perform adventure_private.check_idle_rope(g,token::uuid,p_owner,live.display->'position',
                live.at_ms,(p_write->>'batchStart')::bigint,30.*ropes/(n-1));
        end if;
        perform adventure_private.tether(g,token,p_owner,$new$);
    if updated=body then raise exception 'Unexpected verified tether dispatch'; end if;
    execute updated;
end
$migration$;
commit;
