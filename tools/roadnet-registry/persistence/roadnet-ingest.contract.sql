\set ON_ERROR_STOP on
-- Run only inside the new isolated PostgreSQL 17 fixture container.
do $check$
begin
  if current_setting('server_version_num')::int not between 170000 and 179999 then
    raise exception 'PostgreSQL 17 required';
  end if;
end
$check$;
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create role roadnet_fixture_installer nologin noinherit nosuperuser createrole;
grant create on database postgres to roadnet_fixture_installer;
create table public.roadnet_untouched_fixture (id int primary key, marker text not null);
insert into public.roadnet_untouched_fixture values (1,'must remain unchanged');
set session authorization roadnet_fixture_installer;
\i /tmp/roadnet/roadnet-ingest.candidate.sql
reset session authorization;

do $check$
declare
  rpc regprocedure := 'hdms_roadnet.stage_account(text,uuid,text,uuid,text,jsonb)'::regprocedure;
  preflight regprocedure := 'hdms_roadnet.preflight_account(text,uuid,text)'::regprocedure;
  blocked text;
  rel text;
begin
  if exists (select from pg_roles where rolname in ('hdms_roadnet_ingest_definer','hdms_roadnet_ingest_runtime')
    and (rolcanlogin or rolbypassrls or rolsuper or rolcreatedb or rolcreaterole or rolinherit or rolreplication))
    or pg_has_role('roadnet_fixture_installer','hdms_roadnet_ingest_definer','SET')
    or pg_has_role('hdms_roadnet_ingest_runtime','hdms_roadnet_ingest_definer','SET')
    or has_schema_privilege('hdms_roadnet_ingest_definer','hdms_roadnet','CREATE')
    or not exists (select from pg_proc p join pg_roles r on r.oid=p.proowner
      where p.oid=rpc and r.rolname='hdms_roadnet_ingest_definer' and p.prosecdef
        and 'search_path=pg_catalog, pg_temp'=any(p.proconfig))
    or not has_function_privilege('hdms_roadnet_ingest_runtime',rpc,'EXECUTE')
    or not has_function_privilege('hdms_roadnet_ingest_runtime',preflight,'EXECUTE') then
    raise exception 'Roadnet role or RPC contract widened';
  end if;
  foreach blocked in array array['anon','authenticated','service_role'] loop
    if has_schema_privilege(blocked,'hdms_roadnet','USAGE') or has_function_privilege(blocked,rpc,'EXECUTE')
      or has_function_privilege(blocked,preflight,'EXECUTE') then
      raise exception 'unexpected schema or RPC access for %', blocked;
    end if;
  end loop;
  foreach rel in array array['hdms_roadnet.registry_piece','hdms_roadnet.ingest_invite','hdms_roadnet.import_batch'] loop
    if not exists (select from pg_class where oid=rel::regclass and relrowsecurity) then
      raise exception 'RLS disabled for %', rel;
    end if;
    foreach blocked in array array['anon','authenticated','service_role','hdms_roadnet_ingest_runtime'] loop
      if has_table_privilege(blocked,rel,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER') then
        raise exception 'unexpected table access for %: %', blocked, rel;
      end if;
    end loop;
  end loop;
  if has_table_privilege('hdms_roadnet_ingest_definer','hdms_roadnet.import_batch','UPDATE,DELETE,TRUNCATE')
    or has_table_privilege('hdms_roadnet_ingest_definer','public.roadnet_untouched_fixture','SELECT,INSERT,UPDATE,DELETE') then
    raise exception 'definer can change batches or read/write the canonical fixture';
  end if;
end
$check$;

insert into hdms_roadnet.registry_piece values
 ('11111111-1111-4111-8111-111111111111','001','0007','0081',0,400000),
 ('22222222-2222-4222-8222-222222222222','001','0007','0081',600000,1000000);
insert into hdms_roadnet.ingest_invite
select repeat(ch,64), piece_id::uuid, kind, clock_timestamp() - interval '1 hour',
       clock_timestamp() + expires, revoked
from (values
 ('a','11111111-1111-4111-8111-111111111111','pavement',interval '4 hours',null::timestamptz),
 ('b','11111111-1111-4111-8111-111111111111','row',interval '4 hours',null::timestamptz),
 ('c','22222222-2222-4222-8222-222222222222','pavement',interval '4 hours',null::timestamptz),
 ('d','11111111-1111-4111-8111-111111111111','pavement',interval '-1 minute',null::timestamptz),
 ('e','11111111-1111-4111-8111-111111111111','pavement',interval '4 hours',clock_timestamp())
) as fixtures(ch,piece_id,kind,expires,revoked);

set role hdms_roadnet_ingest_runtime;
do $check$
declare
  p1 uuid := '11111111-1111-4111-8111-111111111111';
  p2 uuid := '22222222-2222-4222-8222-222222222222';
  op uuid := '33333333-3333-4333-8333-333333333333';
  data jsonb := '[{"startMm":0,"endMm":400000,"data":{"label":"synthetic"}}]';
  valid2 jsonb := '[{"startMm":600000,"endMm":1000000,"data":{}}]';
begin
  if hdms_roadnet.preflight_account(repeat('a',64),p1,'pavement') is distinct from
    jsonb_build_object('pieceId',p1,'kind','pavement','section',
      jsonb_build_object('districtCode','001','roadNo','0007','csNo','0081','startMm',0,'endMm',400000))
    or hdms_roadnet.preflight_account(repeat('b',64),p1,'row')->>'kind' is distinct from 'row'
    or hdms_roadnet.preflight_account(repeat('a',64),p1,'row') is not null
    or hdms_roadnet.preflight_account(repeat('a',64),p2,'pavement') is not null
    or hdms_roadnet.preflight_account(repeat('d',64),p1,'pavement') is not null
    or hdms_roadnet.preflight_account(repeat('e',64),p1,'pavement') is not null
    or hdms_roadnet.preflight_account(null,p1,'pavement') is not null then
    raise exception 'read-only preflight scope contract failed';
  end if;
  if hdms_roadnet.stage_account(repeat('a',64),p1,'pavement',op,repeat('f',64),data) is distinct from 'staged'
    then raise exception 'first Roadnet batch not staged'; end if;
  if hdms_roadnet.stage_account(repeat('a',64),p1,'pavement',op,repeat('f',64),data) is distinct from 'replayed'
    or hdms_roadnet.stage_account(repeat('a',64),p1,'pavement',op,repeat('f',64),
      '[{"startMm":0,"endMm":400000,"data":{"label":"changed"}}]') is distinct from 'conflict'
    or hdms_roadnet.stage_account(repeat('a',64),p1,'pavement',op,repeat('0',64),data) is distinct from 'conflict'
    or hdms_roadnet.stage_account(repeat('b',64),p1,'row',op,repeat('f',64),data) is distinct from 'conflict'
    or hdms_roadnet.stage_account(repeat('c',64),p2,'pavement',op,repeat('f',64),valid2) is distinct from 'conflict'
    or hdms_roadnet.stage_account(repeat('a',64),p2,'pavement',op,repeat('f',64),valid2) is distinct from 'denied'
    or hdms_roadnet.stage_account(repeat('a',64),p1,'row',op,repeat('f',64),data) is distinct from 'denied'
    or hdms_roadnet.stage_account(repeat('d',64),p1,'pavement',op,repeat('f',64),data) is distinct from 'denied'
    or hdms_roadnet.stage_account(repeat('e',64),p1,'pavement',op,repeat('f',64),data) is distinct from 'denied'
    or hdms_roadnet.stage_account(repeat('0',64),p1,'pavement',op,repeat('f',64),data) is distinct from 'denied'
    or hdms_roadnet.stage_account(repeat('a',64),p1,'pavement',op,repeat('f',64),
      '[{"startMm":0,"endMm":700000,"data":{}}]') is distinct from 'invalid'
    or hdms_roadnet.stage_account(repeat('a',64),p1,'pavement',op,repeat('f',64),
      '[{"startMm":"0","endMm":1,"data":{}}]') is distinct from 'invalid'
    or hdms_roadnet.stage_account(repeat('a',64),p1,'pavement',op,repeat('f',64),
      '[{"startMm":0,"endMm":1,"data":{},"public":true}]') is distinct from 'invalid'
    or hdms_roadnet.stage_account(repeat('a',64),p1,'pavement',op,repeat('f',64),'{}') is distinct from 'invalid'
    or hdms_roadnet.stage_account(repeat('a',64),p1,'pavement',op,repeat('f',64),'[0]') is distinct from 'invalid'
    then raise exception 'Roadnet ingest/replay/denial contract failed'; end if;
  begin
    perform count(*) from hdms_roadnet.import_batch;
    raise exception 'runtime read raw staged batch';
  exception when insufficient_privilege then null;
  end;
  begin
    perform hdms_roadnet.stage_account(repeat('b',64),p1,'row','44444444-4444-4444-8444-444444444444',
      repeat('1',64),data);
    raise sqlstate 'P1002';
  exception when sqlstate 'P1002' then null;
  end;
end
$check$;
reset role;

do $check$
begin
  if (select count(*) from hdms_roadnet.import_batch) <> 1
    or not exists (select from hdms_roadnet.import_batch where kind='pavement'
      and file_sha256=repeat('f',64) and payload->0->'data'->>'label'='synthetic')
    or (select count(*) from hdms_roadnet.registry_piece) <> 2
    or (select marker from public.roadnet_untouched_fixture where id=1) <> 'must remain unchanged' then
    raise exception 'changed, rejected, or rolled-back operation made an unexpected write';
  end if;
end
$check$;
\echo initial catalog/permission, scope, payload, idempotency, and transaction rollback checks passed

-- Pilot coordinates here are the public approval constants, not a real
-- registry import; this fixture and its synthetic grants are rolled back.
begin;
insert into hdms_roadnet.registry_piece values
  ('77777777-7777-4777-8777-777777777777','313','42','201',69759000,90000000);
do $check$
declare
  issuer regprocedure := 'hdms_roadnet.set_pilot_invite(text,uuid,text,boolean)'::regprocedure;
  role_name text;
begin
  foreach role_name in array array['anon','authenticated','service_role','hdms_roadnet_ingest_runtime'] loop
    if has_function_privilege(role_name,issuer,'EXECUTE') then
      raise exception 'unexpected issuer function access for %',role_name;
    end if;
  end loop;
  if pg_has_role('hdms_roadnet_ingest_runtime','hdms_roadnet_ingest_issuer','SET')
    or has_table_privilege('hdms_roadnet_ingest_issuer','hdms_roadnet.ingest_invite','SELECT,INSERT,UPDATE,DELETE')
    or has_function_privilege('hdms_roadnet_ingest_issuer','hdms_roadnet.stage_account(text,uuid,text,uuid,text,jsonb)','EXECUTE')
    then raise exception 'issuer role exceeds its own contract'; end if;
end
$check$;

set local role hdms_roadnet_ingest_issuer;
do $check$
declare
  pilot uuid := '77777777-7777-4777-8777-777777777777';
  other_piece uuid := '11111111-1111-4111-8111-111111111111';
begin
  if hdms_roadnet.set_pilot_invite(repeat('4',64),other_piece,'pavement',false) <> 'denied'
    or hdms_roadnet.set_pilot_invite(repeat('4',64),pilot,'registry',false) <> 'denied'
    or hdms_roadnet.set_pilot_invite('malformed',pilot,'row',false) <> 'denied'
    or hdms_roadnet.set_pilot_invite(repeat('1',64),pilot,'pavement',false) <> 'issued'
    or hdms_roadnet.set_pilot_invite(repeat('2',64),pilot,'row',false) <> 'issued'
    or hdms_roadnet.set_pilot_invite(repeat('3',64),pilot,'pavement',false) <> 'already_active'
    or hdms_roadnet.set_pilot_invite(repeat('1',64),pilot,'row',true) <> 'denied'
    or hdms_roadnet.set_pilot_invite(repeat('1',64),pilot,'pavement',true) <> 'revoked'
    then raise exception 'pilot issuance and release scope failed'; end if;
end
$check$;
set local role hdms_roadnet_ingest_runtime;
do $check$
declare pilot uuid := '77777777-7777-4777-8777-777777777777';
begin
  if hdms_roadnet.preflight_account(repeat('1',64),pilot,'pavement') is not null
    or hdms_roadnet.preflight_account(repeat('2',64),pilot,'row')->>'kind' is distinct from 'row'
    then raise exception 'issuer revocation or independent kind failed'; end if;
end
$check$;
reset role;
do $check$
begin
  if (select count(*) from hdms_roadnet.ingest_invite where piece_id='77777777-7777-4777-8777-777777777777'
     and expires_at-issued_at=interval '2 hours')<>2
    or (select count(*) from hdms_roadnet.import_batch)<>1
    then raise exception 'issuer changed a pending batch or wrong lifespan'; end if;
end
$check$;
rollback;
\echo isolated pilot issuance, two kind scopes, and revocation passed
