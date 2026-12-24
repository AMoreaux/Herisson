-- A stricter local closure may invalidate a segment, never relax the server.
begin;
set local lock_timeout='2s';
do $migration$
declare
    body text := pg_get_functiondef('public.adventure_party_step(uuid,uuid,jsonb,jsonb)'::regprocedure);
    updated text;
begin
    updated := replace(body,'me.denied_from<->point(pos_x,pos_y)<=3 then',
        'me.denied_from<->point(pos_x,pos_y)<=3 and
         me.denied_from<->point(pos_x,pos_y) < me.denied_from<->point(me.x,me.y) then');
    if updated=body then raise exception 'Unexpected retry rule'; end if;
    body := updated;
    updated := replace(body,'(not terrain.allowed or (terrain.required>=2 and (not connected or terrain.required>n)))',
        $gate$(not terrain.allowed or (p_step#>>'{gate,reason}') is not null or
          (greatest(terrain.required,least(3,coalesce((p_step#>>'{gate,minimum}')::integer,1)))>=2 and
           (not connected or greatest(terrain.required,least(3,coalesce((p_step#>>'{gate,minimum}')::integer,1)))>n)))$gate$);
    if updated=body then raise exception 'Unexpected local gate'; end if;
    execute updated;
end $migration$;
commit;
