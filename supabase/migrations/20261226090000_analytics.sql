-- No collection or publication until explicitly configured by the operator.
begin;
create schema herisson_analytics;
revoke all on schema herisson_analytics from public, anon, authenticated;

create table herisson_analytics.settings (
    singleton boolean primary key default true check (singleton),
    creator uuid not null references auth.users on delete cascade,
    enabled boolean not null default false,
    publish boolean not null default false
);
create table herisson_analytics.excluded (
    player uuid primary key references auth.users on delete cascade
);
create table herisson_analytics.players (
    player uuid primary key references auth.users on delete cascade,
    joined date not null,
    seen timestamptz not null,
    stage smallint not null default 0,
    return_days int[] not null default '{}',
    distance_m bigint not null default 0, ascent_m bigint not null default 0,
    summits bigint not null default 0, aneto bigint not null default 0
);
create index on herisson_analytics.players (seen);
create table herisson_analytics.days (
    player uuid references herisson_analytics.players on delete cascade,
    day date not null,
    seconds int not null, adventure int not null, trail int not null,
    competition int not null, stories int not null,
    loads int not null, errors int not null, load_ms bigint not null,
    distance_m bigint not null, ascent_m bigint not null,
    summits int not null, batches int not null default 1,
    primary key (player, day)
);
create index on herisson_analytics.days (day);
-- Short-lived delivery receipts, without the contents of the batches.
create table herisson_analytics.receipts (
    player uuid references herisson_analytics.players on delete cascade,
    batch uuid not null,
    day date not null,
    primary key (player, batch)
);
create index on herisson_analytics.receipts (day);
revoke all on all tables in schema herisson_analytics from public, anon, authenticated;

-- Apply exclusions to historical reads as well as future writes.
create view herisson_analytics.included as
    select p.* from herisson_analytics.players p cross join herisson_analytics.settings s
    where p.player <> s.creator and not exists
      (select from herisson_analytics.excluded e where e.player = p.player);
revoke all on herisson_analytics.included from public, anon, authenticated;

create function public.analytics_allowed() returns boolean
language sql stable security definer set search_path = '' as $$
    select exists (
        select from herisson_analytics.settings s, auth.users u
        where s.enabled and u.id = auth.uid() and u.id <> s.creator and not u.is_anonymous
        and not exists (select from herisson_analytics.excluded e where e.player = u.id)
        and exists (
            select from auth.identities i where i.user_id = u.id and
            (i.provider in ('custom:strava', 'custom:coros') or
             (i.provider = 'email' and u.email_confirmed_at is not null and u.email <> ''))
        )
    )
$$;

create function public.analytics_record(p_owner uuid, p_batch uuid, p_metrics jsonb) returns boolean
language plpgsql security definer set search_path = '' set timezone = 'UTC' as $$
declare
    uid uuid := auth.uid();
    today date := current_date;
    person herisson_analytics.players;
    m record;
    n int;
    scale numeric;
    sampled timestamptz;
begin
    -- p_owner binds a pending batch to the original login, never grants access.
    if p_owner is distinct from uid or not public.analytics_allowed() then return false; end if;
    if p_batch is null or jsonb_typeof(p_metrics) is distinct from 'object'
        or octet_length(p_metrics::text) > 4096 then
        raise exception 'invalid batch' using errcode = '22023';
    end if;
    if exists (select from jsonb_each(p_metrics) where not (
        case
          when key in ('adventure','trail','competition','stories','menu','delay','distance_m','ascent_m','load_ms')
            then jsonb_typeof(value) = 'number' and value::text ~ '^[0-9]{1,6}$'
          when key in ('achievement','purchase','failed') then jsonb_typeof(value) = 'boolean'
          when key = 'peaks' then jsonb_typeof(value) = 'array'
          else false
        end
    )) then raise exception 'invalid field' using errcode = '22023'; end if;
    select * into m from jsonb_to_record(p_metrics) as v(
        adventure int, trail int, competition int, stories int, menu int, delay int,
        distance_m int, ascent_m int, peaks jsonb, achievement boolean, purchase boolean,
        failed boolean, load_ms int
    );
    n := m.adventure + m.trail + m.competition + m.stories + m.menu;
    if n is null or n > 14400 or m.delay > 14400 or m.distance_m is null or m.distance_m > 300000
        or m.ascent_m is null or m.ascent_m > 50000 or m.load_ms > 600000
        or m.peaks is null or jsonb_array_length(m.peaks) > 100
        or exists (select from jsonb_array_elements(m.peaks)
                   where jsonb_typeof(value) <> 'number' or value::text !~ '^[1-9][0-9]{0,14}$') then
        raise exception 'invalid metrics' using errcode = '22023';
    end if;
    if exists (select from jsonb_array_elements_text(m.peaks) a
        where not exists (select from public.adventure_party_peaks p where p.summit = a.value::bigint))
        then raise exception 'unknown summit' using errcode = '22023'; end if;

    sampled := now() - make_interval(secs => coalesce(m.delay,0));
    insert into herisson_analytics.players (player, joined, seen)
    values (uid, today, sampled - make_interval(secs => n))
    on conflict do nothing;
    select * into person from herisson_analytics.players where player = uid for update;
    insert into herisson_analytics.receipts values (uid, p_batch, today) on conflict do nothing;
    if not found then return true; end if;
    -- Even an uninterrupted 24 h at a 30 s cadence needs only 2,880 batches.
    if exists (select from herisson_analytics.days where player = uid and day = today and batches >= 4000)
        then raise exception 'daily limit' using errcode = '42501'; end if;
    delete from herisson_analytics.receipts where day < today - 1;

    -- Limit overlapping tabs to one second per elapsed second on the server.
    -- A deferred expedition can cover several hours in one delivery.
    if n > 0 then
        scale := least(1, greatest(0, round(extract(epoch from sampled - person.seen))) / n);
        n := round(n * scale);
        m.adventure := floor(m.adventure * scale);
        m.trail := floor(m.trail * scale);
        m.competition := floor(m.competition * scale);
        m.stories := floor(m.stories * scale);
    end if;
    if person.stage = 0 and m.load_ms is not null then person.stage := 1; end if;
    if person.stage = 1 and m.distance_m > 0 then person.stage := 2; end if;
    if person.stage = 2 and m.achievement then person.stage := 3; end if;
    if person.stage = 3 and m.purchase then person.stage := 4; end if;
    if person.stage = 4 and jsonb_array_length(m.peaks) > 0 then person.stage := 5; end if;
    -- Keep only the three cohort flags and cumulative community counters
    -- once a day leaves the dashboard window.
    update herisson_analytics.players set
        seen = greatest(sampled, seen), stage = person.stage,
        return_days = case when today - joined in (1,7,30) and not (today - joined = any(return_days))
                           then array_append(return_days, today - joined) else return_days end,
        distance_m = distance_m + m.distance_m, ascent_m = ascent_m + m.ascent_m,
        summits = summits + jsonb_array_length(m.peaks),
        aneto = aneto + (select count(*) from jsonb_array_elements_text(m.peaks) where value = '4252339778')
    where player = uid;

    insert into herisson_analytics.days as d
    values (uid, today, n, m.adventure, m.trail, m.competition, m.stories,
        (m.load_ms is not null)::int, coalesce(m.failed,false)::int, coalesce(m.load_ms,0),
        m.distance_m, m.ascent_m, jsonb_array_length(m.peaks), 1)
    on conflict (player, day) do update set
        seconds = d.seconds + excluded.seconds, adventure = d.adventure + excluded.adventure,
        trail = d.trail + excluded.trail, competition = d.competition + excluded.competition,
        stories = d.stories + excluded.stories, loads = d.loads + excluded.loads,
        errors = d.errors + excluded.errors, load_ms = d.load_ms + excluded.load_ms,
        distance_m = d.distance_m + excluded.distance_m, ascent_m = d.ascent_m + excluded.ascent_m,
        summits = d.summits + excluded.summits, batches = d.batches + 1;

    delete from herisson_analytics.days where day < today - 29;
    return true;
end $$;

-- Only resolve the public bibs of active players, never persist their names.
create function public.analytics_online() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
    if not exists (select from herisson_analytics.settings where creator = auth.uid()) then
        raise exception 'creator only' using errcode = '42501';
    end if;
    return (
        with active as (
            select btrim(u.raw_user_meta_data #>> '{pyrenees3d_bib,name}') as bib
            from herisson_analytics.included p join auth.users u on u.id = p.player
            where p.seen > now() - interval '90 seconds' and u.deleted_at is null and not u.is_anonymous
        ), names as (
            select case when length(bib) between 1 and 24 and bib !~ '[[:cntrl:]@<>]'
                        then bib else 'Joueur sans pseudo' end as name from active
        )
        select coalesce(jsonb_agg(name order by lower(name)), '[]'::jsonb) from names
    );
end $$;

create function public.analytics_dashboard() returns jsonb
language plpgsql stable security definer set search_path = '' set timezone = 'UTC' as $$
declare
    -- This call enforces the same creator check before any dashboard read.
    online_players jsonb := public.analytics_online();
begin
    return (
        with people as (select * from herisson_analytics.included),
        recent as (
            select d.*, p.joined from herisson_analytics.days d join people p using (player)
            where day >= current_date - 29
        ), periods as (
            select k.days, count(distinct player) players, count(*) filter (where joined = day) newcomers,
                coalesce(sum(seconds),0) as seconds,
                jsonb_build_object('adventure',coalesce(sum(adventure),0), 'trail',coalesce(sum(trail),0),
                    'competition',coalesce(sum(competition),0), 'stories',coalesce(sum(stories),0)) modes,
                coalesce(sum(distance_m),0) distance_m, coalesce(sum(ascent_m),0) ascent_m,
                coalesce(sum(summits),0) summits, coalesce(sum(loads),0) loads,
                coalesce(sum(errors),0) errors, coalesce(sum(load_ms),0) load_ms
            from (values (1),(7),(30)) k(days) left join recent on day > current_date - k.days
            group by k.days
        ), daily as (
            select current_date - i as day, count(player) players
            from generate_series(0,29) i left join recent on day = current_date - i group by i
        ), retention as (
            select k.days, count(p.player) eligible, count(*) filter (where k.days = any(p.return_days)) returned
            from (values (1),(7),(30)) k(days)
            left join people p on p.joined + k.days < current_date
            group by k.days
        )
        select jsonb_build_object(
            'as_of', now(),
            'online', jsonb_array_length(online_players),
            'online_players', online_players,
            'periods', (select jsonb_agg(periods order by days) from periods),
            'daily', (select jsonb_agg(daily order by day) from daily),
            'retention', (select jsonb_agg(retention order by days) from retention),
            'funnel', jsonb_build_object('players', count(*), 'world', count(*) filter (where stage >= 1),
                'movement', count(*) filter (where stage >= 2), 'achievement', count(*) filter (where stage >= 3),
                'purchase', count(*) filter (where stage >= 4), 'summit', count(*) filter (where stage >= 5))
        ) from people
    );
end $$;

create function public.analytics_massif() returns jsonb
language sql stable security definer set search_path = '' set timezone = 'UTC' as $$
    with contributors as (
        select player, distance_m, ascent_m, summits, aneto from herisson_analytics.included
        where exists (select from herisson_analytics.settings where publish)
    )
    select jsonb_build_object(
        'distance_m', sum(distance_m), 'ascent_m', sum(ascent_m),
        'summits', sum(summits), 'aneto', sum(aneto)
    )
    from contributors
    where distance_m > 0 or ascent_m > 0 or summits > 0
    having count(distinct player) >= 5
$$;

revoke all on function public.analytics_allowed(), public.analytics_record(uuid,uuid,jsonb),
    public.analytics_online(), public.analytics_dashboard(), public.analytics_massif() from public, anon, authenticated;
grant execute on function public.analytics_allowed(), public.analytics_record(uuid,uuid,jsonb),
    public.analytics_online(), public.analytics_dashboard() to authenticated;
grant execute on function public.analytics_massif() to anon, authenticated;
commit;
