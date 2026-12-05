begin;
set local lock_timeout = '5s';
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

-- Coordinate every graph dependency before any new receipt may exist.
lock table public.doh_detour_routes, public.doh_event_detour_links,
 public.doh_event_segments, public.doh_flood_routes in share row exclusive mode;
create role hdms_focus_runtime nologin noinherit nobypassrls;
create role hdms_focus_reader nologin noinherit nobypassrls;
create table hdms_focus_direct.graph_epoch (
 kind text not null, id text not null, epoch bigint not null check(epoch >= 1),
 primary key(kind,id)
);
create table hdms_focus_direct.coverage (
 singleton boolean primary key check(singleton),
 generation uuid not null
);
-- Unique across a rollback/reapply; no old receipts should be migrated or silently promoted.
insert into hdms_focus_direct.coverage values(true, gen_random_uuid());
alter table hdms_focus_direct.graph_epoch enable row level security;
alter table hdms_focus_direct.coverage enable row level security;
revoke all on hdms_focus_direct.graph_epoch, hdms_focus_direct.coverage from public, anon, authenticated, service_role;
create function hdms_focus_direct.bump_graph_epoch() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare
 a text;
 b text;
 k text := TG_ARGV[0];
 f text := TG_ARGV[1];
begin
 -- This internal trigger cannot be executed directly or installed by the runtime.
 if TG_OP='TRUNCATE' then
   k := 'truncate'; a := TG_ARGV[0];
 else
   if f='id' then
     if TG_OP<>'INSERT' then a := OLD.id::text; end if;
     if TG_OP<>'DELETE' then b := NEW.id::text; end if;
   elsif f='detour_id' then
     if TG_OP<>'INSERT' then a := OLD.detour_id::text; end if;
     if TG_OP<>'DELETE' then b := NEW.detour_id::text; end if;
   elsif f='event_id' then
     if TG_OP<>'INSERT' then a := OLD.event_id::text; end if;
     if TG_OP<>'DELETE' then b := NEW.event_id::text; end if;
   else
     raise exception 'focus_graph_trigger_contract';
   end if;
 end if;
 insert into hdms_focus_direct.graph_epoch(kind,id,epoch)
   select k, i, 1 from (select distinct unnest(array[a,b]) as i) z where i is not null order by i
 on conflict(kind,id) do update set epoch=hdms_focus_direct.graph_epoch.epoch+1;
 return null;
end;
$$;
revoke all on function hdms_focus_direct.bump_graph_epoch() from public, anon, authenticated, service_role, hdms_focus_runtime;
create trigger hdms_focus_graph_row after insert or update or delete on public.doh_detour_routes
 for each row execute function hdms_focus_direct.bump_graph_epoch('route','id');
create trigger hdms_focus_graph_truncate after truncate on public.doh_detour_routes
 for each statement execute function hdms_focus_direct.bump_graph_epoch('route','id');
create trigger hdms_focus_graph_row after insert or update or delete on public.doh_event_detour_links
 for each row execute function hdms_focus_direct.bump_graph_epoch('links','detour_id');
create trigger hdms_focus_graph_truncate after truncate on public.doh_event_detour_links
 for each statement execute function hdms_focus_direct.bump_graph_epoch('links','detour_id');
create trigger hdms_focus_graph_row after insert or update or delete on public.doh_event_segments
 for each row execute function hdms_focus_direct.bump_graph_epoch('segments','event_id');
create trigger hdms_focus_graph_truncate after truncate on public.doh_event_segments
 for each statement execute function hdms_focus_direct.bump_graph_epoch('segments','event_id');
create trigger hdms_focus_graph_row after insert or update or delete on public.doh_flood_routes
 for each row execute function hdms_focus_direct.bump_graph_epoch('flood','id');
create trigger hdms_focus_graph_truncate after truncate on public.doh_flood_routes
 for each statement execute function hdms_focus_direct.bump_graph_epoch('flood','id');
alter table public.doh_detour_routes enable always trigger hdms_focus_graph_row;
alter table public.doh_detour_routes enable always trigger hdms_focus_graph_truncate;
alter table public.doh_event_detour_links enable always trigger hdms_focus_graph_row;
alter table public.doh_event_detour_links enable always trigger hdms_focus_graph_truncate;
alter table public.doh_event_segments enable always trigger hdms_focus_graph_row;
alter table public.doh_event_segments enable always trigger hdms_focus_graph_truncate;
alter table public.doh_flood_routes enable always trigger hdms_focus_graph_row;
alter table public.doh_flood_routes enable always trigger hdms_focus_graph_truncate;
grant usage on schema hdms_focus_direct to hdms_focus_runtime, hdms_focus_reader;
grant select on hdms_focus_direct.slot, hdms_focus_direct.receipt,
 hdms_focus_direct.graph_epoch, hdms_focus_direct.coverage to hdms_focus_reader;
grant select on hdms_focus_direct.owner_scope, hdms_focus_direct.slot, hdms_focus_direct.receipt,
 hdms_focus_direct.graph_epoch, hdms_focus_direct.coverage to hdms_focus_runtime;
grant insert, update on hdms_focus_direct.slot, hdms_focus_direct.receipt to hdms_focus_runtime;
create policy focus_read on hdms_focus_direct.owner_scope for select to hdms_focus_runtime using(true);
create policy focus_read on hdms_focus_direct.graph_epoch for select to hdms_focus_runtime, hdms_focus_reader using(true);
create policy focus_read on hdms_focus_direct.coverage for select to hdms_focus_runtime, hdms_focus_reader using(true);
create policy focus_read on hdms_focus_direct.slot for select to hdms_focus_runtime, hdms_focus_reader using(true);
create policy focus_read on hdms_focus_direct.receipt for select to hdms_focus_runtime, hdms_focus_reader using(true);
create policy focus_add on hdms_focus_direct.slot for insert to hdms_focus_runtime with check(true);
create policy focus_update on hdms_focus_direct.slot for update to hdms_focus_runtime using(true) with check(true);
create policy focus_add on hdms_focus_direct.receipt for insert to hdms_focus_runtime with check(true);
create policy focus_update on hdms_focus_direct.receipt for update to hdms_focus_runtime using(true) with check(true);
grant select(id, direction_mode, geometry_revision, description, is_active, deleted_at,
 coordinates_json, reverse_coordinates_json, flood_id_ref) on public.doh_detour_routes to hdms_focus_runtime, hdms_focus_reader;
grant select(detour_id,event_id,event_direction,recommendation) on public.doh_event_detour_links to hdms_focus_runtime, hdms_focus_reader;
grant select(event_id,flood_id) on public.doh_event_segments to hdms_focus_runtime, hdms_focus_reader;
grant select(id,is_active,deleted_at) on public.doh_flood_routes to hdms_focus_runtime, hdms_focus_reader;
create policy hdms_focus_runtime_read on public.doh_detour_routes for select to hdms_focus_runtime, hdms_focus_reader using(true);
create policy hdms_focus_runtime_read on public.doh_event_detour_links for select to hdms_focus_runtime, hdms_focus_reader using(true);
create policy hdms_focus_runtime_read on public.doh_event_segments for select to hdms_focus_runtime, hdms_focus_reader using(true);
create policy hdms_focus_runtime_read on public.doh_flood_routes for select to hdms_focus_runtime, hdms_focus_reader using(true);
grant execute on function public.doh_detour_has_active_event_link(text,boolean) to hdms_focus_runtime, hdms_focus_reader;
commit;
