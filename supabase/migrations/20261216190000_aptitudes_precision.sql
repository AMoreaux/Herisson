-- Existing levels 1, 2, 3, 4, 5 correspond to scores 0, 25, 50, 75, 100.
-- A point is 1/25 of a level. Preserve the existing key and type restrictions.
alter table public.profil_physio
  drop constraint profil_physio_aptitudes_check,
  add constraint profil_physio_aptitudes_check
  check (jsonb_typeof(aptitudes) = 'object'
    and (aptitudes - array['climb','descent','technique','poles','digestion','heat','altitude','endurance','recovery']) = '{}'::jsonb
    and not jsonb_path_exists(aptitudes, 'strict $.* ? (@.type() != "number")')
    and not jsonb_path_exists(aptitudes, '$.* ? (@ < 1 || @ > 5 || @ * 25 != (@ * 25).floor())'));
