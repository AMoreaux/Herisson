-- Run inside the disposable verified fixture. Leave its players unchanged.
begin;
set local role anon;
do $$
begin
    assert not has_function_privilege('public.adventure_save(uuid,bigint,uuid,uuid,text,uuid,boolean,text)', 'execute');
    assert not has_function_privilege('public.adventure_verified_read(uuid,uuid,text)', 'execute');
end $$;
set local role authenticated;
do $$
declare
    a uuid := '00000000-0000-0000-0000-000000000001';
    b uuid := '00000000-0000-0000-0000-000000000002';
    session_id uuid := gen_random_uuid();
    w uuid := gen_random_uuid();
    slot uuid;
    raw text;
    ack jsonb;
    snapshot jsonb;
begin
    perform set_config('request.jwt.claim.sub', a::text, true);
    perform set_config('request.headers','{}',true);
    begin perform public.adventure_verified_read(a,a,repeat('0',64));
        raise exception 'missing capability accepted'; exception when insufficient_privilege then null; end;
    perform set_config('request.headers',jsonb_build_object('x-adventure-secret',repeat('a',64))::text,true);
    begin perform public.adventure_verified_read(b,b,repeat('0',64));
        raise exception 'wrong journal owner accepted'; exception when insufficient_privilege then null; end;
    begin perform public.adventure_save(b,1,b,w,'{}',session_id);
        raise exception 'wrong save owner accepted'; exception when insufficient_privilege then null; end;
    snapshot := public.adventure_sync(a,p_session=>session_id,p_action=>'claim');
    slot := (snapshot->>'id')::uuid;
    raw := jsonb_set((snapshot->>'payload')::jsonb,'{simulation,seed}','18446744073709551615')::text
           || repeat(' ',200000);
    assert public.adventure_save(a,1,slot,w,raw,gen_random_uuid())->>'busy' = 'true';
    ack := public.adventure_save(a,1,slot,w,raw,session_id);
    assert ack->>'revision' = '2' and ack->>'write' = w::text and ack->>'id' = slot::text;
    assert not ack ? 'payload' and octet_length(ack::text) < 400;
    assert ack->>'payloadSha256' = encode(sha256(convert_to(raw,'UTF8')), 'hex');
    -- Same nonce and same bytes are idempotent. Any other contents conflict.
    assert public.adventure_save(a,1,slot,w,raw,session_id) = ack;
    snapshot := public.adventure_save(a,1,slot,w,raw || ' ',session_id);
    assert snapshot->>'conflict' = 'true' and snapshot->>'payload' = raw;
    assert not snapshot ? 'payloadSha256';
    assert public.adventure_save(a,1,slot,gen_random_uuid(),raw,session_id)->>'conflict' = 'true';
    snapshot := public.adventure_sync(a);
    assert snapshot->>'payload' = raw and snapshot->>'revision' = '2';
    raise notice 'Save response: % bytes full, % bytes compact',octet_length(snapshot::text),octet_length(ack::text);
end $$;
rollback;
