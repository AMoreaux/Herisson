-- Operator-only cutover, never run as part of a build or automatic migration.
-- Stop admissions on the old API and drain outstanding requests first.
begin;
set local lock_timeout='5s';
lock table aneto_private.rooms, aneto_private.live, aneto_private.follows,
  aneto_private.grants in access exclusive mode;
do $$
declare
  job record;
  jobs integer := 0;
begin
  if exists (select from aneto_private.live l join aneto_private.rooms r using(id)
    where to_timestamp((room->>'start')::bigint / 1000.0) < now()+interval '30 minutes')
    or exists (select from aneto_private.follows where expires>now() and due<now()+interval '20 minutes')
  then raise exception 'Race or notification too close to cutover'; end if;

  for job in select jobid from cron.job where username=current_user and jobname in
    ('aneto-maintenance','aneto-simulation','aneto-simulation-history')
  loop
    perform cron.alter_job(job.jobid, active => false);
    jobs := jobs + 1;
  end loop;
  if jobs <> 3 then raise exception 'Expected the three competition jobs'; end if;
end $$;

revoke execute on function public.aneto_live(text,jsonb), public.aneto_exchange(text,jsonb),
  public.aneto_directory(), public.aneto_delete(text) from anon;
commit;
