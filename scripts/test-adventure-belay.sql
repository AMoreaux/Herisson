-- Two connected seats at the first anchor. Keep the replay fixtures intact.
begin;
set local role test_admin;
\set routes `cat crates/pyren3d-terrain/voies.v1.json`
set local test.routes = :'routes';
do $$
declare
    a uuid:='00000000-0000-0000-0000-000000000001';
    b uuid:='00000000-0000-0000-0000-000000000002';
    g uuid:=gen_random_uuid();
    player uuid;
    ms bigint:=floor(extract(epoch from clock_timestamp())*1000);
    pose jsonb:='{"x":2566.92,"y":5589.85,"speed":0,"harness":true,"rope":1}';
    offer jsonb:=pose||jsonb_build_object('relay','dalles:1','assure',b);
    ping jsonb:='{"op":"ping"}';
    packet jsonb;
    wall jsonb;
    position jsonb;
    anchor text;
begin
    assert not has_function_privilege('anon','public.adventure_party(uuid,uuid,jsonb,jsonb)','execute');
    assert has_function_privilege('authenticated','public.adventure_party(uuid,uuid,jsonb,jsonb)','execute');
    assert not has_function_privilege('authenticated','adventure_private.rock_anchor(text)','execute');
    assert not has_function_privilege('authenticated','public.adventure_party_expedition(uuid,uuid,jsonb,jsonb)','execute');
    assert not has_function_privilege('authenticated','public.adventure_verified_step(uuid,uuid,jsonb)','execute');
    perform set_config('request.headers',jsonb_build_object('x-adventure-secret',repeat('a',64))::text,true);
    foreach player in array array[a,b] loop
        insert into public.adventure_seats values(case when player=a then 0 else 1 end,player,player::text,player,now()+interval '60 minutes');
        update public.adventure_saves set payload=(payload::jsonb||'{"pack":{"stock":{
          "baudrier-club":{"slot":"worn","carried":1},"corde-30":{"slot":"bag","carried":1}}}}'::jsonb)::text where owner_id=player;
        insert into public.adventure_party_members(owner_id,avatar,party,ordinal,x,y,seen,harness,rope,tied,visible_harness,visible_rope)
            values(player,player,g,case when player=a then 1 else 2 end,2566.92,5589.85,clock_timestamp(),true,true,true,true,true);
        insert into adventure_private.live values(player,player,1,gen_random_uuid(),ms,0,
            '{"position":[2566.92,5589.85],"equipment":{"harness":true,"rope":1}}','test',0,'{}',gen_random_uuid(),null);
    end loop;
    perform set_config('request.jwt.claim.sub',a::text,true);
    assert public.adventure_party(a,a,offer||'{"relay":"dalles:0"}',ping)->>'assuring' is null;
    assert public.adventure_party(a,a,offer||'{"relay":"pilier:1"}',ping)->>'assuring' is null;
    assert public.adventure_party(a,a,offer||'{"speed":1}',ping)->>'assuring' is null;
    assert public.adventure_party(a,a,offer||jsonb_build_object('assure',a),ping)->>'assuring' is null;
    assert public.adventure_party(a,a,offer||'{"renewBelay":true}',ping)->>'assuring' is null;
    assert public.adventure_party(a,a,offer,ping)->>'assuring'=b::text;
    assert public.adventure_party(a,a,offer||'{"renewBelay":true}',ping)->>'assuring'=b::text;
    perform set_config('request.jwt.claim.sub',b::text,true);
    assert public.adventure_party(b,b,pose,ping)->>'belay'='dalles:1';
    assert public.adventure_party(b,b,pose||'{"verified":true}',ping)->>'belay' is null;
    assert public.adventure_verified(b,b,null)->>'belay' is null;
    update adventure_private.live set display=display||'{"relay":"dalles:1"}' where owner_id=a;
    packet:=public.adventure_verified(b,b,null);
    assert packet#>>'{belay,anchor}'='dalles:1';
    assert public.adventure_party(b,b,pose||'{"verified":true}',ping)->>'belay'='dalles:1';
    perform pg_sleep(0.002); -- Verified timestamps are in whole milliseconds.
    -- The climber returns before the belayer has polled the paused group.
    update public.adventure_party_members set seen=clock_timestamp()-interval '4 seconds' where avatar=b;
    assert public.adventure_party(b,b,pose,ping)->>'belay' is null, 'stale belay on silent return';
    assert public.adventure_verified(b,b,null)->>'belay' is null;
    perform set_config('request.jwt.claim.sub',a::text,true);
    assert public.adventure_party(a,a,offer||'{"renewBelay":true}',ping)->>'assuring' is null;
    assert public.adventure_party(a,a,offer,ping)->>'assuring'=b::text;
    assert public.adventure_party(a,a,offer||'{"renewBelay":true}',ping)->>'assuring'=b::text;
    perform set_config('request.jwt.claim.sub',b::text,true);
    assert public.adventure_verified(b,b,packet||jsonb_build_object('nonce',gen_random_uuid()))->>'error'='ticket';
    packet:=public.adventure_verified(b,b,null);
    assert packet#>>'{belay,anchor}'='dalles:1';
    update adventure_private.live set at_ms=ms-16000 where owner_id=a;
    assert public.adventure_verified(b,b,null)->>'belay' is null;
    update adventure_private.live set at_ms=ms where owner_id=a;
    update public.adventure_party_members set seen=now()-interval '4 seconds' where avatar=a;
    assert public.adventure_verified(b,b,null)->>'belay' is null;
    assert public.adventure_party(b,b,pose,ping)->>'belay' is null;
    perform set_config('request.jwt.claim.sub',a::text,true);
    assert public.adventure_party(a,a,pose,ping)->>'assuring' is null;
    assert public.adventure_party(a,a,offer||'{"renewBelay":true}',ping)->>'assuring' is null;
    assert public.adventure_party(a,a,offer,ping)->>'assuring'=b::text;
    assert public.adventure_party(a,a,offer||'{"renewBelay":true}',ping)->>'assuring'=b::text;
    assert public.adventure_party(a,a,pose,ping)->>'assuring' is null;
    perform set_config('request.jwt.claim.sub',b::text,true);
    assert public.adventure_party(b,b,pose,ping)->>'belay' is null;
    assert public.adventure_verified(b,b,packet||jsonb_build_object('nonce',gen_random_uuid()))->>'error'='ticket';
    -- Exercise the deployed RPC contract for every rock anchor.
    perform set_config('request.jwt.claim.sub',a::text,true);
    for wall in select value from jsonb_array_elements(current_setting('test.routes')::jsonb->'walls') loop
        for i in 0..jsonb_array_length(wall->'anchors')-1 loop
            position:=wall->'anchors'->i;
            anchor:=(wall->>'id')||':'||i;
            if wall->>'kind' <> 'rock' then
                assert adventure_private.rock_anchor(anchor) is null, anchor;
                continue;
            end if;
            assert adventure_private.rock_anchor(anchor) ~= point((position->>0)::float8,(position->>1)::float8), anchor;
            update public.adventure_party_members set x=(position->>0)::float8,
                y=(position->>1)::float8,seen=clock_timestamp() where party=g;
            offer:=pose||jsonb_build_object('relay',anchor,'assure',b,'x',position->0,'y',position->1);
            assert public.adventure_party(a,a,offer,ping)->>'assuring'=b::text, anchor;
            -- Both verified positions must agree with the shared party.
            update adventure_private.live set display=display||jsonb_build_object(
                'position',jsonb_build_array(position->0,position->1),
                'relay',case when owner_id=a then anchor end), at_ms=ms where owner_id in (a,b);
            perform set_config('request.jwt.claim.sub',b::text,true);
            assert public.adventure_verified(b,b,null)#>>'{belay,anchor}'=anchor, anchor;
            perform set_config('request.jwt.claim.sub',a::text,true);
        end loop;
    end loop;
end $$;
rollback;
