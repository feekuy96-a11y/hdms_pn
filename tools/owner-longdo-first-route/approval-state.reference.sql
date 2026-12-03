-- Source review only; this is NOT a migration and is not invoked by CI/test.
-- Caller requires a dedicated bound receiver role, separate from split/session approval state.
create schema hdms_longdo_gate;
revoke all on schema hdms_longdo_gate from public, anon, authenticated, service_role;
create table hdms_longdo_gate.approval (
  approval_id uuid primary key,
  -- Exactly one first sample; future samples deliberately require a different reviewed gate.
  rollout text unique not null check (rollout='PATTANI_DOH_TO_PATTANI_HOSPITAL_V1'),
  issuer text not null, actor text not null, operation_id uuid not null,
  coordinate_version text not null check (coordinate_version ~ '^[a-f0-9]{64}$'),
  expires_at bigint not null, consumed_at timestamptz
);
create table hdms_longdo_gate.proof_nonce (
  issuer text not null, nonce uuid not null, expires_at bigint not null,
  primary key (issuer,nonce)
);
alter table hdms_longdo_gate.approval enable row level security;
alter table hdms_longdo_gate.approval force row level security;
alter table hdms_longdo_gate.proof_nonce enable row level security;
alter table hdms_longdo_gate.proof_nonce force row level security;
revoke all on hdms_longdo_gate.approval,hdms_longdo_gate.proof_nonce from public,anon,authenticated,service_role;

create function hdms_longdo_gate.consume_first_route_approval(
 p_issuer text,p_audience text,p_actor text,p_approval uuid,p_operation uuid,p_nonce uuid,p_version text,p_exp bigint)
returns boolean language sql security invoker set search_path=pg_catalog
as $$
  with fresh as (
    insert into hdms_longdo_gate.proof_nonce(issuer,nonce,expires_at)
    select p_issuer,p_nonce,p_exp where p_audience='hdms.owner.longdo.first-route.v1'
      and p_issuer ~ '^hdms-longdo-[a-z0-9.-]{1,60}$' and p_nonce is not null
      and p_exp>floor(extract(epoch from clock_timestamp())) and p_exp<=floor(extract(epoch from clock_timestamp()))+20
      and exists(select 1 from hdms_longdo_gate.approval
        where approval_id=p_approval and issuer=p_issuer and actor=p_actor and operation_id=p_operation
          and coordinate_version=p_version and consumed_at is null and expires_at>floor(extract(epoch from clock_timestamp())))
    on conflict(issuer,nonce) do nothing returning 1
  ), consumed as (
    update hdms_longdo_gate.approval set consumed_at=clock_timestamp()
      where approval_id=p_approval and issuer=p_issuer and actor=p_actor and operation_id=p_operation
        and coordinate_version=p_version and consumed_at is null and exists(select 1 from fresh)
        and least(expires_at,p_exp)>floor(extract(epoch from clock_timestamp()))
      returning 1
  )
  select exists(select 1 from consumed);
$$;
revoke all on function hdms_longdo_gate.consume_first_route_approval(text,text,text,uuid,uuid,uuid,text,bigint)
 from public,anon,authenticated,service_role;
-- Intentionally no actor, grant, policy, preapproval, secret or fallback.
-- Later independently review role ACL / narrowly targeted privileges, issuance by real authenticated
-- owner consent, and concurrent atomic one-use behavior before any production installation.
