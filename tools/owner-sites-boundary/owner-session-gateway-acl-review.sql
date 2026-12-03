-- Read-only post-provisioning check for the prospective Edge-only login, never apply automatically.
-- Execute inside the exact approved DB. A nonempty result is a blocker; do not revoke legacy PUBLIC
-- grants to make this pass. Use an already isolated project/database instead if privilege is inherited.
with dedicated_rpc as (
  select p.oid from pg_proc p join pg_namespace n on n.oid=p.pronamespace
  where n.nspname='hdms_owner_gateway' and p.proname='hdms_owner_session_store' and p.pronargs=4
    and p.proargtypes[0]='text'::regtype and p.proargtypes[1]='text'::regtype
    and p.proargtypes[2]='bigint'::regtype and p.proargtypes[3]='text'::regtype
)
select 'unrestricted_role_flag' as violation, rolname as resource from pg_roles
 where rolname='hdms_owner_gateway_login'
   and (rolsuper or rolbypassrls or rolcreaterole or rolcreatedb or rolreplication)
union all
select 'extra_role_membership', parent.rolname
from pg_roles parent
where parent.rolname not in ('hdms_owner_gateway_login','hdms_owner_session_executor')
 and pg_has_role('hdms_owner_gateway_login',parent.oid,'USAGE')
union all
select 'legacy_schema_usage', n.nspname from pg_namespace n
where n.nspname in ('public','hdms_private')
 and has_schema_privilege('hdms_owner_gateway_login',n.oid,'USAGE')
union all
select 'missing_dedicated_rpc_grant', 'hdms_owner_gateway.hdms_owner_session_store'
where not coalesce(has_schema_privilege('hdms_owner_gateway_login',to_regnamespace('hdms_owner_gateway'),'USAGE'),false)
   or not coalesce(has_function_privilege('hdms_owner_gateway_login',
       (select oid from dedicated_rpc),'EXECUTE'),false)
union all
select 'application_relation_grant', format('%I.%I',n.nspname,c.relname)
from pg_class c join pg_namespace n on n.oid=c.relnamespace
where c.relkind in ('r','p','v','m','f') and n.nspname not in ('pg_catalog','information_schema')
 and n.nspname not like 'pg_%'
 and has_schema_privilege('hdms_owner_gateway_login',n.oid,'USAGE')
 and has_table_privilege('hdms_owner_gateway_login',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
union all
select 'extra_definer_grant', format('%I.%I',n.nspname,p.proname)
from pg_proc p join pg_namespace n on n.oid=p.pronamespace
where p.prosecdef and n.nspname not in ('pg_catalog','information_schema') and n.nspname not like 'pg_%'
 and p.oid is distinct from (select oid from dedicated_rpc)
 and has_schema_privilege('hdms_owner_gateway_login',n.oid,'USAGE')
 and has_function_privilege('hdms_owner_gateway_login',p.oid,'EXECUTE');
