-- Only the race service holds this capability. It checks the signed-in
-- account before calling this RPC. Child rows are removed by their FKs.
begin;
create function public.aneto_delete(race_id text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare
  supplied text := current_setting('request.headers',true)::jsonb->>'x-aneto-secret';
  players jsonb;
  player jsonb;
  message jsonb;
begin
  if supplied is null or not exists (
    select 1 from aneto_private.config where digest=encode(sha256(convert_to(supplied,'UTF8')),'hex')
  ) then raise insufficient_privilege using message='Access denied'; end if;
  if race_id is null or race_id !~ '^[a-f0-9]{32}$' then
    raise invalid_parameter_value using message='Invalid race';
  end if;
  delete from aneto_private.rooms where id=race_id returning room->'players' into players;
  if not found then return false; end if;

  -- Let open screens recheck the journal. Polling covers a missed broadcast.
  begin
    message := jsonb_build_object('id',race_id,'refresh',true);
    perform realtime.send(message,'frame','aneto:'||race_id,true);
    for player in select * from jsonb_array_elements(players) loop
      perform realtime.send(message,'frame','aneto:'||race_id||':'||(player->>'owner'),true);
    end loop;
  exception when others then
    raise warning 'Aneto broadcast unavailable (%)',sqlstate;
  end;
  return true;
end $$;
revoke all on function public.aneto_delete(text) from public, anon, authenticated;
grant execute on function public.aneto_delete(text) to anon;
commit;
