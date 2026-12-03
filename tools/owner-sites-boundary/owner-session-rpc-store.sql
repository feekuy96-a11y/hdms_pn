-- Reviewable schema for a dedicated disposable/approved storage instance only.
-- Do not run as a production migration. Token issuer/gateway role binding is separate.
begin;
-- A managed CREATEROLE operator is not assumed to be a superuser.
do $$
begin
  if current_user <> session_user then
    raise exception 'owner_gateway_requires_direct_migration_operator';
  end if;
end $$;
create role hdms_owner_session_executor nologin noinherit;
create role hdms_owner_session_owner nologin noinherit;
create role hdms_owner_gateway_login nologin inherit;
grant hdms_owner_session_executor to hdms_owner_gateway_login with inherit true, set false, admin false;

-- PostgreSQL 17 gives a non-superuser creator an automatically administered
-- membership without SET or INHERIT. Save that exact membership before adding
-- a separate self-issued, transaction-only SET grant for the new owner only.
select set_config('hdms.owner_migration_membership_before',
  coalesce((
    select jsonb_agg(jsonb_build_array(grantor,admin_option,inherit_option,set_option) order by grantor)
    from pg_auth_members
    where roleid='hdms_owner_session_owner'::regrole and member=current_user::regrole
  ),'[]'::jsonb)::text,true);
grant hdms_owner_session_owner to current_user
  with set true, inherit false, admin false granted by current_user;

create schema hdms_owner_gateway authorization hdms_owner_session_owner;
create schema owner_session_private authorization hdms_owner_session_owner;
set local role hdms_owner_session_owner;
revoke all on schema hdms_owner_gateway from public;
grant usage on schema hdms_owner_gateway to hdms_owner_session_executor;
revoke all on schema owner_session_private from public;

create table owner_session_private.entries (
  namespace text not null check (namespace in ('send', 'challenge', 'session', 'nonce')),
  entry_key text not null check (entry_key ~ '^[A-Za-z0-9_-]{43}$'),
  expires_at bigint not null,
  sealed text,
  primary key (namespace, entry_key),
  check (case when namespace = 'session' then sealed is not null and length(sealed) between 64 and 8192
              else sealed is null end)
);
revoke all on owner_session_private.entries from public;
alter table owner_session_private.entries enable row level security;
create index owner_session_expiry_idx on owner_session_private.entries(expires_at);

create function hdms_owner_gateway.hdms_owner_session_store(p_op text, p_key text, p_exp bigint default null, p_sealed text default null)
returns jsonb language plpgsql security definer set search_path = pg_catalog
as $$
declare
  t bigint := floor(extract(epoch from clock_timestamp()));
  v jsonb;
begin
  if p_key is null or p_key !~ '^[A-Za-z0-9_-]{43}$' then
    raise exception 'invalid_store_request' using errcode = '22023';
  end if;
  -- Fixed-purpose, bounded expiry collection; namespace and keys are not returned.
  delete from owner_session_private.entries e where (e.namespace,e.entry_key) in (
    select x.namespace,x.entry_key from owner_session_private.entries x where x.expires_at <= t
    order by x.expires_at limit 16 for update skip locked
  );

  if p_op in ('reserve_send','issue_challenge','issue_session','reserve_nonce') then
    if p_exp is null or p_exp <= t or p_exp > t + (case p_op
        when 'reserve_send' then 60 when 'reserve_nonce' then 30 else 300 end)
      or (p_op = 'issue_session' and (p_sealed is null or length(p_sealed) not between 64 and 8192 or p_sealed !~ '^[A-Za-z0-9_-]+$'))
      or (p_op <> 'issue_session' and p_sealed is not null) then
      raise exception 'invalid_store_request' using errcode = '22023';
    end if;
    if p_op = 'reserve_send' then
      insert into owner_session_private.entries as existing values ('send', p_key, p_exp, null)
        on conflict (namespace, entry_key) do update set expires_at = excluded.expires_at
        where existing.expires_at <= t
        returning to_jsonb(true) into v;
    else
      insert into owner_session_private.entries values
        (case p_op when 'issue_challenge' then 'challenge' when 'issue_session' then 'session' else 'nonce' end,
        p_key, p_exp, p_sealed)
        on conflict (namespace, entry_key) do nothing returning to_jsonb(true) into v;
    end if;
    return coalesce(v, 'false'::jsonb);
  end if;
  if p_exp is not null or p_sealed is not null then
    raise exception 'invalid_store_request' using errcode = '22023';
  end if;
  if p_op = 'consume_challenge' then
    delete from owner_session_private.entries where namespace = 'challenge' and entry_key = p_key and expires_at > t
      returning to_jsonb(true) into v;
    return coalesce(v, 'false'::jsonb);
  elsif p_op = 'read_session' then
    select jsonb_build_object('sealed', sealed, 'expiresAt', expires_at) into v
      from owner_session_private.entries where namespace = 'session' and entry_key = p_key and expires_at > t;
    return coalesce(v, 'null'::jsonb);
  elsif p_op = 'delete_session' then
    delete from owner_session_private.entries where namespace = 'session' and entry_key = p_key
      returning to_jsonb(true) into v;
    return coalesce(v, 'false'::jsonb);
  end if;
  raise exception 'invalid_store_request' using errcode = '22023';
end;
$$;
revoke all on function hdms_owner_gateway.hdms_owner_session_store(text,text,bigint,text) from public;
-- Deny explicit default privileges on Supabase-style databases where these roles exist.
do $$
declare r text;
begin
  foreach r in array array['anon','authenticated','service_role'] loop
    if exists (select from pg_roles where rolname=r) then
      execute format('revoke all on function hdms_owner_gateway.hdms_owner_session_store(text,text,bigint,text) from %I',r);
    end if;
  end loop;
end $$;
grant execute on function hdms_owner_gateway.hdms_owner_session_store(text,text,bigint,text) to hdms_owner_session_executor;
set local role none;
revoke hdms_owner_session_owner from current_user granted by current_user;
do $$
declare restored jsonb;
begin
  select coalesce(jsonb_agg(jsonb_build_array(grantor,admin_option,inherit_option,set_option) order by grantor),'[]'::jsonb)
    into restored from pg_auth_members
    where roleid='hdms_owner_session_owner'::regrole and member=current_user::regrole;
  if restored <> current_setting('hdms.owner_migration_membership_before')::jsonb then
    raise exception 'owner_gateway_migration_membership_not_restored';
  end if;
end $$;
-- Abort rather than extend the existing legacy schemas' reach.
do $$
begin
  if has_schema_privilege('hdms_owner_gateway_login','public','USAGE') or
     (to_regnamespace('hdms_private') is not null and
       has_schema_privilege('hdms_owner_gateway_login',to_regnamespace('hdms_private'),'USAGE')) then
    raise exception 'owner_gateway_inherited_legacy_schema_usage';
  end if;
  if not has_schema_privilege('hdms_owner_gateway_login','hdms_owner_gateway','USAGE') or
     not coalesce(has_function_privilege('hdms_owner_gateway_login',(
       select p.oid from pg_proc p join pg_namespace n on n.oid=p.pronamespace
       where n.nspname='hdms_owner_gateway' and p.proname='hdms_owner_session_store' and p.pronargs=4
         and p.proargtypes[0]='text'::regtype and p.proargtypes[1]='text'::regtype
         and p.proargtypes[2]='bigint'::regtype and p.proargtypes[3]='text'::regtype
     ),'EXECUTE'),false) or
     (select rolcanlogin from pg_roles where rolname='hdms_owner_gateway_login') then
    raise exception 'owner_gateway_inert_scope_invariant_failed';
  end if;
end $$;
commit;
