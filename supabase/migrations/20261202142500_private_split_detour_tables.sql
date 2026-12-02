-- Additive private draft data; no legacy route, link or citizen publication change.
-- Rollback: disable new gateway/function and retain existing private drafts.
create schema if not exists hdms_private;
revoke all on schema hdms_private from public, anon, authenticated, service_role;
create table if not exists hdms_private.split_detour_drafts (
  id text primary key default ('D2-' || gen_random_uuid()::text),
  name text not null check (char_length(name) between 1 and 160),
  event_id text check (char_length(event_id) between 1 and 128),
  mode text not null check (mode in ('TWO_WAY','FORWARD_ONLY','REVERSE_ONLY')),
  status text not null default 'DRAFT' check (status = 'DRAFT'),
  revision integer not null default 1 check (revision > 0)
);
create table if not exists hdms_private.split_detour_directions (
  detour_id text not null references hdms_private.split_detour_drafts(id) on delete restrict,
  direction text not null check (direction in ('ab','ba')),
  road_side text not null check (road_side in ('left','right')),
  details jsonb not null check (jsonb_typeof(details) = 'object'),
  primary key (detour_id,direction),
  unique (detour_id,road_side)
);
create table if not exists hdms_private.split_detour_operations (
  operation_id uuid primary key,
  fingerprint text not null check (fingerprint ~ '^[0-9a-f]{64}$'),
  detour_id text not null references hdms_private.split_detour_drafts(id) on delete restrict
);
alter table hdms_private.split_detour_drafts enable row level security;
alter table hdms_private.split_detour_directions enable row level security;
alter table hdms_private.split_detour_operations enable row level security;
revoke all on hdms_private.split_detour_drafts, hdms_private.split_detour_directions, hdms_private.split_detour_operations
  from public, anon, authenticated, service_role;
