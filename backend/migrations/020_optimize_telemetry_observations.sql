-- Migration 020: Purge unused simulated machine history, materialize effective_at,
-- add covering/partial LPG telemetry indexes, and add 90-day rolling retention helper.

begin;

-- 1. Remove historical machine (washer/dryer/washer_dryer) rows from telemetry_observations.
-- Machine live status and cycle history live exclusively in machine_latest,
-- machine_cycles, and machine_cycle_daily_runtime.
delete from public.telemetry_observations o
using public.devices d
where o.device_id = d.id
  and d.device_type in ('washer', 'dryer', 'washer_dryer');

-- 2. Materialize effective_at so records, LPG stats, and analytics queries avoid
-- evaluating unindexed JSONB CASE expressions at query time.
alter table public.telemetry_observations
    add column if not exists effective_at timestamptz;

update public.telemetry_observations
set effective_at = case
    when coalesce(quality->>'source_time_quality', '') in ('device_reported', 'assumed_utc')
         and source_recorded_at is not null
         and source_recorded_at <= gateway_receipt_at + interval '60 seconds'
    then least(source_recorded_at, gateway_receipt_at)
    else gateway_receipt_at
end
where effective_at is null;

create or replace function public.set_telemetry_observation_effective_at()
returns trigger
language plpgsql
as $$
begin
    if new.effective_at is null then
        new.effective_at := case
            when coalesce(new.quality->>'source_time_quality', '') in ('device_reported', 'assumed_utc')
                 and new.source_recorded_at is not null
                 and new.source_recorded_at <= new.gateway_receipt_at + interval '60 seconds'
            then least(new.source_recorded_at, new.gateway_receipt_at)
            else new.gateway_receipt_at
        end;
    end if;
    return new;
end;
$$;

drop trigger if exists trg_telemetry_observations_effective_at on public.telemetry_observations;
create trigger trg_telemetry_observations_effective_at
    before insert or update of source_recorded_at, gateway_receipt_at, quality
    on public.telemetry_observations
    for each row
    execute function public.set_telemetry_observation_effective_at();

alter table public.telemetry_observations
    alter column effective_at set not null;

-- 3. Drop superseded lookup index (lacks organization_id and effective_at) and
-- add high-selectivity indexes matching production query predicates.
drop index if exists public.idx_telemetry_observations_lookup;

create index if not exists idx_telemetry_obs_org_branch_dev_eff
    on public.telemetry_observations (organization_id, branch_id, device_id, effective_at desc, id desc);

create index if not exists idx_telemetry_obs_gas_calibrated
    on public.telemetry_observations (organization_id, branch_id, device_id, effective_at asc, id asc)
    where (quality->>'ppm_calibrated') = 'true' and (payload ? 'estimated_ppm');

create index if not exists idx_telemetry_obs_effective_at
    on public.telemetry_observations (effective_at asc);

-- 4. Rolling 90-day retention helper for LPG time-series observations.
create or replace function public.prune_old_lpg_telemetry(retention_days integer default 90)
returns bigint
language plpgsql
security invoker
as $$
declare
    effective_days integer := greatest(coalesce(retention_days, 90), 7);
    deleted_count bigint := 0;
begin
    delete from public.telemetry_observations
    where effective_at < now() - make_interval(days => effective_days);
    get diagnostics deleted_count = row_count;
    return deleted_count;
end;
$$;

revoke all on function public.set_telemetry_observation_effective_at() from public, anon, authenticated;
revoke all on function public.prune_old_lpg_telemetry(integer) from public, anon, authenticated;

commit;
