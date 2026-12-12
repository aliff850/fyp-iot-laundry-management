-- Apply after 021_public_demo_checkouts.sql.
-- Durable per-user notification read watermarks and acknowledged ongoing alert signatures.
-- Application access runs through FastAPI; browser roles receive no table grants.
begin;

create table if not exists public.user_notification_states (
    user_id uuid primary key references public.profiles(user_id) on delete cascade,
    last_read_at timestamptz null,
    read_event_markers jsonb not null default '{}'::jsonb,
    updated_at timestamptz not null default now()
);

alter table public.user_notification_states enable row level security;

revoke all on public.user_notification_states from anon, authenticated;

commit;
