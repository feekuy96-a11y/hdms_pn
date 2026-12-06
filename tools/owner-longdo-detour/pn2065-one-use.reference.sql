-- Isolated qualification only. No rollout, approval insertion, or live migration here.
-- This gate is intentionally separate from the fixed hospital pilot.
create schema hdms_longdo_detour_gate;
revoke all on schema hdms_longdo_detour_gate from public, anon, authenticated, service_role;
create table hdms_longdo_detour_gate.approval (
  operation_id uuid not null,
  direction text not null check (direction in ('FORWARD','REVERSE')),
  owner_uid text not null check (length(owner_uid) between 1 and 256),
  expires_at timestamptz not null,
  consumed_at timestamptz,
  primary key (operation_id, direction)
);
alter table hdms_longdo_detour_gate.approval enable row level security;
alter table hdms_longdo_detour_gate.approval force row level security;
revoke all on hdms_longdo_detour_gate.approval from public, anon, authenticated, service_role;
grant usage on schema hdms_longdo_detour_gate to service_role;
grant select on hdms_longdo_detour_gate.approval to service_role;
grant update (consumed_at) on hdms_longdo_detour_gate.approval to service_role;

create function public.hdms_consume_pn2065_longdo_preview(
  p_owner text, p_operation uuid, p_direction text, p_route text,
  p_revision integer, p_from_lon double precision, p_from_lat double precision,
  p_to_lon double precision, p_to_lat double precision
) returns boolean language sql security invoker set search_path=pg_catalog
as $$
  with consumed as (
    update hdms_longdo_detour_gate.approval a set consumed_at=clock_timestamp()
    where a.operation_id=p_operation and a.direction=p_direction and a.owner_uid=p_owner
      and a.consumed_at is null and a.expires_at>clock_timestamp()
      and a.expires_at<=clock_timestamp()+interval '15 minutes'
      and p_route='D-aa337c1d-536d-47ba-867a-292151263d2e' and p_revision=3
      and exists (
        select 1 from public.doh_detour_routes d
        where d.id=p_route and d.geometry_revision=p_revision and d.is_active and d.deleted_at is null
          and d.direction_mode='TWO_WAY'
          and d.reverse_coordinates_json='[]'::jsonb
          and d.lon_start=101.489036 and d.lat_start=6.852032
          and d.lon_end=101.451627 and d.lat_end=6.781709
          and ((p_direction='FORWARD' and p_from_lon=d.lon_start and p_from_lat=d.lat_start
                and p_to_lon=d.lon_end and p_to_lat=d.lat_end)
            or (p_direction='REVERSE' and p_from_lon=d.lon_end and p_from_lat=d.lat_end
                and p_to_lon=d.lon_start and p_to_lat=d.lat_start)))
    returning 1
  )
  select exists (select 1 from consumed);
$$;
revoke all on function public.hdms_consume_pn2065_longdo_preview(
  text,uuid,text,text,integer,double precision,double precision,double precision,double precision
) from public, anon, authenticated, service_role;
grant execute on function public.hdms_consume_pn2065_longdo_preview(
  text,uuid,text,text,integer,double precision,double precision,double precision,double precision
) to service_role;
