create or replace function public.adventure_gate(a point,b point,t timestamptz,
    ice_gear boolean, lit boolean) returns table(required integer,allowed boolean) language sql
    stable set search_path = '' as $$
    with game as (
      -- Match climate::game_time. Scale elapsed seconds, never local calendar
      -- days. Leases, movement budgets and summit windows still use real time.
      select to_timestamp(extract(epoch from timestamptz '2026-06-21 00:00Z')
          + 6 * extract(epoch from t - timestamptz '2026-12-21 00:00Z')) as scene
    ), extent as (select greatest(1,least(64,ceil(a<->b)::integer)) as steps),
    path as materialized (
      select point(a[0]+(b[0]-a[0])*i/steps,a[1]+(b[1]-a[1])*i/steps) as xy
        from extent cross join lateral generate_series(1,steps) as i
    ), season as (
      select (array[2050,2050,2050,2050,2600,2950,3200,3650,3650,2950,2600,2050])
          [extract(month from scene at time zone 'Europe/Madrid')::integer] as snowline from game
    ), glaciers as (
      select coalesce(max(case when span_m>350 and snow_alt_m>=snowline then 3 else 2 end),1) as size
        from public.adventure_ice cross join season
        where box(a,b) && box(outline)
          and exists(select from path where xy <@ outline)
    ), hits as (
      select bool_or(xy<->point(3119.69,-2879.35)<=52) as col,
             bool_or(xy<->point(3414.93,-3205.28)<=80 or
                     xy<->point(2072.36,-1507.22)<=105 or
                     xy<->point(3664.83,-3409.23)<=35 or
                     xy<->point(3330.23,-3286.82)<=35 or
                     xy<->point(3256.77,-3304.81)<=35) as ridge
        from path
    )
    select greatest(size,case when ridge then 2 else 1 end),
           (ice_gear or not (size>1 or col)) and
           (lit or not (size>1 or col or ridge) or extract(hour from scene at time zone 'UTC') between 4 and 21)
        from hits cross join glaciers cross join game
$$;
revoke all on function public.adventure_gate(point,point,timestamptz,boolean,boolean) from public,anon,authenticated;
