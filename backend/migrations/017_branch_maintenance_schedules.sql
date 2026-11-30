-- Review and apply after 016_lpg_tare_and_log_kind_constraints.sql.
-- Adds lightweight branch-scoped JSONB maintenance_schedules storage directly on
-- public.branches (matching public.branches.weekly_hours), inheriting existing RLS
-- and revoked anon/authenticated table grants without creating a new table.

begin;

alter table public.branches
    add column if not exists maintenance_schedules jsonb not null default '[]'::jsonb;

commit;
