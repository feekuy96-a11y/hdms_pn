-- Disposable QA only. Never apply to a hosted project.
create role hdms_fixture_public noinherit nologin;
create role hdms_fixture_verified_receiver noinherit nologin;
create schema owner_nonce_qa;
revoke all on schema owner_nonce_qa from public;
grant usage on schema owner_nonce_qa to hdms_fixture_verified_receiver;

create table owner_nonce_qa.claims (
  issuer text not null check (issuer = 'qa-sites-broker'),
  nonce uuid not null,
  expires_at bigint not null,
  primary key (issuer, nonce)
);
revoke all on owner_nonce_qa.claims from public;
alter table owner_nonce_qa.claims enable row level security;
grant insert on owner_nonce_qa.claims to hdms_fixture_verified_receiver;
grant select (issuer, nonce) on owner_nonce_qa.claims to hdms_fixture_verified_receiver;
create policy verifier_insert on owner_nonce_qa.claims for insert to hdms_fixture_verified_receiver
  with check (issuer = 'qa-sites-broker'
      and expires_at > floor(extract(epoch from clock_timestamp()))
      and expires_at <= floor(extract(epoch from clock_timestamp())) + 30);
create policy verifier_unique_check on owner_nonce_qa.claims for select to hdms_fixture_verified_receiver
  using (issuer = 'qa-sites-broker');

create function owner_nonce_qa.consume(p_issuer text, p_nonce uuid, p_expires_at bigint)
returns boolean language sql security invoker set search_path = pg_catalog
as $$
  with claimed as (
    insert into owner_nonce_qa.claims (issuer, nonce, expires_at)
    select p_issuer, p_nonce, p_expires_at
    where p_issuer = 'qa-sites-broker' and p_nonce is not null
      and p_expires_at > floor(extract(epoch from clock_timestamp()))
      and p_expires_at <= floor(extract(epoch from clock_timestamp())) + 30
    on conflict (issuer, nonce) do nothing
    returning 1
  )
  select exists (select 1 from claimed);
$$;
revoke all on function owner_nonce_qa.consume(text, uuid, bigint) from public;
grant execute on function owner_nonce_qa.consume(text, uuid, bigint) to hdms_fixture_verified_receiver;
