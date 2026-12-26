-- Two private broadcast signals between devices of the same account.
-- No permission to read or change the save or the session is granted here.
begin;
create policy "adventure handoff receive" on realtime.messages for select to authenticated using (
    extension = 'broadcast' and topic = (select realtime.topic())
    and topic = 'aventure-reprise:' || (select auth.uid())::text
);
create policy "adventure handoff send" on realtime.messages for insert to authenticated with check (
    extension = 'broadcast' and topic = (select realtime.topic())
    and topic = 'aventure-reprise:' || (select auth.uid())::text
);

-- Keep five slots. Reserve up to two for distinct arrivals or successes so
-- the automatic saves made on the next stretch do not evict them in a minute.
alter table public.adventure_history
    add column shelter text,
    add column successes text,
    add column milestone boolean not null default false;

create or replace function public.archive_adventure(uid uuid, stamp timestamptz, data text)
returns void language plpgsql set search_path = '' as $$
declare
    checkpoint jsonb := data::jsonb;
    hut text := checkpoint #>> '{book,shelter}';
    wins text := checkpoint #>> '{journey,last_success,0}';
    previous record;
begin
    select shelter, successes into previous from public.adventure_history
        where owner_id = uid order by sequence desc limit 1;
    insert into public.adventure_history(owner_id, saved_at, payload, shelter, successes, milestone)
    values (uid, stamp, data, hut, wins,
            (hut is not null and hut is distinct from previous.shelter)
            or (coalesce(wins, '0') <> '0' and wins is distinct from previous.successes));

    delete from public.adventure_history where owner_id = uid and sequence in (
        select sequence from (
            select sequence, milestone,
                   row_number() over (partition by milestone order by sequence desc) as recency
            from public.adventure_history where owner_id = uid
        ) slots order by (milestone and recency <= 2) desc, sequence desc offset 5
    );
end $$;
commit;
