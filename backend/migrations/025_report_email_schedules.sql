-- Review and apply after 024_push_alert_preferences.sql.
-- Automated All-Branches PDF report email schedule per organization.
-- Application access runs through FastAPI; browser roles receive no table grants.
begin;

create table if not exists public.report_email_schedules (
    organization_id uuid primary key references public.organizations(id) on delete cascade,
    user_id uuid not null references public.profiles(user_id) on delete cascade,
    enabled boolean not null default false,
    interval_days integer not null check (interval_days in (7, 14, 30)),
    report_theme varchar(8) not null default 'dark' check (report_theme in ('dark', 'light')),
    next_due_at timestamptz not null,
    last_sent_at timestamptz null,
    last_status varchar(32) null check (last_status is null or last_status in ('sent', 'failed')),
    last_error varchar(255) null,
    updated_at timestamptz not null default now()
);

create index if not exists idx_report_email_schedules_due
    on public.report_email_schedules (next_due_at asc)
    where enabled = true;

alter table public.report_email_schedules enable row level security;

revoke all on public.report_email_schedules from anon, authenticated;

commit;
