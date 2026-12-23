-- NextRep production schema for Supabase Postgres.
-- Apply in the Supabase SQL editor or through migrations.
-- All tables have RLS enabled and no anon/authenticated policies: the Next.js
-- server accesses them with the service-role key only. Never expose that key
-- to the browser.

create extension if not exists pgcrypto;

create table if not exists public.users (
  id uuid primary key default gen_random_uuid(),
  hevy_user_id text not null unique,
  username text,
  profile_picture_url text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  disconnected_at timestamptz
);

create table if not exists public.oauth_tokens (
  user_id uuid primary key references public.users(id) on delete cascade,
  access_token_ciphertext text not null,
  refresh_token_ciphertext text not null,
  access_token_expires_at timestamptz not null,
  scopes text[] not null default '{}',
  encryption_key_version integer not null default 1,
  refresh_locked_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.workout_snapshots (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  hevy_workout_id text not null,
  title text,
  started_at timestamptz,
  ended_at timestamptz,
  normalized_payload jsonb not null,
  payload_hash text not null,
  imported_at timestamptz not null default now(),
  unique (user_id, hevy_workout_id)
);

create table if not exists public.exercise_states (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  exercise_template_id text not null,
  exercise_name text not null,
  status text not null check (status in ('Sale', 'Pilota automatico', 'Stallo', 'Calo', 'Dati insufficienti')),
  confidence integer not null check (confidence between 0 and 100),
  metrics jsonb not null default '{}'::jsonb,
  evidence jsonb not null default '[]'::jsonb,
  analyzed_at timestamptz not null default now(),
  unique (user_id, exercise_template_id)
);

create table if not exists public.prescriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.users(id) on delete cascade,
  source_routine_id text not null,
  source_routine_title text not null,
  proposed_changes jsonb not null,
  decisions jsonb not null default '{}'::jsonb,
  status text not null default 'proposed'
    check (status in ('proposed', 'approved', 'rejected', 'applied', 'verified', 'failed')),
  created_routine_id text,
  outcome jsonb,
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  applied_at timestamptz,
  verified_at timestamptz
);

create table if not exists public.webhook_events (
  id uuid primary key default gen_random_uuid(),
  idempotency_key text not null unique,
  hevy_user_id text not null,
  hevy_workout_id text not null,
  event_type text not null,
  status text not null default 'queued'
    check (status in ('queued', 'processing', 'processed', 'failed')),
  attempts integer not null default 0,
  last_error text,
  received_at timestamptz not null default now(),
  processed_at timestamptz
);

create table if not exists public.audit_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references public.users(id) on delete set null,
  action text not null,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists workout_snapshots_user_started_idx
  on public.workout_snapshots (user_id, started_at desc);
create index if not exists prescriptions_user_created_idx
  on public.prescriptions (user_id, created_at desc);
create index if not exists webhook_events_status_received_idx
  on public.webhook_events (status, received_at);
create index if not exists audit_log_user_created_idx
  on public.audit_log (user_id, created_at desc);

alter table public.users enable row level security;
alter table public.oauth_tokens enable row level security;
alter table public.workout_snapshots enable row level security;
alter table public.exercise_states enable row level security;
alter table public.prescriptions enable row level security;
alter table public.webhook_events enable row level security;
alter table public.audit_log enable row level security;

-- Intentionally no public policies. Add narrowly scoped policies only if a
-- future browser client must query Supabase directly; the MVP should not.

-- PostgREST service-role access: bypassing RLS is not enough, table grants
-- are required (verified live 2026-12-23: without these, writes fail silently
-- through the app fallback).
grant select, insert, update, delete on
  public.users,
  public.oauth_tokens,
  public.workout_snapshots,
  public.exercise_states,
  public.prescriptions,
  public.webhook_events,
  public.audit_log
to service_role;
