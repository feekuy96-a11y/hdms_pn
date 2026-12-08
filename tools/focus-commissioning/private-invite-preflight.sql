-- Read-only preflight. This is not an installer, a data probe, or a link issuer.
-- A false/NULL result blocks rollout. Check Edge identity/TLS and the approved
-- route/revision separately; never use a write to an operational row as smoke.
with ids as (
  select to_regrole('hdms_focus_invite_runtime')::oid as runtime,
         to_regrole('hdms_focus_invite_definer')::oid as definer,
         to_regprocedure('hdms_focus_invite.checkpoint(text,text,text,text,bigint,jsonb)')::oid as rpc,
         to_regclass('hdms_focus_private.slot')::oid as slot,
         to_regclass('hdms_focus_invite.grant_entry')::oid as grants
), canonical as (
  select oid,relowner from pg_class
  where oid in (to_regclass('public.doh_detour_routes'),to_regclass('public.doh_flood_routes'))
)
select
  -- No parent roles (including auth/API roles) and no privilege escalation.
  coalesce((select rolcanlogin and not (rolsuper or rolinherit or rolcreaterole or rolcreatedb or rolreplication or rolbypassrls)
            from pg_roles where oid=runtime),false)
    and not exists(select 1 from pg_auth_members where member=runtime) as runtime_role_ok,
  coalesce((select not (rolcanlogin or rolsuper or rolinherit or rolcreaterole or rolcreatedb or rolreplication or rolbypassrls)
            from pg_roles where oid=definer),false)
    and not exists(select 1 from pg_auth_members where member=definer) as definer_role_ok,
  coalesce((select prosecdef and proowner=definer
       and 'search_path=pg_catalog, pg_temp'=any(proconfig)
       from pg_proc where oid=rpc),false)
    and coalesce(has_function_privilege(runtime,rpc,'EXECUTE')
       and not has_function_privilege(to_regrole('anon')::oid,rpc,'EXECUTE')
       and not has_function_privilege(to_regrole('authenticated')::oid,rpc,'EXECUTE')
       and not has_function_privilege(to_regrole('service_role')::oid,rpc,'EXECUTE'),false) as rpc_boundary_ok,
  coalesce((select count(*)=2 and bool_and(relrowsecurity)
    from pg_class where oid in (slot,grants)),false)
    and coalesce(not has_table_privilege(runtime,slot,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
       and not has_any_column_privilege(runtime,slot,'SELECT,INSERT,UPDATE')
       and not has_table_privilege(runtime,grants,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE')
       and not has_any_column_privilege(runtime,grants,'SELECT,INSERT,UPDATE'),false) as private_table_boundary_ok,
  coalesce((select count(*)=2 and bool_and(
     runtime<>relowner and definer<>relowner
     and not has_any_column_privilege(runtime,oid,'SELECT,INSERT,UPDATE')
     and not has_table_privilege(runtime,oid,'DELETE,TRUNCATE')
     and not has_any_column_privilege(definer,oid,'INSERT,UPDATE')
     and not has_table_privilege(definer,oid,'DELETE,TRUNCATE'))
     from canonical),false) as canonical_boundary_ok
from ids;
