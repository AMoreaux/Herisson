-- An adjacent walker may still be waiting for connectivity. Preserve the
-- samples needed by check_idle_rope until that walker can commit again.
-- Do not expand the active interpolation window or the proof tolerances.
begin;
do $migration$
declare
    body text:=pg_get_functiondef('adventure_private.tether(uuid,text,uuid,jsonb,double precision,bigint)'::regprocedure);
    updated text;
begin
    updated:=replace(body,'last_points jsonb;', 'last_points jsonb;
    retain_from bigint;');
    if updated=body then raise exception 'Unexpected tether declarations'; end if;
    body:=updated;
    updated:=replace(body,
        $old$insert into adventure_private.tracks values(player,$old$,
        $new$-- The previous live clock is also the earliest possible start of
    -- an unconfirmed stop. Only an adjacent, same-epoch traverse can use it.
    with roster as (
        select owner_id,row_number() over(order by ordinal) k
        from public.adventure_party_members where party=g
    )
    select least(ms-20000,min(l.at_ms)) into retain_from
    from roster a join roster b on abs(a.k-b.k)=1
    join adventure_private.live l on l.owner_id=b.owner_id
    join adventure_private.tracks q on q.owner_id=b.owner_id and q.epoch=token::uuid
    where a.owner_id=player and l.at_ms between ms-180000 and ms-20000
        and l.display->>'traverseTeam' in ('2','3','4');
    insert into adventure_private.tracks values(player,$new$);
    if updated=body then raise exception 'Unexpected tether update'; end if;
    body:=updated;
    updated:=replace(body,'where (p->>0)::bigint>=ms-20000','where (p->>0)::bigint>=retain_from');
    if updated=body then raise exception 'Unexpected tether retention'; end if;
    body:=updated;
    updated:=replace(body,
        $old$where q.epoch=token::uuid
    ), pieces$old$,
        $new$where q.epoch=token::uuid
            and (p->>0)::bigint>=ms-20000
    ), pieces$new$);
    if updated=body then raise exception 'Unexpected tether interpolation'; end if;
    execute updated;
end
$migration$;
commit;
