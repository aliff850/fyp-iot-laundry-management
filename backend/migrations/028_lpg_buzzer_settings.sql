-- Apply after 027_lpg_zero_empty_scale.sql.
-- Adds per-node ESP32 passive buzzer configuration columns on public.lpg_node_config
-- and expands public.lpg_commands.action constraint to permit 'update_buzzer_settings'
-- and 'test_buzzer' without requiring maintenance mode.
-- Application access runs through FastAPI; browser roles receive no table grants.

begin;

alter table public.lpg_node_config
    add column if not exists buzzer_enabled boolean not null default true,
    add column if not exists buzzer_match_branch boolean not null default true,
    add column if not exists buzzer_warn_ppm numeric(9,1) null,
    add column if not exists buzzer_crit_ppm numeric(9,1) null,
    add column if not exists buzzer_warn_v numeric(4,2) null,
    add column if not exists buzzer_alarm_v numeric(4,2) null;

do $$
begin
    if not exists (
        select 1
        from pg_constraint
        where conrelid = 'public.lpg_node_config'::regclass
          and conname = 'lpg_node_config_buzzer_warn_ppm_check'
    ) then
        alter table public.lpg_node_config
            add constraint lpg_node_config_buzzer_warn_ppm_check
            check (buzzer_warn_ppm is null or buzzer_warn_ppm > 0);
    end if;

    if not exists (
        select 1
        from pg_constraint
        where conrelid = 'public.lpg_node_config'::regclass
          and conname = 'lpg_node_config_buzzer_crit_ppm_check'
    ) then
        alter table public.lpg_node_config
            add constraint lpg_node_config_buzzer_crit_ppm_check
            check (
                buzzer_crit_ppm is null
                or (buzzer_crit_ppm > 0 and (buzzer_warn_ppm is null or buzzer_crit_ppm > buzzer_warn_ppm))
            );
    end if;

    if not exists (
        select 1
        from pg_constraint
        where conrelid = 'public.lpg_node_config'::regclass
          and conname = 'lpg_node_config_buzzer_warn_v_check'
    ) then
        alter table public.lpg_node_config
            add constraint lpg_node_config_buzzer_warn_v_check
            check (buzzer_warn_v is null or buzzer_warn_v = 0 or (buzzer_warn_v >= 0.05 and buzzer_warn_v <= 3.30));
    end if;

    if not exists (
        select 1
        from pg_constraint
        where conrelid = 'public.lpg_node_config'::regclass
          and conname = 'lpg_node_config_buzzer_alarm_v_check'
    ) then
        alter table public.lpg_node_config
            add constraint lpg_node_config_buzzer_alarm_v_check
            check (buzzer_alarm_v is null or buzzer_alarm_v = 0 or (buzzer_alarm_v >= 0.05 and buzzer_alarm_v <= 3.30));
    end if;
end $$;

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
        'update_alert_settings',
        'update_buzzer_settings',
        'test_buzzer'
    ));

commit;
