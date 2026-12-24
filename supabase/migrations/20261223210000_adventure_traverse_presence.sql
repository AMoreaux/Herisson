-- A missed heartbeat is not evidence that a party untied. Never persist a
-- solo simulation over a verified traverse while waiting for fresh presence.
begin;
do $migration$
declare
    body text:=pg_get_functiondef('public.adventure_verified_step(uuid,uuid,jsonb)'::regprocedure);
    updated text;
begin
    -- Sample freshness and ties in the same snapshot as the existing checks.
    -- Keep all original distance, equipment and epoch checks for acceptance.
    updated:=replace(body, 'ready boolean;', 'ready boolean;
    late_party boolean:=false;');
    if updated=body then raise exception 'Unexpected verified declarations'; end if;
    body:=updated;
    updated:=replace(body,
        $old$into n,ready,ropes$old$,
        $new$,bool_and(m.tied) and bool_or(m.seen<=t-interval '3 seconds')
          into n,ready,ropes,late_party$new$);
    if updated=body then raise exception 'Unexpected verified presence'; end if;
    body:=updated;
    updated:=replace(body,
        $old$else n:=1;$old$,
        $new$else
            late_party:=late_party and n between 2 and 4
                and live.display->>'traverseTeam'=n::text;
            n:=1;$new$);
    if updated=body then raise exception 'Unexpected verified fallback'; end if;
    body:=updated;
    updated:=replace(body,
        $old$return response||jsonb_build_object('team',n,$old$,
        $new$return response||jsonb_build_object('ropeWait',coalesce(late_party,false),'team',n,$new$);
    if updated=body then raise exception 'Unexpected verified read'; end if;
    body:=updated;
    -- Preserve idempotent replies. Recheck under the original commit lock
    -- even when the initial read was healthy or came from an older server.
    updated:=replace(body,
        $old$if (p_write->>'nonce')::uuid=live.nonce then return response; end if;$old$,
        $new$if (p_write->>'nonce')::uuid=live.nonce then return response; end if;
    if late_party then return '{"error":"rope_wait"}'; end if;$new$);
    if updated=body then raise exception 'Unexpected verified nonce'; end if;
    execute updated;
end
$migration$;
commit;
