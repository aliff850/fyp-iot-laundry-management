-- Review and apply after 018_incidents_allow_multiple_unresolved_episodes.sql.
-- Durable Web Push retry scheduling, same-browser endpoint lookup index,
-- and opt-in operator email alert fallback tracking.
-- Application access runs through FastAPI; browser roles receive no table grants.
begin;

alter table public.push_delivery_attempts
    drop constraint if exists push_delivery_attempts_status_check;

alter table public.push_delivery_attempts
    add constraint push_delivery_attempts_status_check
    check (status in ('pending', 'sent', 'failed', 'pruned'));

alter table public.push_delivery_attempts
    add column if not exists payload_json jsonb null,
    add column if not exists retry_count integer not null default 0,
    add column if not exists next_retry_at timestamptz null,
    add column if not exists last_attempt_at timestamptz null;

create index if not exists idx_push_attempts_retry_due
    on public.push_delivery_attempts (next_retry_at asc)
    where status = 'pending' and next_retry_at is not null;

create index if not exists idx_push_subscriptions_active_endpoint
    on public.push_subscriptions (endpoint)
    where revoked_at is null;

alter table public.profiles
    add column if not exists push_email_fallback boolean not null default false;

create table if not exists public.email_alert_attempts (
    id uuid primary key default gen_random_uuid(),
    user_id uuid not null references public.profiles(user_id) on delete cascade,
    dedup_key varchar(255) not null,
    email varchar(320) not null,
    status varchar(24) not null check (status in ('sent', 'failed', 'skipped')),
    error_detail varchar(255) null,
    attempted_at timestamptz not null default now(),
    unique (user_id, dedup_key)
);

create index if not exists idx_email_alert_attempts_attempted
    on public.email_alert_attempts (attempted_at desc);

alter table public.email_alert_attempts enable row level security;

revoke all on public.email_alert_attempts from anon, authenticated;

commit;
