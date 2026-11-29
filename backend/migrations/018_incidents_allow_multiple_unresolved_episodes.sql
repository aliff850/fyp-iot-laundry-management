-- Review and apply after 017_branch_maintenance_schedules.sql.
-- Narrow idx_incidents_one_active_per_condition so only concurrently active hardware
-- episodes are constrained per (device_id, condition_key). Cleared-but-unresolved
-- historical episodes no longer block creating a brand-new incident when a new burst occurs.

begin;

drop index if exists public.idx_incidents_one_active_per_condition;

create unique index idx_incidents_one_active_per_condition
    on public.incidents (device_id, condition_key)
    where edge_condition_state = 'active';

commit;
