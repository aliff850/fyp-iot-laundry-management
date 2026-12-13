-- Migration 027: Track lpg_scale_fault push baseline and resolve any legacy open lpg_scale_fault incidents.

begin;

alter table public.device_notification_states
    add column if not exists last_scale_fault boolean not null default false;

with resolved_scale as (
    update public.incidents
    set workflow_state = 'resolved',
        edge_condition_state = 'cleared',
        cleared_at = coalesce(cleared_at, now()),
        resolved_at = coalesce(resolved_at, now()),
        resolution_note = coalesce(
            nullif(trim(resolution_note), ''),
            'Scale fault reclassified to notification-only alert'
        ),
        updated_at = now()
    where condition_key = 'lpg_scale_fault'
      and (workflow_state <> 'resolved' or edge_condition_state <> 'cleared')
    returning id, organization_id, branch_id
)
insert into public.incident_events (
    incident_id,
    organization_id,
    branch_id,
    event_type,
    actor_type,
    summary,
    metadata,
    idempotency_key,
    occurred_at
)
select
    r.id,
    r.organization_id,
    r.branch_id,
    'resolved',
    'system',
    'Scale fault reclassified to notification-only alert',
    '{"policy":"scale_fault_notification_only"}'::jsonb,
    'migration-027-resolve:' || r.id::text,
    now()
from resolved_scale r
on conflict (incident_id, idempotency_key) where idempotency_key is not null do nothing;

commit;
