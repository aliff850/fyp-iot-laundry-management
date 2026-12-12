-- Review and apply after 023_device_active_maintenance_uniqueness.sql.
-- Per-user Web Push alert category preferences on public.profiles.
-- Empty object defaults every permitted push alert category to enabled in application logic;
-- in-app notification feed stays unaffected.
-- Application access runs through FastAPI; browser roles receive no table grants.
begin;

alter table public.profiles
    add column if not exists push_alert_preferences jsonb not null default '{}'::jsonb;

commit;
