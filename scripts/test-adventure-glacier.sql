-- Compare the installed projection with every pair in the real catalogue.
begin;
create temporary table tools as
    select item->>'id' as id, item#>>'{alpinisme,type}' as kind,
        (item#>'{alpinisme,usages}') @> '["glacier","pente_raide"]' as compatible
    from jsonb_array_elements(:'alpine_tools'::jsonb) item;
do $$
declare
    player uuid := '00000000-0000-0000-0000-000000000001';
    pair record;
    cfg record;
    kit jsonb;
    ready boolean;
    gate record;
    n int := 0;
begin
    for pair in select c.id spikes, a.id axe, c.compatible and a.compatible ok
        from tools c cross join tools a where c.kind='crampons' and a.kind='piolet'
    loop
        for cfg in select * from (values
            ('worn','hand',1,1,true), ('bag','hand',1,1,false), ('worn','strap',1,1,false),
            ('worn','hand',0,1,false), ('worn','hand',1,0,false)
        ) as variants(foot,arm,feet,hands,active) loop
            kit := jsonb_build_object(pair.spikes,jsonb_build_object('slot',cfg.foot,'carried',cfg.feet),
                                      pair.axe,jsonb_build_object('slot',cfg.arm,'carried',cfg.hands));
            update public.adventure_saves set payload=jsonb_set(payload::jsonb,'{pack,stock}',kit)::text
                where owner_id=player returning party_ice_gear into strict ready;
            if ready is distinct from (pair.ok and cfg.active) then
                raise exception 'Glacier kit mismatch %',kit;
            end if;
            for gate in select g.* from (values
                (point(3250,-3214),point(3305,-3214)), (point(3200,-2400),point(3204,-2400)),
                (point(3070,-2879),point(3090,-2879))
            ) as paths(a,b) cross join lateral public.adventure_gate(a,b,'2026-12-29 09:50Z',ready,true) g
            loop
                assert gate.allowed = ready;
            end loop;
            n := n + 1;
        end loop;
    end loop;
    assert n > 0;
end $$;
rollback;

-- No route profile or GPS target can turn a four-metre crossing into 717 metres.
do $$
declare
    a point := point(3200,-2400);
    b point := point(3204,-2400);
    winter timestamptz := '2026-11-24 01:50Z';
    r record;
begin
    assert not has_function_privilege('authenticated',
        'adventure_private.ice_step(point,point,timestamptz,boolean,boolean,bigint,double precision)','execute');
    select * into r from adventure_private.ice_step(a,b,winter,true,true,null,0);
    assert r.ice_m=4 and r.required=2 and r.allowed;
    select * into r from adventure_private.ice_step(b,a,winter,true,true,r.ice_id,346);
    assert r.ice_m=350 and r.required=2;
    select * into r from adventure_private.ice_step(a,a,winter,true,true,r.ice_id,r.ice_m);
    assert r.ice_m=350 and r.required=2;
    select * into r from adventure_private.ice_step(a,b,winter,true,true,r.ice_id,r.ice_m);
    assert r.ice_m=354 and r.required=3;
    select * into r from adventure_private.ice_step(b,a,'2026-12-29 09:50Z',true,true,r.ice_id,r.ice_m);
    assert r.ice_m=358 and r.required=2;
    select * into r from adventure_private.ice_step(point(3250,-3214),point(3305,-3214),winter,true,true,r.ice_id,r.ice_m);
    assert r.required=2 and r.ice_m=0 and r.ice_id is null;
end $$;

-- Shared before/after samples on dawn and dusk, including DST and leap day.
create temporary table daylight_cases(scene_s double precision, real_s bigint, light_required boolean);
\copy daylight_cases from 'scripts/adventure-daylight.csv' csv header
do $$
declare
    sample record;
    p point;
    t timestamptz;
begin
    assert not has_function_privilege('authenticated', 'adventure_private.daylight(timestamptz)', 'execute');
    assert not has_function_privilege('anon', 'adventure_private.daylight(timestamptz)', 'execute');
    assert not has_function_privilege('authenticated', 'adventure_private.game_time(timestamptz)', 'execute');
    assert not has_function_privilege('anon', 'adventure_private.game_time(timestamptz)', 'execute');
    assert (select count(*)=32 from daylight_cases);
    for sample in select * from daylight_cases loop
        t := to_timestamp(sample.real_s);
        assert adventure_private.game_time(t) = to_timestamp(sample.scene_s), row_to_json(sample)::text;
        foreach p in array array[point(3200,-2400), point(3090,-2879), point(3390,-3205)] loop
            assert (select allowed <> sample.light_required from public.adventure_gate(p,p,t,true,false)), row_to_json(sample)::text;
            assert (select allowed from public.adventure_gate(p,p,t,true,true));
        end loop;
        assert (select allowed from public.adventure_gate(point(200,2300),point(200,2300),t,false,false));
    end loop;
end $$;
