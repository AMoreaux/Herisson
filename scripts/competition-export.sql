-- Keep this result in the migration process, never in terminal output or Git.
begin read only;
do $$
begin
  if exists (select from cron.job where active and jobname in
    ('aneto-maintenance','aneto-simulation','aneto-simulation-history'))
    or has_function_privilege('anon','public.aneto_exchange(text,jsonb)','execute')
    or has_function_privilege('anon','public.aneto_live(text,jsonb)','execute')
    or has_function_privilege('anon','public.aneto_directory()','execute')
    or has_function_privilege('anon','public.aneto_delete(text)','execute')
  then raise exception 'Freeze the competition journal before transfer'; end if;
end $$;

select json_build_object(
  'races', coalesce((select json_agg(json_build_object(
    'room',r.room,'version',r.version,'expires',floor(extract(epoch from r.expires)*1000),
    'due',floor(extract(epoch from l.due)*1000)) order by r.id)
    from aneto_private.rooms r left join aneto_private.live l using(id) where r.expires>now()),'[]'),
  'tickets', coalesce((select json_agg(json_build_object('ticket',ticket,'entry',entry,
    'expires',floor(extract(epoch from expires)*1000)) order by ticket)
    from aneto_private.grants where expires>now()),'[]'),
  'alerts', coalesce((select json_agg(json_build_object(
    'id',f.id,'owner',f.owner,'endpoint',f.endpoint,'level',f.level,'data',f.data,'sent',f.sent,
    'due',floor(extract(epoch from f.due)*1000),'expires',floor(extract(epoch from f.expires)*1000))
    order by f.id,f.endpoint)
    from aneto_private.follows f join aneto_private.rooms r using(id)
    where f.expires>now() and r.expires>now()),'[]')
);
commit;
