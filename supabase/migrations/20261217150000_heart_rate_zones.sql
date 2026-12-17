-- NULL marks a profile that predates zone sync. A deliberate reset is "reserve".
-- The existing private profile policies and consent apply to this column.
alter table public.profil_physio
  add column if not exists
  hr_zones jsonb
  constraint profil_physio_hr_zones_check check (
    case
      when hr_zones is null or hr_zones in ('"reserve"'::jsonb, '"max"'::jsonb) then true
      when jsonb_typeof(hr_zones) = 'object'
        and hr_zones ? 'custom'
        and hr_zones - 'custom' = '{}'::jsonb
        -- Exactly five whole bpm values, with no strings, fractions or nulls.
        and (hr_zones -> 'custom')::text ~ '^\[[0-9]{2,3}(, *[0-9]{2,3}){4}\]$'
      then 30 <= (hr_zones #>> '{custom,0}')::int
        and (hr_zones #>> '{custom,0}')::int < (hr_zones #>> '{custom,1}')::int
        and (hr_zones #>> '{custom,1}')::int < (hr_zones #>> '{custom,2}')::int
        and (hr_zones #>> '{custom,2}')::int < (hr_zones #>> '{custom,3}')::int
        and (hr_zones #>> '{custom,3}')::int < (hr_zones #>> '{custom,4}')::int
        and (hr_zones #>> '{custom,4}')::int <= round(hr_max::numeric)
      else false
    end
  );
