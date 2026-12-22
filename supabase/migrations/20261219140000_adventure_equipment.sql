-- Upgrade stored projections in place, including existing saves (PostgreSQL 17+).
-- Personal ropes satisfy the party check. Only corde-30 uses the loan protocol.
alter table public.adventure_saves
    alter column party_harness set expression as (
        (payload::jsonb#>'{pack,stock}' @> '{"baudrier":{"slot":"worn","carried":1}}' or
         payload::jsonb#>'{pack,stock}' @> '{"baudrier-club":{"slot":"worn","carried":1}}' or
         payload::jsonb#>'{pack,stock}' @> '{"baudrier-leger":{"slot":"worn","carried":1}}') is true),
    alter column party_rope set expression as (
        ((payload::jsonb#>>'{pack,stock,corde-30,carried}'='1' and
          payload::jsonb#>>'{pack,stock,corde-30,slot}' in ('hand','bag')) or
         (payload::jsonb#>>'{pack,stock,corde-club,carried}'='1' and
          payload::jsonb#>>'{pack,stock,corde-club,slot}' in ('hand','bag')) or
         (payload::jsonb#>>'{pack,stock,corde-legere,carried}'='1' and
          payload::jsonb#>>'{pack,stock,corde-legere,slot}' in ('hand','bag'))) is true),
    alter column party_lit set expression as (
        (payload::jsonb#>>'{pack,light}' in ('1','2','3') and
         ((payload::jsonb#>>'{pack,stock,frontale-compacte,slot}'='worn' and
           (payload::jsonb#>>'{pack,stock,frontale-compacte,charge}')::integer>0) or
          (payload::jsonb#>>'{pack,stock,frontale-endurance,slot}'='worn' and
           (payload::jsonb#>>'{pack,stock,frontale-endurance,charge}')::integer>0) or
          (payload::jsonb#>>'{pack,stock,frontale-sprint,slot}'='worn' and
           (payload::jsonb#>>'{pack,stock,frontale-sprint,charge}')::integer>0))) is true);
