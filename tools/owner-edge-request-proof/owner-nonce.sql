-- Staged-only dedicated Edge nonce guard; do not apply automatically.
begin;
create schema hdms_owner_request_private;
revoke all on schema hdms_owner_request_private from public, anon, authenticated, service_role;
create table hdms_owner_request_private.nonces (
  issuer text not null check (issuer ~ '^[a-z0-9._-]{1,96}$'),
  nonce uuid not null,
  expires_at bigint not null,
  primary key (issuer,nonce)
);
alter table hdms_owner_request_private.nonces enable row level security;
revoke all on hdms_owner_request_private.nonces from public, anon, authenticated, service_role;
create index owner_request_nonce_expiry on hdms_owner_request_private.nonces(expires_at);
create function public.hdms_consume_owner_request_nonce(p_issuer text,p_nonce uuid,p_expires_at bigint)
returns boolean language sql security definer set search_path=pg_catalog
as $$
  with time_ref as materialized (select floor(extract(epoch from clock_timestamp()))::bigint t),
  claimed as (
    insert into hdms_owner_request_private.nonces (issuer,nonce,expires_at)
    select p_issuer,p_nonce,p_expires_at from time_ref
    where p_issuer ~ '^[a-z0-9._-]{1,96}$' and p_nonce is not null
      and p_expires_at>t and p_expires_at<=t+20
    on conflict (issuer,nonce) do nothing returning 1
  )
  select exists(select from claimed);
$$;
revoke all on function public.hdms_consume_owner_request_nonce(text,uuid,bigint) from public, anon, authenticated;
grant execute on function public.hdms_consume_owner_request_nonce(text,uuid,bigint) to service_role;
commit;
