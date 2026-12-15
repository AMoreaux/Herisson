-- Optional profile extension. Existing rows retain neutral trail settings.
alter table public.profil_physio
  add column if not exists
  aptitudes jsonb not null default '{}'::jsonb
  check (jsonb_typeof(aptitudes) = 'object'
    and (aptitudes - array['climb','descent','technique','poles','digestion','heat','altitude','endurance','recovery']) = '{}'::jsonb
    and not jsonb_path_exists(aptitudes, 'strict $.* ? (@.type() != "number")')
    and not jsonb_path_exists(aptitudes, '$.* ? (@ < 1 || @ > 5 || @ != @.floor())'));
