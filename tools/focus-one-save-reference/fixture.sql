-- Disposable transaction contract only. No production table or endpoint is defined.
create temp table test_private(direction text not null, step_id text not null, version int not null,
  maneuver text not null, coordinate jsonb not null, primary key(direction,step_id));
create temp table test_receipt(direction text not null, step_id text not null, version int not null,
  maneuver text not null, coordinate jsonb not null, primary key(direction,step_id));
insert into test_private values ('FORWARD','p2',7,'LEFT','[101.12,6.8]'),
  ('FORWARD','p3',7,'U_TURN','[101.139,6.8]'),('FORWARD','p4',7,'RIGHT','[101.16,6.8]'),
  ('REVERSE','p2',7,'RIGHT','[101.16,6.8]');
insert into test_receipt values ('FORWARD','p2',5,'LEFT','[101.12,6.8]'),
  ('FORWARD','p3',5,'U_TURN','[101.139,6.8]'),('REVERSE','p2',5,'RIGHT','[101.16,6.8]');

create function pg_temp.save_pair(p_direction text,p_step text,p_kind text,p_coordinate jsonb,
  p_private_version int,p_receipt_version int) returns void language plpgsql as $$
begin
  if current_setting('transaction_isolation') <> 'serializable' then raise exception 'transaction_scope'; end if;
  update test_private set version=version+1,maneuver=p_kind,coordinate=p_coordinate
   where direction=p_direction and step_id=p_step and version=p_private_version;
  if not found then raise exception 'private_conflict' using errcode='P0002'; end if;
  update test_receipt set version=version+1,maneuver=p_kind,coordinate=p_coordinate
   where direction=p_direction and step_id=p_step and version=p_receipt_version;
  if not found then raise exception 'receipt_conflict' using errcode='P0002'; end if;
end $$;

begin isolation level serializable;
select pg_temp.save_pair('FORWARD','p3','U_TURN','[101.14,6.80001]',7,5);
commit;

begin isolation level serializable;
do $$
begin
  if (select coordinate from test_private where direction='FORWARD' and step_id='p3') <> '[101.14,6.80001]'::jsonb
     or (select coordinate from test_receipt where direction='FORWARD' and step_id='p3') <> '[101.14,6.80001]'::jsonb
     or (select maneuver from test_receipt where direction='FORWARD' and step_id='p3') <> 'U_TURN'
     or (select version from test_private where direction='REVERSE' and step_id='p2') <> 7
     or (select version from test_receipt where direction='FORWARD' and step_id='p2') <> 5
     or exists (select 1 from test_receipt where step_id='p4')
  then raise exception 'successful single-point atomic save mismatched'; end if;
  begin
    perform pg_temp.save_pair('FORWARD','p3','U_TURN','[101.15,6.8]',8,5);
    raise exception 'expected receipt CAS failure';
  exception when no_data_found then
    if sqlerrm <> 'receipt_conflict' then raise; end if;
  end;
  if (select coordinate from test_private where direction='FORWARD' and step_id='p3') <> '[101.14,6.80001]'::jsonb
     or (select version from test_private where direction='FORWARD' and step_id='p3') <> 8
     or (select version from test_receipt where direction='FORWARD' and step_id='p3') <> 6
  then raise exception 'partial private write survived receipt failure'; end if;
end $$;
commit;
\echo Disposable PostgreSQL atomic pair and rollback checks passed.
