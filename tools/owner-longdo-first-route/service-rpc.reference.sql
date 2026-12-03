-- Reviewed candidate only. Apply only after private approval-state.reference.sql has
-- separately been reviewed and provisioned. This file is not a migration.
-- No custom login, existing schema ACL edits, direct network capability or actor creation.
grant usage on schema hdms_longdo_gate to service_role;
grant select (approval_id,issuer,actor,operation_id,coordinate_version,expires_at,consumed_at)
 on hdms_longdo_gate.approval to service_role;
grant update (consumed_at) on hdms_longdo_gate.approval to service_role;
grant insert (issuer,nonce,expires_at), select (issuer,nonce) on hdms_longdo_gate.proof_nonce to service_role;
grant execute on function hdms_longdo_gate.consume_first_route_approval(text,text,text,uuid,uuid,uuid,text,bigint)
 to service_role;

-- PostgREST exposes this RPC name only; the private approval schema must not be exposed.
create function public.hdms_consume_longdo_first_route_approval(
 p_issuer text,p_audience text,p_actor text,p_approval uuid,p_operation uuid,p_nonce uuid,p_version text,p_exp bigint)
returns boolean language sql security invoker set search_path=pg_catalog
as $$
  select hdms_longdo_gate.consume_first_route_approval(p_issuer,p_audience,p_actor,p_approval,p_operation,p_nonce,p_version,p_exp);
$$;
revoke all on function public.hdms_consume_longdo_first_route_approval(text,text,text,uuid,uuid,uuid,text,bigint)
 from public,anon,authenticated;
grant execute on function public.hdms_consume_longdo_first_route_approval(text,text,text,uuid,uuid,uuid,text,bigint)
 to service_role;
