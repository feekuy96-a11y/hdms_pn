-- Read-only post-provisioning check for the prospective Edge-only login, never apply automatically.
-- Execute inside the exact approved DB. A nonempty result is a blocker; do not revoke legacy PUBLIC
-- grants to make this pass. Use an already isolated project/database instead if privilege is inherited.
select 'unrestricted_role_flag' as violation, rolname as resource from pg_roles
 where rolname='hdms_owner_gateway_login'
   and (rolsuper or rolbypassrls or rolcreaterole or rolcreatedb or rolreplication)
union all
select 'extra_role_membership', parent.rolname
from pg_auth_members m join pg_roles parent on parent.oid=m.roleid join pg_roles child on child.oid=m.member
where child.rolname='hdms_owner_gateway_login' and parent.rolname<>'hdms_owner_session_executor'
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
 and (n.nspname<>'public' or p.proname<>'hdms_owner_session_store')
 and has_schema_privilege('hdms_owner_gateway_login',n.oid,'USAGE')
 and has_function_privilege('hdms_owner_gateway_login',p.oid,'EXECUTE');
