-- Disposable only. Existing production schemas are not consulted or modified.
create schema reviewed_turns_qa;
revoke all on schema reviewed_turns_qa from public, anon, authenticated;
create role hdms_turn_review_fixture nologin noinherit;
-- Supabase local postgres is not a superuser: allow SET ROLE only in this isolated fixture.
grant hdms_turn_review_fixture to postgres with set true;
grant usage on schema reviewed_turns_qa to hdms_turn_review_fixture;
create table reviewed_turns_qa.receipts(
  route_id text not null check(route_id ~ '^[a-zA-Z0-9_-]{1,64}$'),
  direction text not null check(direction in ('FORWARD','REVERSE')),
  version bigint not null check(version > 0),
  receipt jsonb,
  primary key(route_id,direction),
  check (receipt is null or ((jsonb_typeof(receipt)='object' and receipt->>'status'='REVIEWED'
      and receipt->>'routeId'=route_id and receipt->>'direction'=direction) is true))
);
alter table reviewed_turns_qa.receipts enable row level security;
revoke all on reviewed_turns_qa.receipts from public, anon, authenticated;
grant select, insert, update on reviewed_turns_qa.receipts to hdms_turn_review_fixture;
create policy fixture_read on reviewed_turns_qa.receipts for select to hdms_turn_review_fixture using (true);
create policy fixture_insert on reviewed_turns_qa.receipts for insert to hdms_turn_review_fixture with check (true);
create policy fixture_update on reviewed_turns_qa.receipts for update to hdms_turn_review_fixture using (true) with check(true);

create function reviewed_turns_qa.compare_save(p_id text,p_direction text,p_expected bigint,p_receipt jsonb)
returns jsonb language plpgsql security invoker set search_path = pg_catalog
as $$
declare r reviewed_turns_qa.receipts%rowtype;
begin
  if p_expected = 0 then
    insert into reviewed_turns_qa.receipts(route_id,direction,version,receipt) values (p_id,p_direction,1,p_receipt)
    on conflict(route_id,direction) do nothing returning * into r;
  else
    update reviewed_turns_qa.receipts set version=version+1, receipt=p_receipt
      where route_id=p_id and direction=p_direction and version=p_expected returning * into r;
  end if;
  if not found then return null; end if;
  return jsonb_build_object('version',r.version,'receipt',r.receipt);
end;
$$;
revoke all on function reviewed_turns_qa.compare_save(text,text,bigint,jsonb) from public, anon, authenticated;
grant execute on function reviewed_turns_qa.compare_save(text,text,bigint,jsonb) to hdms_turn_review_fixture;
