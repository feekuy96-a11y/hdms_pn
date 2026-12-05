\set ON_ERROR_STOP on
begin;
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create table public.doh_detour_routes (
  id text primary key, geometry_revision integer not null, is_active boolean not null, deleted_at timestamptz,
  direction_mode text not null, reverse_coordinates_json jsonb not null,
  lon_start double precision, lat_start double precision, lon_end double precision, lat_end double precision
);
grant select on public.doh_detour_routes to service_role;
insert into public.doh_detour_routes values
 ('D-aa337c1d-536d-47ba-867a-292151263d2e',3,true,null,'TWO_WAY','[]',101.489036,6.852032,101.451627,6.781709);
\i tools/owner-longdo-detour/pn2065-one-use.reference.sql
insert into hdms_longdo_detour_gate.approval values
 ('c51a8455-d583-4c82-8bc8-6c2c479035dc','FORWARD','fixture-owner',now()+interval '5 minutes',null),
 ('c51a8455-d583-4c82-8bc8-6c2c479035dc','REVERSE','fixture-owner',now()+interval '5 minutes',null);
do $$
declare sig text := 'public.hdms_consume_pn2065_longdo_preview(text,uuid,text,text,integer,double precision,double precision,double precision,double precision)';
begin
 if has_function_privilege('anon',sig,'EXECUTE') or has_function_privilege('authenticated',sig,'EXECUTE')
    or not has_function_privilege('service_role',sig,'EXECUTE')
    or has_table_privilege('service_role','hdms_longdo_detour_gate.approval','INSERT')
    or has_column_privilege('service_role','hdms_longdo_detour_gate.approval','owner_uid','UPDATE')
 then raise exception 'unexpected approval privilege'; end if;
end $$;
set local role service_role;
do $$
declare op uuid := 'c51a8455-d583-4c82-8bc8-6c2c479035dc';
        rid text := 'D-aa337c1d-536d-47ba-867a-292151263d2e';
begin
 if public.hdms_consume_pn2065_longdo_preview('other',op,'FORWARD',rid,3,101.489036,6.852032,101.451627,6.781709)
    or public.hdms_consume_pn2065_longdo_preview('fixture-owner',op,'FORWARD',rid,2,101.489036,6.852032,101.451627,6.781709)
    or public.hdms_consume_pn2065_longdo_preview('fixture-owner',op,'FORWARD',rid,3,101.451627,6.781709,101.489036,6.852032)
 then raise exception 'invalid approval accepted'; end if;
 if not public.hdms_consume_pn2065_longdo_preview('fixture-owner',op,'FORWARD',rid,3,101.489036,6.852032,101.451627,6.781709)
 then raise exception 'forward consumption failed'; end if;
 if public.hdms_consume_pn2065_longdo_preview('fixture-owner',op,'FORWARD',rid,3,101.489036,6.852032,101.451627,6.781709)
 then raise exception 'forward replay accepted'; end if;
 if not public.hdms_consume_pn2065_longdo_preview('fixture-owner',op,'REVERSE',rid,3,101.451627,6.781709,101.489036,6.852032)
 then raise exception 'reverse consumption failed'; end if;
 if public.hdms_consume_pn2065_longdo_preview('fixture-owner',op,'REVERSE',rid,3,101.451627,6.781709,101.489036,6.852032)
 then raise exception 'reverse replay accepted'; end if;
end $$;
rollback;
