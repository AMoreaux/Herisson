-- Keep deployed function signatures, owner checks, grants and adventure proofs.
-- Refuse schema drift instead of silently updating only some entry points.
do $migration$
declare
  fn record;
  updated text;
  total int := 0;
begin
  for fn in
    select pg_get_functiondef(oid) as body from pg_proc
    where pronamespace='public'::regnamespace and prosecdef
      and proname in ('adventure_sync','adventure_records','adventure_verified','adventure_seat')
  loop
    updated := regexp_replace(fn.body,
      $old$provider in \('custom:strava', *'custom:coros'\)$old$,
      $new$(provider in ('custom:strava','custom:coros') or
        (provider='email' and exists (
          select 1 from auth.users u where u.id=identities.user_id
            and u.email_confirmed_at is not null and u.email <> '' and not u.is_anonymous
        )))$new$);
    if updated = fn.body or position('email_confirmed_at' in fn.body)>0 then
      raise exception 'Unexpected adventure identity rule';
    end if;
    execute updated;
    total := total + 1;
  end loop;
  if total <> 4 then raise exception 'Expected four adventure functions'; end if;
end $migration$;
