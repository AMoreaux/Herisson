-- Keep the existing jobs, owners and signed HTTP commands. Only the frequency
-- of maintenance and the active flag of simulation depend on queue membership.
begin;
lock table aneto_private.live, aneto_private.follows in share row exclusive mode;

create function aneto_private.refresh_schedule() returns void
language plpgsql set search_path = '' as $$
declare
  simulation cron.job%rowtype;
  maintenance cron.job%rowtype;
  running boolean;
  cadence text;
begin
  -- Serialize the last removal with the first insertion. Read both queues
  -- AFTER acquiring the lock, with a fresh READ COMMITTED snapshot.
  perform pg_advisory_xact_lock(19632, 1400);
  select * into strict simulation from cron.job
    where jobname='aneto-simulation' and username=current_user;
  select * into strict maintenance from cron.job
    where jobname='aneto-maintenance' and username=current_user;

  running := exists (select from aneto_private.live);
  if simulation.active is distinct from running then
    perform cron.alter_job(simulation.jobid, active => running);
  end if;

  cadence := case when exists (select from aneto_private.follows)
    then '30 seconds' else '0 * * * *' end;
  if maintenance.schedule <> cadence then
    perform cron.alter_job(maintenance.jobid, schedule => cadence);
  end if;
end $$;
revoke all on function aneto_private.refresh_schedule() from public, anon, authenticated;

create function aneto_private.queue_changed() returns trigger
language plpgsql set search_path = '' as $$
begin
  perform aneto_private.refresh_schedule();
  return null;
end $$;
revoke all on function aneto_private.queue_changed() from public, anon, authenticated;

-- Claims and progress only UPDATE due/frame. Never touch cron on those paths.
create trigger aneto_live_schedule after insert or delete on aneto_private.live
  for each statement execute function aneto_private.queue_changed();
create trigger aneto_alert_schedule after insert or delete on aneto_private.follows
  for each statement execute function aneto_private.queue_changed();

select aneto_private.refresh_schedule();
select cron.alter_job(
  (select jobid from cron.job where jobname='aneto-simulation-history' and username=current_user),
  command => $job$
    delete from cron.job_run_details as run
    using cron.job as task
    where run.jobid=task.jobid and task.username=current_user and run.username=current_user
      and task.jobname in ('aneto-simulation', 'aneto-maintenance')
      and run.end_time < now() - interval '7 days';
  $job$
);
commit;
