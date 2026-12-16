-- Private display choices only, protected by the existing owner-only profile
-- policies. NULL leaves previous device-specific portraits untouched.
alter table public.profil_physio
  add column if not exists appearance jsonb
  check (appearance is null or (
    jsonb_typeof(appearance) = 'object'
    and (appearance - array['sex', 'portrait', 'runner']) = '{}'::jsonb
    and ((appearance ->> 'sex') is null or appearance ->> 'sex' in ('female', 'male'))
    and ((appearance ->> 'portrait') is null or appearance ->> 'portrait' in ('female', 'male'))
    and ((appearance ->> 'runner') is null or appearance ->> 'runner' in ('female', 'male'))
  ));
