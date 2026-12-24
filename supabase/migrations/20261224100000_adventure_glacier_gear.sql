-- Recompute existing saves as well. A slot alone cannot prove the item is carried.
-- The catalogue matrix in test-adventure-party.sh checks both glacier and steep use.
begin;
set local lock_timeout = '2s';
alter table public.adventure_saves
    alter column party_ice_gear set expression as (
        ((payload::jsonb#>'{pack,stock}' @> '{"petzl-irvis-leverlock-fil":{"slot":"worn","carried":1}}' or
          payload::jsonb#>'{pack,stock}' @> '{"petzl-vasak-leverlock-fil":{"slot":"worn","carried":1}}' or
          payload::jsonb#>'{pack,stock}' @> '{"simond-makalu-12-semi-auto":{"slot":"worn","carried":1}}' or
          payload::jsonb#>'{pack,stock}' @> '{"simond-makalu-12-auto":{"slot":"worn","carried":1}}') and
         (payload::jsonb#>'{pack,stock}' @> '{"petzl-gully-45-panne":{"slot":"hand","carried":1}}' or
          payload::jsonb#>'{pack,stock}' @> '{"petzl-summit-evo-52":{"slot":"hand","carried":1}}')) is true);
commit;
