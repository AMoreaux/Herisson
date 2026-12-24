-- Shared solar clock for controlled passages. Mirror sun.rs::solar_position
-- at Aneto. Local clouds, snow and moonlight remain individual advice.
begin;
set local lock_timeout = '2s';
create function adventure_private.daylight(scene timestamptz)
returns boolean language plpgsql immutable strict set search_path = '' as $$
declare
    seconds_utc double precision := extract(epoch from scene);
    t double precision := (seconds_utc / 86400 - 10957.5) / 36525;
    lon double precision := radians(280.46646 + t * (36000.76983 + t * 0.0003032));
    m double precision := radians(357.52911 + t * (35999.05029 - 0.0001537 * t));
    e double precision := 0.016708634 - t * (0.000042037 + 0.0000001267 * t);
    c double precision := sin(m) * (1.914602 - t * (0.004817 + 0.000014 * t))
        + sin(2 * m) * (0.019993 - 0.000101 * t) + sin(3 * m) * 0.000289;
    omega double precision := radians(125.04 - 1934.136 * t);
    apparent double precision := lon + radians(c - 0.00569 - 0.00478 * sin(omega));
    tilt double precision := 23 + (26 + (21.448 - t * (46.815 + t * (0.00059 - t * 0.001813))) / 60) / 60;
    eps double precision := radians(tilt + 0.00256 * cos(omega));
    decl double precision := asin(sin(eps) * sin(apparent));
    y double precision := tan(eps / 2) ^ 2;
    correction double precision := y * sin(2 * lon) - 2 * e * sin(m)
        + 4 * e * y * sin(m) * cos(2 * lon)
        - 0.5 * y * y * sin(4 * lon) - 1.25 * e * e * sin(2 * m);
    angle double precision := radians(seconds_utc / 240 + 0.6567 - 180) + correction;
    lat double precision := radians(42.6311);
begin
    return sin(lat) * sin(decl) + cos(lat) * cos(decl) * cos(angle) >= sin(radians(-2.0));
end $$;
revoke all on function adventure_private.daylight(timestamptz) from public, anon, authenticated;

-- Keep the metre counter, equipment and calendar conversion in ice_step.
do $migration$
declare
    body text := pg_get_functiondef(
        'adventure_private.ice_step(point,point,timestamptz,boolean,boolean,bigint,double precision)'::regprocedure);
    updated text := replace(body, 'extract(hour from scene at time zone ''UTC'') between 4 and 21',
        'adventure_private.daylight(scene)');
begin
    if updated = body then raise exception 'Unexpected ice_step light rule'; end if;
    execute updated;
end $migration$;
commit;
