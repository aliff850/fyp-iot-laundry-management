-- Apply after 028_lpg_buzzer_settings.sql.
-- Allows rejected personnel to submit a new join request (same or different organization)
-- while preserving all historical join_requests and immutable join_request_decisions rows.
-- Existing rows are not modified, deleted, or invalidated.
-- Application access runs through FastAPI; browser roles receive no table grants.

begin;

do $$
declare
    r record;
begin
    for r in
        select c.conname
        from pg_constraint c
        join pg_attribute a
          on a.attrelid = c.conrelid
         and a.attnum = any(c.conkey)
        where c.conrelid = 'public.join_requests'::regclass
          and c.contype = 'u'
          and array_length(c.conkey, 1) = 1
          and a.attname = 'user_id'
    loop
        execute format('alter table public.join_requests drop constraint %I', r.conname);
    end loop;
end $$;

create unique index if not exists join_requests_one_open_per_user_idx
    on public.join_requests (user_id)
    where state in ('pending', 'approval_pending');

commit;
