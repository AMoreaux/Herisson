-- A single private solo checkpoint per account. Keep the serialized Rust
-- payload verbatim (including full-width integer seeds). No direct writes,
-- Realtime publication, or authority over shared results and transfers.
begin;

create table public.adventure_saves (
    owner_id uuid primary key references auth.users(id) on delete cascade,
    adventure_id uuid not null,
    revision bigint not null check (revision > 0),
    write_id uuid not null,
    payload text not null check (octet_length(payload) between 2 and 5242880),
    updated_at timestamptz not null default now()
);
alter table public.adventure_saves enable row level security;
revoke all on public.adventure_saves from public, anon, authenticated;

-- The caller pins the intended owner as well as presenting a JWT. A delayed
-- request sent after an account switch must never land in the new account.
create function public.adventure_sync(
    p_owner uuid,
    p_revision bigint default null,
    p_adventure uuid default null,
    p_write uuid default null,
    p_payload text default null,
    p_replace boolean default false
) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
    uid uuid := auth.uid();
    current_save public.adventure_saves%rowtype;
    conflict boolean := false;
    contents json;
begin
    if uid is null or uid is distinct from p_owner or not exists (
        select 1 from auth.identities
        where user_id = uid and provider in ('custom:strava', 'custom:coros')
    ) then
        raise exception 'not an adventure owner' using errcode = '42501';
    end if;

    if p_revision is null then
        select * into current_save from public.adventure_saves where owner_id = uid;
        if not found then return jsonb_build_object('revision', 0); end if;
    else
        if p_revision < 0 or p_write is null or p_adventure is null or p_replace is null
           or p_payload is null or octet_length(p_payload) > 5242880 then
            raise exception 'invalid checkpoint' using errcode = '22023';
        end if;
        contents := p_payload::json;
        if json_typeof(contents -> 'simulation') is distinct from 'object'
           or json_typeof(contents -> 'runner') is distinct from 'object' then
            raise exception 'invalid checkpoint' using errcode = '22023';
        end if;

        -- The unique key arbitrates two first saves, including when both
        -- devices were offline before either had a revision.
        if p_revision = 0 and not p_replace then
            insert into public.adventure_saves(owner_id, adventure_id, revision, write_id, payload)
                values (uid, p_adventure, 1, p_write, p_payload)
                on conflict (owner_id) do nothing;
        end if;
        select * into current_save from public.adventure_saves where owner_id = uid for update;
        if not found then
            return jsonb_build_object('revision', 0, 'conflict', true);
        elsif current_save.write_id = p_write then
            conflict := current_save.payload <> p_payload or current_save.adventure_id <> p_adventure;
        elsif current_save.revision <> p_revision or
            (current_save.adventure_id <> p_adventure) <> p_replace then
            conflict := true;
        else
            update public.adventure_saves
                set adventure_id = p_adventure, write_id = p_write, revision = revision + 1,
                    payload = p_payload, updated_at = clock_timestamp()
                where owner_id = uid returning * into current_save;
        end if;
    end if;
    return jsonb_build_object(
        'revision', current_save.revision, 'id', current_save.adventure_id,
        'write', current_save.write_id, 'updated', current_save.updated_at,
        'payload', current_save.payload, 'conflict', conflict
    );
end;
$$;
revoke all on function public.adventure_sync(uuid,bigint,uuid,uuid,text,boolean) from public, anon;
grant execute on function public.adventure_sync(uuid,bigint,uuid,uuid,text,boolean) to authenticated;
commit;
