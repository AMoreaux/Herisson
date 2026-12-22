-- Optional personal pace factors. No activity, GPS or heart-rate samples.
alter table public.profil_physio
  add column if not exists
  efficiency jsonb not null default '{}'::jsonb
  constraint profil_physio_efficiency_check check (
    jsonb_typeof(efficiency) = 'object'
    and (efficiency - 'road' - 'trail') = '{}'::jsonb
    and (not (efficiency ? 'road') or (
      jsonb_typeof(efficiency -> 'road') = 'number'
      and (efficiency ->> 'road')::numeric between 0.65 and 1.20))
    and (not (efficiency ? 'trail') or (
      jsonb_typeof(efficiency -> 'trail') = 'number'
      and (efficiency ->> 'trail')::numeric between 0.65 and 1.20))
  );
