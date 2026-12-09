-- HDMS-only pilot rehearsal. Not a production migration or public map feed.
begin;
create table hdms_roadnet.ledger_head (
  piece_id uuid not null references hdms_roadnet.registry_piece(id),
  kind text not null check (kind in ('pavement','row')),
  revision integer not null check (revision > 0),
  primary key (piece_id,kind)
);
create table hdms_roadnet.ledger_row (
  piece_id uuid not null,
  kind text not null,
  start_mm bigint not null check (start_mm >= 0),
  end_mm bigint not null check (end_mm > start_mm),
  data jsonb not null check (jsonb_typeof(data) = 'object'),
  foreign key (piece_id,kind) references hdms_roadnet.ledger_head(piece_id,kind),
  primary key (piece_id,kind,start_mm,end_mm)
);
create table hdms_roadnet.ledger_review (
  operation_id uuid primary key references hdms_roadnet.import_batch(operation_id),
  revision integer not null
);
alter table hdms_roadnet.ledger_review enable row level security;
revoke all on hdms_roadnet.ledger_review
  from public, anon, authenticated, service_role, hdms_roadnet_ingest_runtime, hdms_roadnet_ingest_issuer;
grant select,insert,update on hdms_roadnet.ledger_review to hdms_roadnet_ingest_definer;
create policy hdms_ledger_review on hdms_roadnet.ledger_review to hdms_roadnet_ingest_definer using (true) with check (true);
create table hdms_roadnet.ledger_receipt (
  operation_id uuid primary key references hdms_roadnet.import_batch(operation_id),
  previous_revision integer not null,
  revision integer not null,
  changes jsonb not null,
  confirmed_at timestamptz not null default clock_timestamp()
);
alter table hdms_roadnet.ledger_head enable row level security;
alter table hdms_roadnet.ledger_row enable row level security;
alter table hdms_roadnet.ledger_receipt enable row level security;
revoke all on hdms_roadnet.ledger_head, hdms_roadnet.ledger_row, hdms_roadnet.ledger_receipt
  from public, anon, authenticated, service_role, hdms_roadnet_ingest_runtime, hdms_roadnet_ingest_issuer;
grant select,insert,update on hdms_roadnet.ledger_head, hdms_roadnet.ledger_row to hdms_roadnet_ingest_definer;
grant select,insert on hdms_roadnet.ledger_receipt to hdms_roadnet_ingest_definer;
create policy hdms_ledger_head on hdms_roadnet.ledger_head to hdms_roadnet_ingest_definer using (true) with check (true);
create policy hdms_ledger_row on hdms_roadnet.ledger_row to hdms_roadnet_ingest_definer using (true) with check (true);
create policy hdms_ledger_receipt on hdms_roadnet.ledger_receipt to hdms_roadnet_ingest_definer using (true) with check (true);

-- No Roadnet record IDs exist in these files. An exact, unambiguous range is the
-- only pilot identity; adjusted endpoints are new rows, never implicit deletions.
create function hdms_roadnet.ledger_changes(p_piece uuid,p_kind text,p_rows jsonb)
returns jsonb language sql stable security invoker set search_path = pg_catalog, pg_temp as $fn$
  with incoming as (
    select (j->>'startMm')::bigint as s,(j->>'endMm')::bigint as e,
      (j->'data') - 'row' - 'sourceStart' - 'sourceEnd' as data
    from jsonb_array_elements(p_rows) as j
  )
  select case when exists(select 1 from incoming group by s,e having count(*) > 1) then null
    else coalesce(jsonb_agg(jsonb_build_object('startMm',i.s,'endMm',i.e,'before',r.data,'after',i.data)
       order by i.s,i.e) filter (where r.data is distinct from i.data),'[]'::jsonb) end
  from incoming i left join hdms_roadnet.ledger_row r
    on r.piece_id=p_piece and r.kind=p_kind and r.start_mm=i.s and r.end_mm=i.e
$fn$;
revoke all on function hdms_roadnet.ledger_changes(uuid,text,jsonb)
  from public,anon,authenticated,service_role,hdms_roadnet_ingest_runtime,hdms_roadnet_ingest_issuer;
grant execute on function hdms_roadnet.ledger_changes(uuid,text,jsonb) to hdms_roadnet_ingest_definer;

create function hdms_roadnet.review_ledger(p_digest text,p_piece uuid,p_kind text,p_op uuid)
returns jsonb language plpgsql volatile security definer set search_path = pg_catalog, pg_temp as $fn$
declare v_rows jsonb; v_changes jsonb; v_rev integer; v_until timestamptz;
begin
  if hdms_roadnet.preflight_account(p_digest,p_piece,p_kind) is null then
    return jsonb_build_object('status','denied');
  end if;
  select b.payload into v_rows from hdms_roadnet.import_batch b
    where b.operation_id=p_op and b.piece_id=p_piece and b.kind=p_kind and b.invite_digest=p_digest;
  if not found then return jsonb_build_object('status','denied'); end if;
  perform pg_advisory_xact_lock(hashtextextended('hdms-roadnet-ledger:'||p_piece::text||':'||p_kind,0));
  select expires_at into v_until from hdms_roadnet.ingest_invite
    where digest=p_digest and piece_id=p_piece and kind=p_kind and revoked_at is null
      and issued_at<=clock_timestamp() and expires_at>clock_timestamp() for share;
  if not found then return jsonb_build_object('status','denied'); end if;
  select coalesce((select revision from hdms_roadnet.ledger_head where piece_id=p_piece and kind=p_kind),0) into v_rev;
  v_changes:=hdms_roadnet.ledger_changes(p_piece,p_kind,v_rows);
  if v_changes is null then return jsonb_build_object('status','ambiguous'); end if;
  insert into hdms_roadnet.ledger_review values(p_op,v_rev)
    on conflict(operation_id) do update set revision=excluded.revision;
  if v_until<=clock_timestamp() then raise sqlstate 'P1002'; end if;
  return jsonb_build_object('status','review','revision',v_rev,'changes',v_changes,
    'unchanged',jsonb_array_length(v_rows)-jsonb_array_length(v_changes));
exception when sqlstate 'P1002' then return jsonb_build_object('status','denied');
end
$fn$;

create function hdms_roadnet.confirm_ledger(p_digest text,p_piece uuid,p_kind text,p_op uuid,p_revision integer)
returns jsonb language plpgsql volatile security definer set search_path = pg_catalog, pg_temp as $fn$
declare v_rows jsonb; v_changes jsonb; v_rev integer; v_until timestamptz; v_receipt hdms_roadnet.ledger_receipt%rowtype;
begin
  if hdms_roadnet.preflight_account(p_digest,p_piece,p_kind) is null then
    return jsonb_build_object('status','denied');
  end if;
  perform pg_advisory_xact_lock(hashtextextended('hdms-roadnet-ledger:'||p_piece::text||':'||p_kind,0));
  select expires_at into v_until from hdms_roadnet.ingest_invite
    where digest=p_digest and piece_id=p_piece and kind=p_kind and revoked_at is null
      and issued_at<=clock_timestamp() and expires_at>clock_timestamp() for share;
  if not found then return jsonb_build_object('status','denied'); end if;
  select b.payload into v_rows from hdms_roadnet.import_batch b
    where b.operation_id=p_op and b.piece_id=p_piece and b.kind=p_kind and b.invite_digest=p_digest;
  if not found then return jsonb_build_object('status','denied'); end if;
  select * into v_receipt from hdms_roadnet.ledger_receipt where operation_id=p_op;
  if found then
    if v_receipt.previous_revision is distinct from p_revision then return jsonb_build_object('status','stale'); end if;
    return jsonb_build_object('status','saved','revision',v_receipt.revision,'changed',jsonb_array_length(v_receipt.changes),'replayed',true);
  end if;
  select coalesce((select revision from hdms_roadnet.ledger_head where piece_id=p_piece and kind=p_kind),0) into v_rev;
  if v_rev is distinct from p_revision then return jsonb_build_object('status','stale'); end if;
  if not exists(select 1 from hdms_roadnet.ledger_review where operation_id=p_op and revision=p_revision)
    then return jsonb_build_object('status','review_required'); end if;
  v_changes:=hdms_roadnet.ledger_changes(p_piece,p_kind,v_rows);
  if v_changes is null then return jsonb_build_object('status','ambiguous'); end if;
  if (select count(*) from hdms_roadnet.ledger_row where piece_id=p_piece and kind=p_kind) +
     (select count(*) from jsonb_array_elements(v_changes) as j where j->'before'='null'::jsonb) > 500 then
    return jsonb_build_object('status','limit');
  end if;
  if jsonb_array_length(v_changes)>0 then
    v_rev:=v_rev+1;
    insert into hdms_roadnet.ledger_head values(p_piece,p_kind,v_rev)
      on conflict(piece_id,kind) do update set revision=excluded.revision;
    insert into hdms_roadnet.ledger_row(piece_id,kind,start_mm,end_mm,data)
      select p_piece,p_kind,(j->>'startMm')::bigint,(j->>'endMm')::bigint,j->'after'
      from jsonb_array_elements(v_changes) as j
      on conflict(piece_id,kind,start_mm,end_mm) do update set data=excluded.data;
  end if;
  insert into hdms_roadnet.ledger_receipt(operation_id,previous_revision,revision,changes)
    values(p_op,p_revision,v_rev,v_changes);
  if v_until<=clock_timestamp() then raise sqlstate 'P1002'; end if;
  return jsonb_build_object('status','saved','revision',v_rev,'changed',jsonb_array_length(v_changes),'replayed',false);
exception when sqlstate 'P1002' then return jsonb_build_object('status','denied');
end
$fn$;

create function hdms_roadnet.open_ledger(p_digest text,p_piece uuid,p_kind text)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $fn$
declare v_scope jsonb; v_rev integer; v_rows jsonb;
begin
  v_scope:=hdms_roadnet.preflight_account(p_digest,p_piece,p_kind);
  if v_scope is null then return jsonb_build_object('status','denied'); end if;
  select coalesce((select revision from hdms_roadnet.ledger_head where piece_id=p_piece and kind=p_kind),0) into v_rev;
  select coalesce(jsonb_agg(jsonb_build_object('startMm',start_mm,'endMm',end_mm,'data',data) order by start_mm,end_mm),'[]'::jsonb)
    into v_rows from hdms_roadnet.ledger_row where piece_id=p_piece and kind=p_kind;
  return jsonb_build_object('status','open','scope',v_scope,'revision',v_rev,'rows',v_rows);
end
$fn$;

revoke all on function hdms_roadnet.review_ledger(text,uuid,text,uuid),
  hdms_roadnet.confirm_ledger(text,uuid,text,uuid,integer), hdms_roadnet.open_ledger(text,uuid,text)
  from public,anon,authenticated,service_role,hdms_roadnet_ingest_issuer;
grant execute on function hdms_roadnet.review_ledger(text,uuid,text,uuid),
  hdms_roadnet.confirm_ledger(text,uuid,text,uuid,integer), hdms_roadnet.open_ledger(text,uuid,text)
  to hdms_roadnet_ingest_runtime;
grant create on schema hdms_roadnet to hdms_roadnet_ingest_definer;
grant hdms_roadnet_ingest_definer to current_user with admin false, inherit false, set true granted by current_user;
alter function hdms_roadnet.review_ledger(text,uuid,text,uuid) owner to hdms_roadnet_ingest_definer;
alter function hdms_roadnet.confirm_ledger(text,uuid,text,uuid,integer) owner to hdms_roadnet_ingest_definer;
alter function hdms_roadnet.open_ledger(text,uuid,text) owner to hdms_roadnet_ingest_definer;
revoke create on schema hdms_roadnet from hdms_roadnet_ingest_definer;
revoke hdms_roadnet_ingest_definer from current_user granted by current_user;
commit;
