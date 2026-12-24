-- Run with the party fixtures in the disposable local PostgreSQL cluster.
begin;
do $$
begin
    perform set_config('request.jwt.claim.sub',avatar(1)::text,true);
    assert public.adventure_massif(avatar(1),avatar(1)::text,avatar(1)) = '{"seat":0}'::jsonb;
end $$;
insert into adventure_private.relay(endpoint,secret)
    values('wss://massif.fixture.workers.dev/v1',repeat('a',64));
set local role authenticated;
do $$
declare
    invitation uuid:=gen_random_uuid();
    admission jsonb;
    party_a jsonb;
    party_b jsonb;
    a uuid:=avatar(1);
    b uuid:=avatar(2);
    step_a jsonb:='{"x":3301,"y":-3205,"harness":true,"rope":1}';
    step_b jsonb:='{"x":3302,"y":-3205,"harness":true,"rope":1}';
begin
    perform set_config('request.jwt.claim.sub',a::text,true);
    begin perform secret from adventure_private.relay; assert false;
    exception when insufficient_privilege then null; end;
    begin perform adventure_private.relay_ticket(a,a::text,'arbitrary'); assert false;
    exception when insufficient_privilege then null; end;
    begin perform public.adventure_massif(b,b::text,b); assert false;
    exception when insufficient_privilege then null; end;
    assert public.adventure_massif(a,a::text,b)='{"seat":-1}'::jsonb;
    admission:=public.adventure_massif(a,a::text,a);
    assert admission->>'endpoint'='wss://massif.fixture.workers.dev/v1';
    assert admission->>'ticket' ~ '^[0-9a-f]+[.][0-9a-f]{64}$';
    assert not (public.adventure_party_live(a,a,step_a) ? 'ticket');
    perform step(1,'invite',2,invitation);
    perform step(2,'accept',null,invitation);
    begin perform public.adventure_party_live(a,a,step_a); assert false;
    exception when insufficient_privilege then null; end;
    party_b:=public.adventure_party_live(b,b,step_b);
    perform set_config('request.jwt.claim.sub',a::text,true);
    party_a:=public.adventure_party_live(a,a,step_a);
    assert party_a->>'ticket' <> party_b->>'ticket';
    assert public.adventure_party_live(a,a,step_a,'{"op":"leave"}')->>'ticket' is null;
    perform set_config('request.jwt.claim.sub',b::text,true);
    assert public.adventure_party_live(b,b,step_b)->>'ticket' is null;
    perform set_config('test.massif',admission->>'ticket',true);
    perform set_config('test.party_a',party_a->>'ticket',true);
    perform set_config('test.party_b',party_b->>'ticket',true);
end $$;
reset role;
do $$
declare
    t text; payload bytea; grant_data jsonb; room text;
begin
    foreach t in array array['test.massif','test.party_a','test.party_b'] loop
        payload:=decode(split_part(current_setting(t),'.',1),'hex');
        assert extensions.hmac(payload,decode(repeat('a',64),'hex'),'sha256') =
            decode(split_part(current_setting(t),'.',2),'hex');
        grant_data:=convert_from(payload,'UTF8')::jsonb;
        assert grant_data->>'id'=avatar(case when t='test.party_b' then 2 else 1 end)::text;
        assert grant_data->>'key' ~ '^[0-9a-f]{64}$';
        assert (grant_data->>'until')::bigint <= extract(epoch from clock_timestamp())*1000+
            case when t='test.massif' then 30000 else 3000 end;
        if t='test.massif' then assert grant_data->>'room' is null;
        elsif t='test.party_a' then
            room:=grant_data->>'room';
            assert room ~ '^[0-9a-f]{64}$';
        else assert grant_data->>'room'=room;
        end if;
    end loop;
end $$;
rollback;
