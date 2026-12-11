-- Private-only commissioning candidate. Run only in the exact disposable rehearsal.
-- No canonical DDL, graph triggers, publication tables/functions, credentials, or scope rows.
-- This operator store must never share a logical checkpoint with the installed invite pilot.
begin;
set local lock_timeout='1s';
set local statement_timeout='5s';
create schema hdms_focus_operator;
create role hdms_focus_private_runtime nologin noinherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
revoke all on schema hdms_focus_operator from public, anon, authenticated, service_role;
grant usage on schema hdms_focus_operator to hdms_focus_private_runtime;

create table hdms_focus_operator.owner_scope (
  operator_id uuid not null,
  route_id text not null check (route_id ~ '^[a-zA-Z0-9_-]{1,64}$'),
  direction text not null check (direction in ('FORWARD','REVERSE')),
  check (route_id <> 'D-aa337c1d-536d-47ba-867a-292151263d2e' or direction <> 'FORWARD'),
  primary key(operator_id,route_id,direction)
);
create table hdms_focus_operator.slot (
  route_id text not null check (route_id ~ '^[a-zA-Z0-9_-]{1,64}$'),
  direction text not null check (direction in ('FORWARD','REVERSE')),
  check (route_id <> 'D-aa337c1d-536d-47ba-867a-292151263d2e' or direction <> 'FORWARD'),
  slot_version bigint not null check (slot_version between 1 and 9007199254740991),
  saved jsonb not null check (jsonb_typeof(saved)='object'),
  primary key(route_id,direction)
);
revoke all on all tables in schema hdms_focus_operator from public, anon, authenticated, service_role;
alter table hdms_focus_operator.owner_scope enable row level security;
alter table hdms_focus_operator.owner_scope force row level security;
alter table hdms_focus_operator.slot enable row level security;
alter table hdms_focus_operator.slot force row level security;
grant select, insert, update on hdms_focus_operator.slot to hdms_focus_private_runtime;
-- NULL is solely the table-policy check: the private runtime sees no owner IDs.
create function hdms_focus_operator.has_scope(p_actor uuid,p_route text,p_direction text)
 returns boolean language sql stable security definer set search_path = pg_catalog, pg_temp
as $private$
 select exists(select 1 from hdms_focus_operator.owner_scope s
               where (p_actor is null or s.operator_id=p_actor) and s.route_id=p_route and s.direction=p_direction)
$private$;
revoke all on function hdms_focus_operator.has_scope(uuid,text,text) from public, anon, authenticated, service_role;
grant execute on function hdms_focus_operator.has_scope(uuid,text,text) to hdms_focus_private_runtime;
create policy scoped_slots on hdms_focus_operator.slot to hdms_focus_private_runtime
 using (hdms_focus_operator.has_scope(null,route_id,direction))
 with check (hdms_focus_operator.has_scope(null,route_id,direction));

-- The verifier supplies the actual Supabase actor. Scope is checked again here, not taken from the browser.
-- Only the selected geometry and fields needed by the existing directional advice parser reach the Edge service.
create function hdms_focus_operator.read_eligible_route(p_actor uuid,p_route text,p_direction text)
 returns table(id text, direction_mode text, geometry_revision bigint, description text, is_active boolean,
               deleted_at timestamptz, explicit_line jsonb)
 language sql stable security definer set search_path = pg_catalog, pg_temp
as $private$
select d.id::text,d.direction_mode::text,d.geometry_revision::bigint,d.description,d.is_active,d.deleted_at,
 case when p_direction='FORWARD' then d.coordinates_json else d.reverse_coordinates_json end
from public.doh_detour_routes d
where d.id=p_route and d.is_active and d.deleted_at is null
 and exists (select 1 from hdms_focus_operator.owner_scope s
             where s.operator_id=p_actor and s.route_id=p_route and s.direction=p_direction)
 and ((p_direction='FORWARD' and d.direction_mode in ('TWO_WAY','FORWARD_ONLY')) or
      (p_direction='REVERSE' and d.direction_mode in ('TWO_WAY','REVERSE_ONLY')))
 and (public.doh_detour_has_active_event_link(d.id,true) or nullif(d.flood_id_ref,'') is null
    or exists (select 1 from public.doh_flood_routes f where f.id=d.flood_id_ref and f.is_active and f.deleted_at is null))
$private$;
revoke all on function hdms_focus_operator.read_eligible_route(uuid,text,text) from public, anon, authenticated, service_role;
grant execute on function hdms_focus_operator.read_eligible_route(uuid,text,text) to hdms_focus_private_runtime;
commit;
