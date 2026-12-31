-- Match Rust climate::game_time and adventure-time.js for party passages.
-- Keep the original calendar for historical timestamps.
begin;
set local lock_timeout = '2s';
create function adventure_private.game_time(t timestamptz)
returns timestamptz language sql immutable strict set search_path = '' as $$
    select to_timestamp(extract(epoch from timestamptz '2026-08-19 06:00Z')
        + extract(epoch from t - timestamptz '2026-12-30 21:00Z')
        * case when t < timestamptz '2026-12-30 21:00Z' then 6 else 3.25 end)
$$;
revoke all on function adventure_private.game_time(timestamptz) from public, anon, authenticated;

-- Update just the clock, preserving the existing ice and daylight rules.
do $migration$
declare
    body text := pg_get_functiondef(
        'adventure_private.ice_step(point,point,timestamptz,boolean,boolean,bigint,double precision)'::regprocedure);
    updated text := replace(body,
        $old$to_timestamp(extract(epoch from timestamptz '2026-06-21 00:00Z')
        + 6 * extract(epoch from t - timestamptz '2026-12-21 00:00Z'))$old$,
        'adventure_private.game_time(t)');
begin
    if updated = body then raise exception 'Unexpected ice_step calendar'; end if;
    execute updated;
end $migration$;
commit;
