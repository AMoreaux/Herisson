-- pg_cron records 14,400 runs per day for the six-second job even when
-- there is no race. Bound its own diagnostics without touching any other job.
begin;
select cron.schedule('aneto-simulation-history', '17 3 * * *', $job$
  delete from cron.job_run_details as run
  using cron.job as task
  where run.jobid = task.jobid
    and task.jobname = 'aneto-simulation'
    and run.username = current_user
    and run.end_time < now() - interval '7 days';
$job$);
commit;
