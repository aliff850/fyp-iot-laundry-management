-- Apply after 025_lpg_weight_alert_thresholds.sql.
-- Moves LPG warning alert thresholds to branch-wide JSONB storage on public.branches
-- (matching weekly_hours / maintenance_schedules with zero new tables) and removes
-- the per-node threshold columns added in 025 from public.lpg_node_config.
begin;

alter table public.branches
    add column if not exists lpg_alert_settings jsonb not null default
        '{"gas_warn_ppm": 20.0, "gas_crit_ppm": 80.0, "low_lpg_warn_kg": null, "low_lpg_crit_kg": null}'::jsonb;

do $$
begin
    if not exists (
        select 1
        from pg_constraint
        where conrelid = 'public.branches'::regclass
          and conname = 'branches_lpg_alert_settings_object_check'
    ) then
        alter table public.branches
            add constraint branches_lpg_alert_settings_object_check
            check (jsonb_typeof(lpg_alert_settings) = 'object');
    end if;

    if exists (
        select 1
        from information_schema.columns
        where table_schema = 'public'
          and table_name = 'lpg_node_config'
          and column_name = 'alert_settings_updated_at'
    ) then
        update public.branches b
        set lpg_alert_settings = jsonb_build_object(
            'gas_warn_ppm', src.gas_warn_ppm,
            'gas_crit_ppm', src.gas_crit_ppm,
            'low_lpg_warn_kg', src.low_lpg_warn_kg,
            'low_lpg_crit_kg', src.low_lpg_crit_kg,
            'updated_by', src.updated_by_label,
            'updated_at', src.alert_settings_updated_at
        )
        from (
            select distinct on (branch_id)
                   branch_id, gas_warn_ppm, gas_crit_ppm,
                   low_lpg_warn_kg, low_lpg_crit_kg,
                   updated_by_label, alert_settings_updated_at
            from public.lpg_node_config
            where alert_settings_updated_at is not null
            order by branch_id, alert_settings_updated_at desc
        ) src
        where b.id = src.branch_id;
    end if;
end $$;

alter table public.lpg_node_config
    drop column if exists low_lpg_warn_kg,
    drop column if exists low_lpg_crit_kg,
    drop column if exists alert_settings_updated_at;

commit;
