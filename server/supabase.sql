-- Run this once in Supabase: Dashboard → SQL Editor → New query → paste → Run.
create table if not exists public.ornaments (
  id          text primary key,
  client_id   text not null,
  type        text not null,
  color       text not null,
  a           double precision not null,
  h           double precision not null,
  name        text not null default '',
  message     text not null default '',
  sealed      boolean not null default false,
  created_at  timestamptz not null default now()
);

create index if not exists ornaments_created_idx on public.ornaments (created_at);

-- The server uses the service_role key, which bypasses RLS.
-- Enabling RLS with no policies blocks everyone else (including the public anon key).
alter table public.ornaments enable row level security;
