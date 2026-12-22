begin;
create table public.adventure_sessions (
    owner_id uuid primary key references auth.users on delete cascade,
    token uuid not null,
    expires_at timestamptz not null
);
create table public.adventure_history (
    owner_id uuid references auth.users on delete cascade,
    sequence bigint generated always as identity,
    saved_at timestamptz not null,
    payload text not null check (octet_length(payload) between 2 and 5242880),
    primary key (owner_id, sequence)
);
alter table public.adventure_sessions enable row level security;
alter table public.adventure_history enable row level security;
revoke all on public.adventure_sessions, public.adventure_history from public, anon, authenticated;

create function public.archive_adventure(uid uuid, stamp timestamptz, data text)
returns void language plpgsql set search_path = '' as $$
begin
    insert into public.adventure_history(owner_id, saved_at, payload) values(uid, stamp, data);
    delete from public.adventure_history where owner_id = uid and sequence in (
        select sequence from public.adventure_history where owner_id = uid
        order by sequence desc offset 5
    );
end;
$$;
revoke all on function public.archive_adventure from public, anon, authenticated;

-- Preserve the existing identity checks, transfer guards and write idempotency.
alter function public.adventure_sync rename to adventure_checkpoint;
revoke all on function public.adventure_checkpoint from public, anon, authenticated;

create function public.adventure_sync(
    p_owner uuid, p_revision bigint default null, p_adventure uuid default null,
    p_write uuid default null, p_payload text default null, p_replace boolean default false,
    p_session uuid default null, p_action text default 'sync', p_index integer default 0,
    p_previous uuid default null
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
    lease public.adventure_sessions%rowtype;
    snapshot jsonb;
    result jsonb;
begin
    if auth.uid() is distinct from p_owner or p_owner is null then
        raise exception 'invalid owner' using errcode = '42501';
    end if;
    -- Serialize claims even before the first checkpoint exists.
    perform pg_advisory_xact_lock(hashtextextended(p_owner::text, 0));
    snapshot := public.adventure_checkpoint(p_owner);
    if p_session is null and p_revision is null and p_action = 'sync' then return snapshot; end if;
    select * into lease from public.adventure_sessions where owner_id = p_owner for update;
    if p_session is not null then
        if p_action in ('claim','takeover') then
            if p_action = 'claim' and lease.token <> p_session
                and lease.token is distinct from p_previous and lease.expires_at > clock_timestamp() then
                return '{"revision":0,"busy":true}';
            end if;
            insert into public.adventure_sessions values(p_owner,p_session,clock_timestamp()+interval '90 seconds')
                on conflict(owner_id) do update set token=excluded.token, expires_at=excluded.expires_at;
            return snapshot;
        end if;
        if lease.token is distinct from p_session then return '{"revision":0,"busy":true}'; end if;
        if p_action = 'release' then
            delete from public.adventure_sessions where owner_id = p_owner;
            return '{"revision":0}';
        end if;
        update public.adventure_sessions set expires_at=clock_timestamp()+interval '90 seconds'
            where owner_id=p_owner;
        if p_action = 'renew' then return '{"revision":0}'; end if;
        if p_action = 'history' and p_index between 0 and 4 then
            select jsonb_build_object('revision',0,'payload',payload,'updated',saved_at)
                into result from public.adventure_history where owner_id=p_owner
                order by sequence desc offset p_index limit 1;
            return coalesce(result,'{"revision":0}');
        end if;
        if p_action = 'archive' and p_revision = (snapshot->>'revision')::bigint then
            perform public.archive_adventure(p_owner,clock_timestamp(),p_payload);
            return '{"revision":0}';
        end if;
    elsif lease.token is not null then
        return '{"revision":0,"conflict":true}';
    end if;
    if p_action = 'restore' and p_session is not null and p_replace then
        if not exists (select 1 from public.adventure_history where owner_id=p_owner and payload=p_payload)
           or p_payload::jsonb #>> '{pack,loan}' is not null
           or coalesce(p_payload::jsonb #>> '{pack,transfer_seq}', '0') <>
              coalesce((snapshot->>'payload')::jsonb #>> '{pack,transfer_seq}', '0') then
            raise exception 'history unavailable after transfer';
        end if;
    elsif p_action is distinct from 'sync' then raise exception 'invalid action or stale revision'; end if;
    if p_revision is null then return snapshot; end if;
    result := public.adventure_checkpoint(p_owner,p_revision,p_adventure,p_write,p_payload,p_replace);
    if not (result->>'conflict')::boolean and (snapshot->>'revision')::bigint > 0
        and snapshot->>'write' <> result->>'write' then
        perform public.archive_adventure(p_owner,(snapshot->>'updated')::timestamptz,snapshot->>'payload');
    end if;
    return result;
end;
$$;
revoke all on function public.adventure_sync from public, anon;
grant execute on function public.adventure_sync to authenticated;
commit;
