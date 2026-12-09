-- Disposable CI database only, NOT a migration. Installer has already been loaded.
-- A sentinel for the pre-existing invite pilot, not a real route or invite record.
create schema hdms_focus_private;
revoke all on schema hdms_focus_private from public;
create table hdms_focus_private.slot (
  route_id text primary key check (route_id = 'D-aa337c1d-536d-47ba-867a-292151263d2e'),
  direction text not null check (direction='FORWARD'),
  slot_version bigint not null,
  saved jsonb not null
);
insert into hdms_focus_private.slot values ('D-aa337c1d-536d-47ba-867a-292151263d2e','FORWARD',1,'{"fixture":"invite-pilot-unchanged"}');
do $guard$
begin
  begin
    insert into hdms_focus_operator.owner_scope values
      ('10203040-1213-4234-b999-123456789012','D-aa337c1d-536d-47ba-867a-292151263d2e','FORWARD');
    raise exception 'operator scope must not overlap the pilot';
  exception when check_violation then null;
  end;
end
$guard$;
update public.doh_detour_routes
set description = '=== ทิศทางขาไป ===' || chr(10) || '1. เลี้ยวซ้าย' || chr(10) || '=== ทิศทางขากลับ ===' || chr(10) || '1. กลับรถ',
    coordinates_json='[[101,6],[101.001,6],[101.002,6]]',
    reverse_coordinates_json='[[101.002,6],[101.001,6],[101,6]]'
where id='fixture-b';
insert into hdms_focus_operator.owner_scope values
  ('10203040-1213-4234-b999-123456789012','fixture-b','FORWARD'),
  ('10203040-1213-4234-b999-123456789012','fixture-b','REVERSE');
insert into public.doh_detour_routes(id,direction_mode,geometry_revision,description,is_active,coordinates_json,reverse_coordinates_json)
select 'fixture-browser',direction_mode,geometry_revision,description,is_active,coordinates_json,reverse_coordinates_json
from public.doh_detour_routes where id='fixture-b';
insert into hdms_focus_operator.owner_scope values
  ('10203040-1213-4234-b999-123456789012','fixture-browser','FORWARD'),
  ('10203040-1213-4234-b999-123456789012','fixture-browser','REVERSE');
insert into hdms_focus_operator.owner_scope values
  ('10203040-1213-4234-b999-123456789014','fixture-b','FORWARD');
insert into public.doh_detour_routes(id,direction_mode,geometry_revision,description,is_active,coordinates_json,reverse_coordinates_json)
select 'fixture-second',direction_mode,geometry_revision,description,is_active,coordinates_json,reverse_coordinates_json
from public.doh_detour_routes where id='fixture-b';
insert into hdms_focus_operator.owner_scope values
  ('10203040-1213-4234-b999-123456789012','fixture-second','FORWARD'),
  ('10203040-1213-4234-b999-123456789012','fixture-second','REVERSE');
