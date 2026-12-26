begin;

-- A write-only period is possible before an administrator verifies the
-- creator's account. No one can pass the dashboard's creator = auth.uid()
-- check while it is null. The existing included view also returns no rows.
alter table herisson_analytics.settings
    alter column creator drop not null,
    add constraint publication_needs_creator check (not publish or creator is not null);

create or replace function public.analytics_allowed() returns boolean
language sql stable security definer set search_path = '' as $$
    select exists (
        select from herisson_analytics.settings s, auth.users u
        where s.enabled and u.id = auth.uid() and u.id is distinct from s.creator
        and not u.is_anonymous and u.deleted_at is null
        and not exists (select from herisson_analytics.excluded e where e.player = u.id)
        and exists (
            select from auth.identities i where i.user_id = u.id and
            (i.provider in ('custom:strava', 'custom:coros') or
             (i.provider = 'email' and u.email_confirmed_at is not null and u.email <> ''))
        )
    )
$$;
revoke all on function public.analytics_allowed() from public, anon;
grant execute on function public.analytics_allowed() to authenticated;

commit;
