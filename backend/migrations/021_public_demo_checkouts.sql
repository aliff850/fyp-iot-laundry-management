-- Migration 021: Public internet QR demo checkouts and nullable machine_commands.actor_user_id
-- for anonymous customer simulated payment starts.
begin;

alter table public.machine_commands
    alter column actor_user_id drop not null;

create table if not exists public.demo_checkouts (
    id uuid primary key,
    request_id uuid not null unique,
    token_hash varchar(64) not null unique,
    device_id uuid not null,
    gateway_id uuid not null,
    branch_id uuid not null,
    organization_id uuid not null,
    source_id varchar(100) not null,
    program_id varchar(32) not null,
    program_name varchar(64) not null,
    price_myr numeric(8,2) not null check (price_myr >= 0 and price_myr <= 999),
    settings_hash varchar(64) not null,
    command_id uuid references public.machine_commands(id) on delete set null,
    created_at timestamptz not null default now(),
    expires_at timestamptz not null,
    confirmed_at timestamptz,
    cancelled_at timestamptz,
    foreign key (device_id, gateway_id, branch_id, organization_id)
        references public.devices(id, gateway_id, branch_id, organization_id)
);

create index if not exists idx_demo_checkouts_gateway_cmd
    on public.demo_checkouts (gateway_id, command_id);

create index if not exists idx_demo_checkouts_device_created
    on public.demo_checkouts (device_id, created_at desc);

alter table public.demo_checkouts enable row level security;
revoke all on table public.demo_checkouts from anon, authenticated;

commit;
