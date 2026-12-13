-- Apply after 026_branch_lpg_alert_settings.sql.
-- Expands public.lpg_commands.action constraint to permit 'zero_empty_scale'
-- so operators in maintenance mode can zero the HX711 hardware empty-scale offset.
-- Application access runs through FastAPI; browser roles receive no table grants.

begin;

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
        'zero_empty_scale',
        'start_maintenance',
        'complete_maintenance',
        'update_alert_settings'
    ));

commit;
