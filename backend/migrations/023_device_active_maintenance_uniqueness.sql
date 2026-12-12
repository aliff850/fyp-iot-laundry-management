-- Review and apply after 022_user_notification_read_states.sql.
-- Widen unique_active_device_per_branch to cover both 'active' and 'maintenance'
-- so a device under maintenance can never gain a duplicate active row on the same branch.

begin;

drop index if exists public.unique_active_device_per_branch;

create unique index if not exists unique_live_device_per_branch
    on public.devices (branch_id, source_id)
    where status in ('active', 'maintenance');

commit;
