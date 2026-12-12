-- Candidate only. Never run in production or include in the Supabase migration path.
begin;
create role hdms_roadnet_ingest_definer nologin noinherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
create role hdms_roadnet_ingest_runtime nologin noinherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
create role hdms_roadnet_ingest_issuer nologin noinherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
create schema hdms_roadnet;
revoke all on schema hdms_roadnet from public, anon, authenticated, service_role;

create table hdms_roadnet.registry_piece (
  id uuid primary key,
  district_code text not null check (district_code ~ '^[0-9]{1,12}$'),
  road_no text not null check (road_no ~ '^[0-9]{1,12}$'),
  cs_no text not null check (cs_no ~ '^[0-9]{1,12}$'),
  start_mm bigint not null check (start_mm >= 0),
  end_mm bigint not null check (end_mm > start_mm and end_mm < 1000000000000000),
  unique (district_code, road_no, cs_no, start_mm, end_mm)
);
create table hdms_roadnet.ingest_invite (
  digest text primary key check (digest ~ '^[0-9a-f]{64}$'),
  piece_id uuid not null references hdms_roadnet.registry_piece(id),
  kind text not null check (kind in ('pavement','row')),
  issued_at timestamptz not null,
  expires_at timestamptz not null,
  revoked_at timestamptz,
  check (expires_at > issued_at and expires_at <= issued_at + interval '24 hours')
);
create table hdms_roadnet.import_batch (
  operation_id uuid primary key,
  invite_digest text not null references hdms_roadnet.ingest_invite(digest),
  piece_id uuid not null references hdms_roadnet.registry_piece(id),
  kind text not null check (kind in ('pavement','row')),
  file_sha256 text not null check (file_sha256 ~ '^[0-9a-f]{64}$'),
  payload jsonb not null,
  staged_at timestamptz not null default clock_timestamp()
);
alter table hdms_roadnet.registry_piece enable row level security;
alter table hdms_roadnet.ingest_invite enable row level security;
alter table hdms_roadnet.import_batch enable row level security;
revoke all on all tables in schema hdms_roadnet from public, anon, authenticated, service_role, hdms_roadnet_ingest_runtime;

-- A different authorization path must seed inventoried pieces and issue/revoke grants.
-- This function only appends a scoped, pending account batch, never publishes or updates.
create function hdms_roadnet.stage_account(
  p_digest text, p_piece_id uuid, p_kind text, p_operation_id uuid, p_file_sha256 text, p_rows jsonb
) returns text language plpgsql volatile security definer set search_path = pg_catalog, pg_temp as $fn$
declare
  v_grant hdms_roadnet.ingest_invite%rowtype;
  v_piece hdms_roadnet.registry_piece%rowtype;
  v_existing hdms_roadnet.import_batch%rowtype;
  v_inserted uuid;
begin
  if p_digest is null or p_digest !~ '^[0-9a-f]{64}$' or p_piece_id is null
    or p_kind is null or p_kind not in ('pavement','row') then return 'denied'; end if;
  select * into v_grant from hdms_roadnet.ingest_invite where digest = p_digest for share;
  if not found or v_grant.piece_id <> p_piece_id or v_grant.kind <> p_kind
    or v_grant.revoked_at is not null or v_grant.issued_at > clock_timestamp()
    or v_grant.expires_at <= clock_timestamp() then return 'denied'; end if;
  select * into strict v_piece from hdms_roadnet.registry_piece where id = p_piece_id;
  if p_operation_id is null or p_file_sha256 is null or p_file_sha256 !~ '^[0-9a-f]{64}$'
    or jsonb_typeof(p_rows) is distinct from 'array' then return 'invalid'; end if;
  if jsonb_array_length(p_rows) not between 1 and 500 or octet_length(p_rows::text) > 262144
    then return 'invalid'; end if;
  if exists (
    select from jsonb_array_elements(p_rows) as r(value)
    where case when jsonb_typeof(r.value) <> 'object' then true
      else (r.value - 'startMm' - 'endMm' - 'data') <> '{}'::jsonb
        or jsonb_typeof(r.value->'startMm') is distinct from 'number'
        or jsonb_typeof(r.value->'endMm') is distinct from 'number'
        or jsonb_typeof(r.value->'data') is distinct from 'object'
        or case when (r.value->>'startMm') ~ '^[0-9]{1,15}$' and (r.value->>'endMm') ~ '^[0-9]{1,15}$'
          then (r.value->>'startMm')::bigint >= (r.value->>'endMm')::bigint
            or (r.value->>'startMm')::bigint < v_piece.start_mm
            or (r.value->>'endMm')::bigint > v_piece.end_mm
          else true end end
  ) then return 'invalid'; end if;

  if v_grant.expires_at <= clock_timestamp() then return 'denied'; end if;
  insert into hdms_roadnet.import_batch(operation_id,invite_digest,piece_id,kind,file_sha256,payload)
    values(p_operation_id,p_digest,p_piece_id,p_kind,p_file_sha256,p_rows)
    on conflict(operation_id) do nothing returning operation_id into v_inserted;
  -- The unique constraint may have waited on another transaction. Abort
  -- this block if the scope expires while it waits, including any insert.
  if v_grant.expires_at <= clock_timestamp() then raise sqlstate 'P1001'; end if;
  if v_inserted is not null then return 'staged'; end if;
  select * into strict v_existing from hdms_roadnet.import_batch where operation_id = p_operation_id;
  if (v_existing.invite_digest, v_existing.piece_id, v_existing.kind, v_existing.file_sha256, v_existing.payload)
    is not distinct from (p_digest, p_piece_id, p_kind, p_file_sha256, p_rows) then return 'replayed'; end if;
  return 'conflict';
exception when sqlstate 'P1001' then return 'denied';
end
$fn$;

-- Trusted receiver preflight returns only the approved piece, not an authorization
-- to write. stage_account rechecks the same grant atomically.
create function hdms_roadnet.preflight_account(p_digest text, p_piece_id uuid, p_kind text)
returns jsonb language sql stable security definer set search_path = pg_catalog, pg_temp as $fn$
  select jsonb_build_object('pieceId', p.id, 'kind', i.kind, 'section',
    jsonb_build_object('districtCode', p.district_code, 'roadNo', p.road_no,
      'csNo', p.cs_no, 'startMm', p.start_mm, 'endMm', p.end_mm))
  from hdms_roadnet.ingest_invite i join hdms_roadnet.registry_piece p on p.id = i.piece_id
  where i.digest = p_digest and i.piece_id = p_piece_id and i.kind = p_kind
    and i.revoked_at is null and i.issued_at <= statement_timestamp()
    and i.expires_at > statement_timestamp()
$fn$;
revoke all on function hdms_roadnet.preflight_account(text,uuid,text)
  from public, anon, authenticated, service_role;
grant execute on function hdms_roadnet.preflight_account(text,uuid,text)
  to hdms_roadnet_ingest_runtime;

-- An explicitly bound operator may issue or revoke only the two approved grant
-- kinds for the verified Roadnet pilot. No role memberships are granted here.
create function hdms_roadnet.set_pilot_invite(
  p_digest text, p_piece_id uuid, p_kind text, p_revoke boolean
) returns text language plpgsql volatile security definer set search_path = pg_catalog, pg_temp as $fn$
declare v_now timestamptz;
begin
  if p_digest is null or p_digest !~ '^[0-9a-f]{64}$' or p_piece_id is null
    or p_kind is null or p_kind not in ('pavement','row') or p_revoke is null
    then return 'denied'; end if;
  if not exists (
    select from hdms_roadnet.registry_piece
    where id=p_piece_id and district_code='313' and road_no='42' and cs_no='201'
      and start_mm=69759000 and end_mm=90000000
  ) then return 'denied'; end if;

  -- Serialize each pilot kind without granting the issuer direct table access.
  perform pg_advisory_xact_lock(hashtext('hdms-roadnet-pilot:' || p_piece_id::text || ':' || p_kind));
  v_now := clock_timestamp();
  if p_revoke then
    update hdms_roadnet.ingest_invite set revoked_at=v_now
    where digest=p_digest and piece_id=p_piece_id and kind=p_kind and revoked_at is null;
    if found then return 'revoked'; end if;
    return 'denied';
  end if;
  if exists (select from hdms_roadnet.ingest_invite where piece_id=p_piece_id and kind=p_kind
      and revoked_at is null and expires_at > v_now)
    then return 'already_active'; end if;
  insert into hdms_roadnet.ingest_invite(digest,piece_id,kind,issued_at,expires_at)
    values(p_digest,p_piece_id,p_kind,v_now,v_now + interval '2 hours')
    on conflict(digest) do nothing;
  if not found then return 'denied'; end if;
  return 'issued';
end
$fn$;
revoke all on function hdms_roadnet.set_pilot_invite(text,uuid,text,boolean)
  from public, anon, authenticated, service_role, hdms_roadnet_ingest_runtime;
grant usage on schema hdms_roadnet to hdms_roadnet_ingest_issuer;
grant execute on function hdms_roadnet.set_pilot_invite(text,uuid,text,boolean)
  to hdms_roadnet_ingest_issuer;

revoke all on function hdms_roadnet.stage_account(text,uuid,text,uuid,text,jsonb) from public, anon, authenticated, service_role;
grant usage on schema hdms_roadnet to hdms_roadnet_ingest_runtime;
grant execute on function hdms_roadnet.stage_account(text,uuid,text,uuid,text,jsonb) to hdms_roadnet_ingest_runtime;

grant usage, create on schema hdms_roadnet to hdms_roadnet_ingest_definer;
grant select on hdms_roadnet.registry_piece to hdms_roadnet_ingest_definer;
grant select, insert on hdms_roadnet.import_batch to hdms_roadnet_ingest_definer;
create policy roadnet_definer_piece_read on hdms_roadnet.registry_piece for select to hdms_roadnet_ingest_definer using (true);
create policy roadnet_definer_batch_read on hdms_roadnet.import_batch for select to hdms_roadnet_ingest_definer using (true);
create policy roadnet_definer_batch_insert on hdms_roadnet.import_batch for insert to hdms_roadnet_ingest_definer with check (true);

-- Managed PostgreSQL 17 installers have CREATEROLE but generally not
-- SUPERUSER. Permit owner transfers of new objects, then remove that right.
grant hdms_roadnet_ingest_definer to current_user with admin false, inherit false, set true granted by current_user;
alter table hdms_roadnet.ingest_invite owner to hdms_roadnet_ingest_definer;
alter function hdms_roadnet.set_pilot_invite(text,uuid,text,boolean) owner to hdms_roadnet_ingest_definer;
alter function hdms_roadnet.preflight_account(text,uuid,text) owner to hdms_roadnet_ingest_definer;
alter function hdms_roadnet.stage_account(text,uuid,text,uuid,text,jsonb) owner to hdms_roadnet_ingest_definer;
revoke create on schema hdms_roadnet from hdms_roadnet_ingest_definer;
revoke hdms_roadnet_ingest_definer from current_user granted by current_user;
do $check$
begin
  if not (select rolsuper from pg_roles where rolname=current_user)
    and pg_has_role(current_user,'hdms_roadnet_ingest_definer','SET') then
    raise exception 'transient Roadnet installer SET privilege retained';
  end if;
end
$check$;
commit;
