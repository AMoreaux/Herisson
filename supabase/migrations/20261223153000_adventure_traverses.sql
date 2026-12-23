-- Keep the existing private replay entry point, identity checks and grants.
-- A traversal has a checkpoint per hut, never a public ghost track.
do $migration$
declare
  body text;
  updated text;
begin
  body := pg_get_functiondef('public.adventure_accept_replay(uuid[],text[],jsonb)'::regprocedure);
  updated := replace(body,
    $old$not in ('segment','summit','endurance')$old$,
    $new$not in ('segment','summit','endurance','traverse')$new$);
  if updated = body then raise exception 'Unexpected replay kinds'; end if;
  body := updated;
  updated := replace(body,
    $old$if required is distinct from p_proof->'checks' then$old$,
    $new$if r->>'kind'='traverse' and (
      n<>1 or p_proof->>'start' is distinct from 'replayed-v1'
      or jsonb_array_length(required) not in (3,4,6)
      or jsonb_array_length(positions)<>jsonb_array_length(required)
      or jsonb_typeof(r->'route') is distinct from 'array'
      or jsonb_array_length(r->'route')<>jsonb_array_length(r->'via')
      or (select count(distinct id) from jsonb_array_elements_text(required) id
          where id ~ '^refuge:(way|node)/[0-9]+$')<>jsonb_array_length(required)
    ) then raise exception 'invalid traverse' using errcode='22023'; end if;
    if required is distinct from p_proof->'checks' then$new$);
  if updated = body then raise exception 'Missing replay controls'; end if;
  body := updated;
  updated := replace(body,
    $old$r->>'kind'<>'endurance'$old$,
    $new$r->>'kind' not in ('endurance','traverse')$new$);
  if updated = body then raise exception 'Unexpected replay trace policy'; end if;
  execute updated;

  body := pg_get_functiondef('public.adventure_records(uuid,text,uuid,bigint)'::regprocedure);
  updated := replace(body,
    $old$a.summary->>'kind'<>'endurance'$old$,
    $new$a.summary->>'kind' not in ('endurance','traverse')$new$);
  if updated = body then raise exception 'Unexpected ghost read policy'; end if;
  body := updated;
  updated := replace(body,
    $old$entry.summary->>'kind'='endurance'$old$,
    $new$entry.summary->>'kind' in ('endurance','traverse')$new$);
  if updated = body then raise exception 'Unexpected ghost sharing policy'; end if;
  execute updated;
end
$migration$;
