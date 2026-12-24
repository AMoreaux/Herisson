-- Opt-in wire formats. The original routines still authenticate the caller,
-- serialize competing sessions and decide what can be read or committed.
begin;

create function public.adventure_save(
    p_owner uuid, p_revision bigint, p_adventure uuid, p_write uuid, p_payload text,
    p_session uuid, p_replace boolean default false, p_action text default 'sync'
) returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
    result jsonb;
begin
    if p_session is null or p_revision is null or p_action not in ('sync','restore') then
        raise exception 'invalid save' using errcode = '22023';
    end if;
    result := public.adventure_sync(p_owner, p_revision, p_adventure, p_write, p_payload,
                                    p_replace, p_session, p_action);
    -- A conflict, busy lease or different snapshot must never acknowledge a write.
    if result->'conflict' = 'false'::jsonb and result->>'write' = p_write::text
       and result->>'id' = p_adventure::text and result->>'payload' = p_payload then
        return (result - 'payload') || jsonb_build_object('payloadSha256',
            encode(sha256(convert_to(result->>'payload', 'UTF8')), 'hex'));
    end if;
    return result;
end $$;
revoke all on function public.adventure_save from public, anon, authenticated;
grant execute on function public.adventure_save to authenticated;

-- Only the opaque compressed checkpoint is reusable. Inventory, awards, team,
-- time, tickets and safety decisions can change even at the same revision.
create function public.adventure_verified_read(p_owner uuid, p_avatar uuid, p_known text)
returns jsonb language plpgsql security invoker set search_path = '' as $$
declare
    result jsonb := public.adventure_verified(p_owner, p_avatar, null);
begin
    if result->>'previous' is not null and
       encode(sha256(convert_to(result->>'previous', 'UTF8')), 'hex') = p_known then
        return (result - 'previous') || jsonb_build_object('previousSha256', p_known);
    end if;
    return result;
end $$;
revoke all on function public.adventure_verified_read from public, anon, authenticated;
grant execute on function public.adventure_verified_read to authenticated;

commit;
