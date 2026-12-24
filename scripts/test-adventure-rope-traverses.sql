-- Post private worker fixtures through the real transaction. The long
-- interval between two verified walking windows represents a hut night.
begin;
do $$
declare
    a uuid:='00000000-0000-0000-0000-000000000001';
    b uuid:='00000000-0000-0000-0000-000000000002';
    g uuid:=gen_random_uuid();
    player uuid;
    c jsonb;
    packet jsonb;
    proof jsonb;
    api jsonb;
    token text;
    ms bigint:=floor(extract(epoch from clock_timestamp())*1000);
    t0 bigint:=ms-3700000;
    tick bigint;
    duration int;
    id_result uuid;
    base jsonb:='{
      "rules":1,"terrain":"maladeta-4","catalogue":"2026-12-17","members":2,
      "start":"replayed-v1","weather":"partial",
      "checks":["refuge:way/63820853","refuge:way/1190012180","refuge:way/220270171"],
      "result":{"kind":"traverse","packG":2700,"from":"refuge:way/63820853",
        "via":["refuge:way/1190012180"],"to":"refuge:way/220270171",
        "startName":"Hospice de France","route":["Vénasque"],"finishName":"Rencluse",
        "metres":500,"ascent":50,"conditions":{"team":2,"changed":false,"partial":true}}
    }';
begin
    perform set_config('request.headers',jsonb_build_object('x-adventure-secret',repeat('a',64))::text,true);
    insert into adventure_private.live select b,b,1,gen_random_uuid(),ms,0,display,checkpoint,0,
      inventory,gen_random_uuid(),null from adventure_private.live where owner_id=a;
    foreach player in array array[a,b] loop
        insert into public.adventure_party_members(owner_id,avatar,party,ordinal,x,y,seen,harness,rope,tied)
          values(player,player,g,case when player=a then 1 else 2 end,2,2,clock_timestamp(),true,player=a,true);
        update adventure_private.live set at_ms=ms,display='{"position":[2,2],"equipment":{"harness":true,"rope":1}}'
            where owner_id=player;
    end loop;
    -- A late heartbeat used to commit a solo replay over an active traverse.
    perform set_config('request.jwt.claim.sub',a::text,true);
    update adventure_private.live set display=display||'{"traverseTeam":2,"team":2}'::jsonb
        where owner_id=a;
    c:=public.adventure_verified(a,a,null);
    token:=c->>'roster';
    packet:=c||jsonb_build_object('nonce',gen_random_uuid(),'at',c->'now','proofs','[]'::jsonb);
    update public.adventure_party_members set seen=clock_timestamp()-interval '10 seconds' where owner_id=b;
    -- Loss between read and commit, then a new request during the outage.
    assert public.adventure_verified(a,a,packet)->>'error'='rope_wait';
    c:=public.adventure_verified(a,a,null);
    assert c->>'ropeWait'='true' and c#>>'{display,traverseTeam}'='2';
    assert public.adventure_verified(a,a,packet||'{"team":1,"roster":"solo","display":{}}'::jsonb)
        ->>'error'='rope_wait';
    assert public.adventure_verified(a,a,c)->>'revision'=c->>'revision';
    update public.adventure_party_members set seen=clock_timestamp() where party=g;
    c:=public.adventure_verified(a,a,null);
    assert c->>'roster'=token and c#>>'{display,traverseTeam}'='2';
    assert public.adventure_verified(a,a,packet)->>'revision'=(1+(c->>'revision')::int)::text;
    -- A waits at the authoritative position while B catches up. The old
    -- rolling window alone cannot compare the middle of this 50 s stop.
    begin
        update adventure_private.live set at_ms=ms-51000 where owner_id=a;
        insert into adventure_private.links values(g,a,b,ms-52000,ms-51000);
        insert into adventure_private.tracks values
            (a,token::uuid,jsonb_build_array(jsonb_build_array(ms-51000,2,2))),
            (b,token::uuid,jsonb_build_array(jsonb_build_array(ms-26000,32,2),
                jsonb_build_array(ms-25000,25,2),jsonb_build_array(ms,100,2)));
        -- No matching epoch, mismatched anchor or a lone neighbour tick.
        perform adventure_private.check_idle_rope(g,gen_random_uuid(),a,'[2,2]',ms-51000,ms-1000,30);
        perform adventure_private.check_idle_rope(g,token::uuid,a,'[1,2]',ms-51000,ms-1000,30);
        perform adventure_private.check_idle_rope(g,token::uuid,a,'[2,2]',ms-51000,ms-25500,30);
        assert (select prior='{}' from adventure_private.links where party=g);
        assert (select invalid_ms=0 from adventure_private.epochs where party=g);
        c:=public.adventure_verified(a,a,null);
        packet:=c||jsonb_build_object('nonce',gen_random_uuid(),'at',ms,'batchStart',ms-1000,
            'positions',jsonb_build_array(jsonb_build_array(ms,3,2)),'proofs','[]'::jsonb);
        assert public.adventure_verified(a,a,packet)->>'revision'=(1+(c->>'revision')::int)::text;
        assert (select prior=int8multirange(int8range(ms-41000,ms-10000,'[]'))
            and last_ms=ms-51000 from adventure_private.links where party=g);
        assert (select invalid_ms=0 from adventure_private.epochs where party=g);
        -- Even a single excess distance must invalidate the epoch.
        update adventure_private.tracks set points=jsonb_build_array(jsonb_build_array(ms-51000,2,2))
            where owner_id=a;
        perform adventure_private.check_idle_rope(g,token::uuid,a,'[2,2]',ms-51000,ms,30);
        assert (select invalid_ms=ms from adventure_private.epochs where party=g);
        raise sqlstate 'P0099';
    exception when sqlstate 'P0099' then null;
    end;
    -- A single 307 ms step between two stops. Only its end is insufficient.
    -- The checkpoint at the start of the replay supplies the other bound.
    begin
        insert into adventure_private.links values(g,a,b,ms-52000,ms-51000);
        insert into adventure_private.tracks values
            (a,token::uuid,jsonb_build_array(jsonb_build_array(ms-51000,2,2)));
        perform adventure_private.tether(g,token,b,jsonb_build_array(jsonb_build_array(ms-5000,3,2)),30,ms);
        perform adventure_private.check_idle_rope(g,token::uuid,a,'[2,2]',ms-51000,ms,30);
        assert (select prior='{}' from adventure_private.links where party=g);
        delete from adventure_private.tracks where owner_id=b;
        perform adventure_private.tether(g,token,b,jsonb_build_array(
            jsonb_build_array(ms-5307,2,2),jsonb_build_array(ms-5000,3,2)),30,ms);
        perform adventure_private.check_idle_rope(g,token::uuid,a,'[2,2]',ms-51000,ms,30);
        assert (select prior @> int8range(ms-5307,ms-5000,'[]') from adventure_private.links where party=g);
        raise sqlstate 'P0099';
    exception when sqlstate 'P0099' then null;
    end;
    -- A's reconnect takes 75 s, B's first 4 s of walking would have
    -- expired before A can verify its stop. Keep only the pending interval.
    begin
        update adventure_private.live set at_ms=ms-75000 where owner_id=a;
        insert into adventure_private.links values(g,a,b,ms-80000,ms-75000);
        insert into adventure_private.tracks values
            (a,token::uuid,jsonb_build_array(jsonb_build_array(ms-75000,2,2)));
        perform adventure_private.tether(g,token,b,jsonb_build_array(
            jsonb_build_array(ms-60000,17,2),jsonb_build_array(ms-56000,12,2)),30,ms-55000);
        perform adventure_private.tether(g,token,b,jsonb_build_array(
            jsonb_build_array(ms-2000,12,2),jsonb_build_array(ms-1000,12,2)),30,ms);
        assert (select jsonb_array_length(points)=4 from adventure_private.tracks where owner_id=b);
        assert (select prior='{}' and last_ms=ms-75000 from adventure_private.links where party=g);
        perform adventure_private.check_idle_rope(g,token::uuid,a,'[2,2]',ms-75000,ms,30);
        assert (select prior @> int8range(ms-60000,ms-56000,'[]')
            and not prior @> (ms-30000) from adventure_private.links where party=g);
        update adventure_private.live set at_ms=ms where owner_id=a;
        perform adventure_private.tether(g,token,b,jsonb_build_array(jsonb_build_array(ms,12,2)),30,ms);
        assert (select jsonb_array_length(points)=3 from adventure_private.tracks where owner_id=b);
        update adventure_private.live set at_ms=ms-200000 where owner_id=a;
        perform adventure_private.tether(g,token,b,jsonb_build_array(jsonb_build_array(ms+181000,12,2)),30,ms+181000);
        assert (select jsonb_array_length(points)=1 from adventure_private.tracks where owner_id=b);
        raise sqlstate 'P0099';
    exception when sqlstate 'P0099' then null;
    end;
    -- Untying is a real change, even if a heartbeat is late too.
    update public.adventure_party_members set tied=false,seen=clock_timestamp()-interval '10 seconds'
        where owner_id=b;
    c:=public.adventure_verified(a,a,null);
    assert c->>'team'='1' and not coalesce((c->>'ropeWait')::boolean,false);
    update public.adventure_party_members set tied=true,seen=clock_timestamp() where owner_id=b;
    assert public.adventure_verified(a,a,null)->>'roster'<>token;
    foreach player in array array[a,b] loop
        perform set_config('request.jwt.claim.sub',player::text,true);
        c:=public.adventure_verified(player,player,null);
        assert c->>'team'='2';
        token:=c->>'roster';
        duration:=case when player=a then 304 else 312 end;
        proof:=base||jsonb_build_object('firstDepartureMs',t0,'lastArrivalMs',ms,'ticks',duration,
          'result',(base->'result')||jsonb_build_object('id','trek-'||player,'seconds',duration,
          'gates',jsonb_build_array(t0,t0+50000,ms),
          'movement',jsonb_build_array(jsonb_build_array(t0,t0+50000),jsonb_build_array(ms-50000,ms)),
          'trace',jsonb_build_array('[0,0,0]'::jsonb,'[2000,0,155]'::jsonb,jsonb_build_array(4700,0,duration))));
        packet:=c||jsonb_build_object('nonce',gen_random_uuid(),'at',c->'now','proofs',jsonb_build_array(proof));
        assert public.adventure_verified(player,player,packet)->>'accepted'='0';
    end loop;
    assert (select count(*)=2 from adventure_private.traverse_arrivals);
    assert adventure_private.finish_traverse(g,token,2)=0;
    -- Both neighbours need coverage before and after the night.
    foreach tick in array array[t0,ms-50000] loop
        for i in 0..4 loop
            foreach player in array array[a,b] loop
                perform adventure_private.tether(g,token,player,(
                    select jsonb_agg(jsonb_build_array(t,2,case when player=a then 0 else 5 end) order by t)
                      from generate_series(tick+i*10000,tick+(i+1)*10000,500) t
                ),30,tick+(i+1)*10000);
            end loop;
        end loop;
        if tick=t0 then assert adventure_private.finish_traverse(g,token,2)=0; end if;
    end loop;
    update adventure_private.epochs set invalid_ms=ms-1000 where party=g;
    assert adventure_private.finish_traverse(g,token,2)=0;
    update adventure_private.epochs set invalid_ms=0 where party=g;
    update adventure_private.traverse_arrivals set proof=jsonb_set(adventure_private.traverse_arrivals.proof,'{result,gates,1}',to_jsonb(t0+111000)) where owner_id=b;
    assert adventure_private.finish_traverse(g,token,2)=0;
    update adventure_private.traverse_arrivals set proof=jsonb_set(adventure_private.traverse_arrivals.proof,'{checks,1}','"refuge:way/390374444"') where owner_id=b;
    update adventure_private.traverse_arrivals set proof=jsonb_set(adventure_private.traverse_arrivals.proof,'{result,gates,1}',to_jsonb(t0+50000)) where owner_id=b;
    assert adventure_private.finish_traverse(g,token,2)=0;
    update adventure_private.traverse_arrivals set proof=jsonb_set(adventure_private.traverse_arrivals.proof,'{checks,1}','"refuge:way/1190012180"') where owner_id=b;
    c:=public.adventure_verified(b,b,null);
    packet:=c||jsonb_build_object('nonce',gen_random_uuid(),'at',c->'now','proofs','[]'::jsonb);
    assert public.adventure_verified(b,b,packet)->>'accepted'='1';
    assert public.adventure_verified(b,b,packet)->>'accepted'='1';
    assert adventure_private.finish_traverse(g,token,2)=0;
    select id into strict id_result from public.adventure_attempts where summary->>'kind'='traverse'
        and summary#>>'{conditions,team}'='2' and summary->>'seconds'='312' and trace='[]'::jsonb;
    perform adventure_private.store_traverse(b,b,g,token,2,'Toni',proof);
    update public.adventure_party_members set tied=false where owner_id=a;
    assert not exists(select from adventure_private.traverse_arrivals where party=g);
    set local role authenticated;
    perform set_config('request.jwt.claim.sub',a::text,true);
    api:=public.adventure_records(a,'publish',id_result,1);
    assert api->'board'='[]'::jsonb;
    perform set_config('request.jwt.claim.sub',b::text,true);
    api:=public.adventure_records(b,'publish',id_result,2);
    assert jsonb_array_length(api->'board')=1;
    assert api#>>'{board,0,name}'='Marcheur 1 · Marcheur 2';
    assert api#>>'{board,0,seconds}'='312' and api#>>'{board,0,mine}'='true';
    assert not (api#>'{board,0}' ?| array['trace','movement','gates','packG','source','owner']);
    assert public.adventure_records(b,'trace',id_result,3)->>'available'='false';
    perform set_config('request.jwt.claim.sub',a::text,true);
    assert public.adventure_records(a,'remove',id_result,3)->'board'='[]'::jsonb;
    raise notice 'Traversée en cordée, nuit, contrôles, distance, double accord et retrait validés';
end $$;
rollback;
