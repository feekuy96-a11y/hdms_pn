-- Read-only Focus commissioning preflight: connect as the approved catalog reviewer.
-- No application rows, account identities, or credentials are read.
begin read only;
set local statement_timeout = '5s';
with required(table_name, column_names) as (
 values
 ('doh_detour_routes', array['id','direction_mode','geometry_revision','description','is_active','deleted_at','coordinates_json','reverse_coordinates_json','flood_id_ref']),
 ('doh_flood_routes', array['id','is_active','deleted_at']),
 ('doh_event_detour_links', array['detour_id','event_id','event_direction','recommendation']),
 ('doh_event_segments', array['event_id','flood_id'])
), graph as (
 select r.*, c.oid, c.relrowsecurity, c.relforcerowsecurity
 from required r
 left join pg_catalog.pg_class c on c.oid=pg_catalog.to_regclass('public.' || r.table_name)
 and c.relkind in ('r','p')
), omissions as (
 select table_name, x.col
 from graph g cross join lateral unnest(g.column_names) x(col)
 where not exists (select 1 from pg_catalog.pg_attribute a
   where a.attrelid=g.oid and a.attnum>0 and not a.attisdropped and a.attname=x.col)
), collision as (
 select 'schema:hdms_focus_direct' as label where to_regnamespace('hdms_focus_direct') is not null
 union all select 'role:' || rolname from pg_catalog.pg_roles where rolname in ('hdms_focus_runtime','hdms_focus_reader')
 union all select 'trigger:' || g.table_name || '.' || t.tgname
 from graph g join pg_catalog.pg_trigger t on t.tgrelid=g.oid
 where t.tgname in ('hdms_focus_graph_row','hdms_focus_graph_truncate')
 union all select 'policy:' || p.tablename || '.' || p.policyname
 from pg_catalog.pg_policies p join required r on r.table_name=p.tablename
 where p.schemaname='public' and p.policyname='hdms_focus_runtime_read'
), contract as (
 select pg_get_functiondef(to_regprocedure('public.doh_detour_has_active_event_link(text,boolean)')) as definition
)
select jsonb_build_object(
 'shape_ok', not exists(select 1 from omissions)
   and not exists(select 1 from collision)
   and (select definition is not null from contract),
 'missing_columns', coalesce((select jsonb_agg(table_name || '.' || col order by table_name,col) from omissions),'[]'::jsonb),
 'installer_collisions', coalesce((select jsonb_agg(label order by label) from collision),'[]'::jsonb),
 'eligibility_definition_for_review', (select definition from contract),
 'rls', (select jsonb_object_agg(table_name,jsonb_build_array(relrowsecurity,relforcerowsecurity)) from graph),
 'policies', coalesce((select jsonb_agg(jsonb_build_array(p.tablename,p.policyname,p.permissive,p.roles,p.cmd) order by p.tablename,p.policyname)
  from pg_catalog.pg_policies p join required r on r.table_name=p.tablename where p.schemaname='public'),'[]'::jsonb),
 'triggers', coalesce((select jsonb_agg(jsonb_build_array(g.table_name,t.tgname,t.tgenabled,t.tgtype, fn.proname,fn.prosecdef) order by g.table_name,t.tgname)
  from graph g join pg_catalog.pg_trigger t on t.tgrelid=g.oid
  join pg_catalog.pg_proc fn on fn.oid=t.tgfoid where not t.tgisinternal),'[]'::jsonb)
) as focus_catalog;
rollback;
