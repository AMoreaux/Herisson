-- Private by default, idempotent on retry, no trace even after publication.
do $$
declare
  a uuid:='00000000-0000-0000-0000-000000000001';
  b uuid:='00000000-0000-0000-0000-000000000002';
  proof jsonb := '{
    "start":"replayed-v1","weather":"partial","members":1,"ticks":5400,
    "catalogue":"2026-12-17","terrain":"maladeta-4","rules":1,
    "checks":["refuge:way/63820853","refuge:way/1190012180","refuge:way/220270171"],
    "result":{"kind":"traverse","id":"verified:traverse:1","packG":2700,"at":1798675200,
      "from":"refuge:way/63820853","via":["refuge:way/1190012180"],"to":"refuge:way/220270171",
      "startName":"Hospice de France","route":["Vénasque"],"finishName":"Rencluse",
      "metres":11500,"ascent":1400,"seconds":5400,"conditions":{"team":1,"changed":false,"partial":true},
      "trace":[[0,0,0],[15000,20000,3200],[45000,22000,5400]]}
  }';
  bad jsonb;
  result_id uuid;
  answer jsonb;
begin
  foreach bad in array array[
    proof||'{"start":"fresh-v1"}'::jsonb,
    jsonb_set(proof,'{checks,1}','"refuge:way/390374444"'),
    jsonb_set(proof,'{result,trace}','[[0,0,0],[45000,22000,5400]]'),
    jsonb_set(proof,'{result,conditions,changed}','true'),
    jsonb_set(proof,'{result,seconds}','1')
  ] loop
    begin
      perform public.adventure_accept_replay(array[a],array['Lou'],bad);
      raise exception 'Invalid traversal accepted';
    exception when invalid_parameter_value then null;
    end;
  end loop;
  result_id:=public.adventure_accept_replay(array[a],array['Lou'],proof);
  assert public.adventure_accept_replay(array[a],array['Lou'],proof)=result_id;
  assert (select trace='[]'::jsonb from public.adventure_attempts where id=result_id);
  set local role authenticated;
  perform set_config('request.jwt.claim.sub',b::text,true);
  assert not exists(select from jsonb_array_elements(public.adventure_records(b)->'board') t where t->>'id'=result_id::text);
  perform set_config('request.jwt.claim.sub',a::text,true);
  perform public.adventure_records(a,'publish',result_id,1);
  begin
    perform public.adventure_records(a,'share',result_id,2);
    raise exception 'Traversal ghost shared';
  exception when invalid_parameter_value then null;
  end;
  perform set_config('request.jwt.claim.sub',b::text,true);
  select t into strict answer from jsonb_array_elements(public.adventure_records(b)->'board') t where t->>'id'=result_id::text;
  assert answer->>'kind'='traverse' and answer->>'seconds'='5400' and answer->'via'=proof#>'{result,via}';
  assert not (answer ?| array['trace','packG','source','owner']) and answer->>'ghost'='false';
  assert public.adventure_records(b,'trace',result_id,2)->>'available'='false';
  perform set_config('request.jwt.claim.sub',a::text,true);
  perform public.adventure_records(a,'remove',result_id,2);
  perform set_config('request.jwt.claim.sub',b::text,true);
  assert not exists(select from jsonb_array_elements(public.adventure_records(b)->'board') t where t->>'id'=result_id::text);
  reset role;
end $$;
