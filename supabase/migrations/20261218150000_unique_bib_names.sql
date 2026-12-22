begin;

-- Keep the public bib in Auth, but enforce ownership independently of the
-- client (including direct Auth updates). Never expose a list of players.
create schema bib_private;
revoke all on schema bib_private from public, anon, authenticated;
create table bib_private.names (
  user_id uuid primary key references auth.users(id) on delete cascade
    deferrable initially deferred,
  name_key text not null unique
);
alter table bib_private.names enable row level security;

-- Match String.trim() and NFC in the viewer, even for direct Auth requests.
create function bib_private.clean_name(candidate text)
returns text language sql immutable strict set search_path = '' as $$
  select normalize(btrim(candidate,
    U&'\0009\000A\000B\000C\000D\0020\00A0\1680\2000\2001\2002\2003\2004\2005\2006\2007\2008\2009\200A\2028\2029\202F\205F\3000\FEFF'), NFC)
$$;

create function bib_private.name_key(candidate text)
returns text language sql immutable strict set search_path = '' as $$
  select lower(regexp_replace(bib_private.clean_name(candidate), ' +', ' ', 'g'))
$$;

-- Start at the same animal and number as defaultBibName() in the viewer.
-- A collision advances to the next number, then to the next animal.
create function bib_private.default_name(uid uuid, attempt integer)
returns text language plpgsql immutable strict set search_path = '' as $$
declare
  animals constant text[] := array['Isard','Marmotte','Lynx','Renard','Aigle','Ours','Loup','Gypaète'];
  hash bigint := 2166136261;
begin
  if attempt >= 72000 then
    return 'Coureur ' || attempt;
  end if;
  for i in 1..length(uid::text) loop
    hash := ((hash # ascii(substr(uid::text, i, 1))) * 16777619) % 4294967296;
  end loop;
  return animals[1 + (hash % 8 + attempt / 9000) % 8] || ' ' || (1000 + (hash / 8 + attempt) % 9000);
end
$$;

-- The deferred FK lets the BEFORE INSERT trigger reserve a name before the
-- new Auth row exists. A failed signup rolls the reservation back too.
create function bib_private.reserve_name()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  bib jsonb := new.raw_user_meta_data->'pyrenees3d_bib';
  requested text;
  chosen text;
  attempt integer := 0;
begin
  if new.deleted_at is not null then
    delete from bib_private.names where user_id = new.id;
    return new;
  end if;
  if jsonb_typeof(new.raw_user_meta_data) is distinct from 'object' then
    new.raw_user_meta_data := '{}'::jsonb;
  end if;
  -- An unrelated provider refresh should never reset an existing nickname.
  if tg_op = 'UPDATE' and bib is null then
    bib := old.raw_user_meta_data->'pyrenees3d_bib';
  end if;
  if jsonb_typeof(bib) is distinct from 'object' then
    bib := '{}'::jsonb;
  end if;
  requested := bib_private.clean_name(bib->>'name');
  if length(requested) > 24 or requested ~ '[[:cntrl:]]' then
    raise exception 'Invalid bib name' using errcode = '22023';
  end if;
  loop
    chosen := coalesce(nullif(requested, ''), bib_private.default_name(new.id, attempt));
    begin
      insert into bib_private.names(user_id, name_key)
        values (new.id, bib_private.name_key(chosen))
        on conflict (user_id) do update set name_key = excluded.name_key;
      exit;
    exception when unique_violation then
      if nullif(requested, '') is not null then raise; end if;
      attempt := attempt + 1;
    end;
  end loop;
  new.raw_user_meta_data := jsonb_set(new.raw_user_meta_data,
    '{pyrenees3d_bib}', bib || jsonb_build_object('name', chosen));
  return new;
end
$$;
revoke all on function bib_private.reserve_name() from public, anon, authenticated;

create trigger reserve_bib_name before insert or update of raw_user_meta_data, deleted_at
  on auth.users for each row execute function bib_private.reserve_name();

-- Claim explicit names first. Abort on pre-existing duplicates rather than
-- silently renaming a player. Only then allocate missing automatic names.
update auth.users set raw_user_meta_data = raw_user_meta_data
  where deleted_at is null and bib_private.clean_name(raw_user_meta_data #>> '{pyrenees3d_bib,name}') <> '';
update auth.users set raw_user_meta_data = raw_user_meta_data
  where deleted_at is null and coalesce(bib_private.clean_name(raw_user_meta_data #>> '{pyrenees3d_bib,name}'), '') = '';

-- Auth can mask a trigger error. Diagnose a failed save without returning
-- anyone else's metadata. This check is never used to authorise a write.
create function public.bib_name_taken(candidate text)
returns boolean language sql stable security definer set search_path = '' as $$
  select auth.uid() is not null and length(candidate) between 1 and 24 and exists (
    select from bib_private.names
    where name_key = bib_private.name_key(candidate) and user_id <> auth.uid()
  )
$$;
revoke all on function public.bib_name_taken(text) from public, anon;
grant execute on function public.bib_name_taken(text) to authenticated;
commit;
