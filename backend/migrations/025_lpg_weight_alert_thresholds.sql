-- Apply after 024_push_alert_preferences.sql.
-- Adds configurable per-node LPG weight warning/critical thresholds (kg),
-- cloud-authoritative timestamp for two-way sync safety, and permits
-- 'update_alert_settings' in public.lpg_commands.
-- Application access runs through FastAPI; browser roles receive no table grants.

begin;

alter table public.lpg_node_config
    add column if not exists low_lpg_warn_kg numeric(6,2) null,
    add column if not exists low_lpg_crit_kg numeric(6,2) null,
    add column if not exists alert_settings_updated_at timestamptz null;

do $$
declare
    r record;
begin
    for r in
        select conname
        from pg_constraint
        where conrelid = 'public.lpg_commands'::regclass
          and contype = 'c'
          and pg_get_constraintdef(oid) ilike '%action%'
    loop
        execute format('alter table public.lpg_commands drop constraint %I', r.conname);
    end loop;
end $$;

alter table public.lpg_commands
    add constraint lpg_commands_action_check
    check (action in (
        'start_tank_swap',
        'complete_tank_swap',
        'calibrate_gas_baseline',
        'set_tare_weight',
        'start_maintenance',
        'complete_maintenance',
        'update_alert_settings'
    ));

commit;
