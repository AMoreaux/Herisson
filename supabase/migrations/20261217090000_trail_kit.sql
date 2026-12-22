-- Add two optional slots. Existing JSON, size ceiling, RLS and grants stay intact.
alter table public.sac add constraint sac_materiel_trail_check check (
  materiel is null or (
    jsonb_typeof(materiel) = 'object'
    and pg_column_size(materiel) <= 4096
    and (materiel - 'crampons' - 'piolet' - 'batons' - 'chaussures' - 'sac') = '{}'::jsonb
  )
) not valid;
alter table public.sac validate constraint sac_materiel_trail_check;
alter table public.sac drop constraint sac_materiel_check;
alter table public.sac rename constraint sac_materiel_trail_check to sac_materiel_check;
comment on column public.sac.materiel is 'Optional trail equipment slots: crampons, piolet, batons, chaussures, sac.';
