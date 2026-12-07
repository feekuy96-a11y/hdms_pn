-- Disposable CI database only, NOT a migration. Installer has already been loaded.
update public.doh_detour_routes
set description = '=== ทิศทางขาไป ===' || chr(10) || '1. เลี้ยวซ้าย' || chr(10) || '=== ทิศทางขากลับ ===' || chr(10) || '1. กลับรถ',
    coordinates_json='[[101,6],[101.001,6],[101.002,6]]',
    reverse_coordinates_json='[[101.002,6],[101.001,6],[101,6]]'
where id='fixture-b';
insert into hdms_focus_direct.owner_scope values
  ('10203040-1213-4234-b999-123456789012','fixture-b','FORWARD'),
  ('10203040-1213-4234-b999-123456789012','fixture-b','REVERSE');
grant select,insert,update on hdms_focus_direct.private_slot to hdms_focus_runtime;
create policy private_slot_fixture_runtime on hdms_focus_direct.private_slot to hdms_focus_runtime using (true) with check (true);
insert into public.doh_detour_routes(id,direction_mode,geometry_revision,description,is_active,coordinates_json,reverse_coordinates_json)
select 'fixture-browser',direction_mode,geometry_revision,description,is_active,coordinates_json,reverse_coordinates_json
from public.doh_detour_routes where id='fixture-b';
insert into hdms_focus_direct.owner_scope values
  ('10203040-1213-4234-b999-123456789012','fixture-browser','FORWARD'),
  ('10203040-1213-4234-b999-123456789012','fixture-browser','REVERSE');
