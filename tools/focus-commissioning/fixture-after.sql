select case when not has_schema_privilege('anon','hdms_focus_direct','USAGE')
 and not has_schema_privilege('authenticated','hdms_focus_direct','USAGE')
 and not has_schema_privilege('service_role','hdms_focus_direct','USAGE')
 and not has_table_privilege('hdms_focus_reader','hdms_focus_direct.owner_scope','SELECT')
 and not has_table_privilege('hdms_focus_reader','hdms_focus_direct.slot','INSERT')
 and not has_table_privilege('hdms_focus_runtime','hdms_focus_direct.owner_scope','UPDATE')
 and not has_table_privilege('hdms_focus_runtime','hdms_focus_direct.graph_epoch','UPDATE')
 then 1 else 1/(select count(*) from pg_trigger where false) end;

set role hdms_focus_reader;
execute focus('fixture-a','FORWARD')
\gset first_
execute focus('fixture-b','FORWARD')
\gset independent_
reset role;
update public.doh_detour_routes set is_active=false where id='fixture-a';
update public.doh_detour_routes set is_active=true where id='fixture-a';
set role hdms_focus_reader;
execute focus('fixture-a','FORWARD')
\gset after_
execute focus('fixture-b','FORWARD')
\gset unchanged_
select case when :'first_witness' <> :'after_witness' and :'independent_witness'=:'unchanged_witness'
 then 1 else 1/(select count(*) from pg_trigger where false) end;
reset role;
begin;
 insert into public.doh_event_detour_links values ('00000000-0000-0000-0000-000000000001','fixture-a','FORWARD','PENDING');
 delete from public.doh_event_detour_links where detour_id='fixture-a';
commit;
set role hdms_focus_reader;
execute focus('fixture-a','FORWARD')
\gset links_
select case when :'links_witness' <> :'after_witness'
 then 1 else 1/(select count(*) from pg_trigger where false) end;
reset role;
