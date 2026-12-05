-- REVIEW ONLY. Run solely in the disposable exact-source integration environment.
-- No grants, public function, existing-table rewrite, legacy association/backfill or cutover.
begin;
create schema hdms_focus_direct;
revoke all on schema hdms_focus_direct from public, anon, authenticated, service_role;
create table hdms_focus_direct.owner_scope (
  operator_id uuid not null,
  route_id text not null check (route_id ~ '^[a-zA-Z0-9_-]{1,64}$'),
  direction text not null check(direction in ('FORWARD','REVERSE')),
  primary key(operator_id,route_id,direction)
);
create table hdms_focus_direct.slot (
  route_id text not null check (route_id ~ '^[a-zA-Z0-9_-]{1,64}$'),
  direction text not null check(direction in ('FORWARD','REVERSE')),
  slot_id text not null unique check(slot_id ~ '^FT-[0-9a-f-]{36}$'),
  slot_version bigint not null check(slot_version between 1 and 9007199254740991),
  batch jsonb not null check(jsonb_typeof(batch)='object'),
  primary key(route_id,direction),
  unique(route_id,direction,slot_id)
);
create table hdms_focus_direct.receipt (
  route_id text not null,
  direction text not null,
  slot_id text not null,
  receipt_version bigint not null check(receipt_version between 1 and 9007199254740991),
  receipt jsonb not null check(jsonb_typeof(receipt)='object'),
  primary key(route_id,direction),
  foreign key(route_id,direction,slot_id) references hdms_focus_direct.slot(route_id,direction,slot_id) on delete restrict
);
revoke all on all tables in schema hdms_focus_direct from public, anon, authenticated, service_role;
alter table hdms_focus_direct.owner_scope enable row level security;
alter table hdms_focus_direct.owner_scope force row level security;
alter table hdms_focus_direct.slot enable row level security;
alter table hdms_focus_direct.slot force row level security;
alter table hdms_focus_direct.receipt enable row level security;
alter table hdms_focus_direct.receipt force row level security;
commit;
