-- Admission is separate from movement, shared inventory and solo saves.
-- Only verified owners with a recent seat may join this private topic.
begin;
create table public.adventure_seats (
    seat smallint primary key check (seat between 0 and 9),
    owner_id uuid unique not null references auth.users(id) on delete cascade,
    avatar text unique not null,
    session_id uuid not null,
    expires_at timestamptz not null
);
alter table public.adventure_seats enable row level security;
revoke all on public.adventure_seats from public, anon, authenticated;

create function public.adventure_seat(
    p_owner uuid, p_avatar text, p_session uuid, p_leave boolean default false
) returns integer
language plpgsql security definer set search_path = ''
as $$
declare
    uid uuid := auth.uid();
    assigned integer;
begin
    if uid is null or uid is distinct from p_owner or p_session is null then
        raise exception 'not an adventure owner' using errcode = '42501';
    end if;
    -- Serialize only the short reservation step, including simultaneous
    -- admissions for the last seats. A second tab cannot take a live seat.
    perform pg_advisory_xact_lock(19632, 10);
    if p_leave then
        delete from public.adventure_seats
            where owner_id = uid and session_id = p_session;
        return -1;
    end if;
    if not exists (
        select 1 from auth.identities
        where user_id = uid and provider in ('custom:strava', 'custom:coros')
    ) or not exists (
        select 1 from public.adventure_saves where owner_id = uid
          and payload::json->'avatar'->>'id' = p_avatar
    ) then
        raise exception 'unknown adventurer' using errcode = '42501';
    end if;
    delete from public.adventure_seats where expires_at <= clock_timestamp();
    update public.adventure_seats
      set expires_at = clock_timestamp() + interval '32 seconds', avatar = p_avatar
      where owner_id = uid and session_id = p_session returning seat into assigned;
    if found then return assigned; end if;
    insert into public.adventure_seats(seat, owner_id, avatar, session_id, expires_at)
        select n, uid, p_avatar, p_session, clock_timestamp() + interval '32 seconds'
        from generate_series(0, 9) as n
        where not exists (select 1 from public.adventure_seats where seat = n)
        order by n limit 1
        on conflict do nothing returning seat into assigned;
    return coalesce(assigned, -1);
end;
$$;
revoke all on function public.adventure_seat(uuid,text,uuid,boolean) from public, anon;
grant execute on function public.adventure_seat(uuid,text,uuid,boolean) to authenticated;

create function public.adventure_admitted() returns boolean
language sql stable security definer set search_path = ''
as $$
    select exists(select 1 from public.adventure_seats
        where owner_id = auth.uid() and expires_at > now())
$$;
revoke all on function public.adventure_admitted() from public, anon;
grant execute on function public.adventure_admitted() to authenticated;

create policy "adventure receive" on realtime.messages for select to authenticated using (
    (select realtime.topic()) = 'aventure-maladeta'
    and extension in ('broadcast','presence') and (select public.adventure_admitted())
);
create policy "adventure send" on realtime.messages for insert to authenticated with check (
    (select realtime.topic()) = 'aventure-maladeta'
    and extension in ('broadcast','presence') and (select public.adventure_admitted())
);
commit;
