-- Hand off to owner. Read-only qualification; NOT a migration and does not issue an approval.
begin read only;
select to_regprocedure('public.hdms_consume_pn2065_longdo_preview(text,uuid,text,text,integer,double precision,double precision,double precision,double precision)') is not null as exact_gate_exists,
  to_regclass('hdms_longdo_detour_gate.approval') is not null as private_approval_table_exists;
select exists (
  select from auth.users
  where not coalesce(is_anonymous,false) and deleted_at is null and email_confirmed_at is not null
) as any_existing_confirmed_identity;
rollback;
