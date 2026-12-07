-- Staging candidate only: independent of the existing publication slot and receipt.
-- Intentionally no client, public, or production role grants.
create table hdms_focus_direct.private_slot (
  route_id text not null check (route_id ~ '^[a-zA-Z0-9_-]{1,64}$'),
  direction text not null check (direction in ('FORWARD','REVERSE')),
  slot_version bigint not null check (slot_version between 1 and 9007199254740991),
  saved jsonb not null check (jsonb_typeof(saved)='object'),
  primary key(route_id,direction)
);
revoke all on hdms_focus_direct.private_slot from public, anon, authenticated, service_role;
alter table hdms_focus_direct.private_slot enable row level security;
alter table hdms_focus_direct.private_slot force row level security;

