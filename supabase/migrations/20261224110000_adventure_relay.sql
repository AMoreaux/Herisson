-- Short-lived, separate permissions for massif visibility and private positions.
-- No activation, seat allocation or change to the historical RPCs at migration time.
begin;
create schema if not exists extensions;
create extension if not exists pgcrypto with schema extensions;

create table adventure_private.relay (
    singleton boolean primary key default true check (singleton),
    endpoint text not null check (endpoint ~ '^wss://[a-z0-9-]+[.][a-z0-9-]+[.]workers[.]dev/v1$'),
    secret text not null check (secret ~ '^[0-9a-f]{64}$')
);
revoke all on adventure_private.relay from public, anon, authenticated;

-- Only the functions below, after checking the existing session and party,
-- can issue a ticket. Never expose the session UUID or the account to the relay.
create function adventure_private.relay_ticket(p_session uuid, p_avatar text, p_room text)
returns text language sql volatile set search_path = '' as $$
    select encode(payload, 'hex') || '.' ||
           encode(extensions.hmac(payload, decode(secret,'hex'), 'sha256'), 'hex')
    from (
        select secret, convert_to(jsonb_build_object(
            'id', avatar, 'seat', seat, 'key', encode(sha256(uuid_send(session_id)), 'hex'),
            'room', p_room,
            'until', floor(extract(epoch from least(expires_at,
                clock_timestamp()+case when p_room is null then interval '30 seconds'
                                       else interval '3 seconds' end))*1000)
        )::text,'UTF8') as payload
        from public.adventure_seats cross join adventure_private.relay
        where owner_id=auth.uid() and session_id=p_session and avatar=p_avatar and expires_at>clock_timestamp()
    ) lease
$$;
revoke all on function adventure_private.relay_ticket(uuid,text,text) from public,anon,authenticated;

create function public.adventure_massif(p_owner uuid, p_avatar text, p_session uuid, p_leave boolean default false)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
    seat_no integer := public.adventure_seat(p_owner,p_avatar,p_session,p_leave);
    url text;
begin
    if seat_no>=0 then select endpoint into url from adventure_private.relay; end if;
    if url is null then return jsonb_build_object('seat',seat_no); end if;
    return jsonb_build_object('seat',seat_no,'endpoint',url,
        'ticket',adventure_private.relay_ticket(p_session,p_avatar,null));
end $$;
revoke all on function public.adventure_massif(uuid,text,uuid,boolean) from public,anon;
grant execute on function public.adventure_massif(uuid,text,uuid,boolean) to authenticated;

create function public.adventure_party_live(p_session uuid,p_avatar uuid,p_step jsonb,p_action jsonb default '{}')
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
    result jsonb := public.adventure_party(p_session,p_avatar,p_step,p_action);
    room text;
begin
    -- A departure or a change of roster immediately separates new grants
    -- from the old room. Existing grants are bounded by the 3 s party lease.
    if result->>'party' is not null and jsonb_array_length(result->'members') between 2 and 4
       and result->>'paused'='false' and result->>'self'=p_avatar::text then
        select encode(sha256(convert_to((result->>'party')||':'||
            string_agg(m->>'id',',' order by m->>'id'),'UTF8')),'hex')
          into room from jsonb_array_elements(result->'members') m;
        return result || jsonb_build_object('ticket',adventure_private.relay_ticket(p_session,p_avatar::text,room));
    end if;
    return result;
end $$;
revoke all on function public.adventure_party_live(uuid,uuid,jsonb,jsonb) from public,anon;
grant execute on function public.adventure_party_live(uuid,uuid,jsonb,jsonb) to authenticated;
commit;
