-- Purpose-built synthetic fixture store. Never join operational data.
begin;
create schema hdms_closure_test;
revoke all on schema hdms_closure_test from public, anon, authenticated, service_role;
create table hdms_closure_test.rows (
  id uuid primary key default gen_random_uuid(),
  payload jsonb not null check (jsonb_typeof(payload) = 'object' and octet_length(payload::text) <= 8192),
  revision integer not null default 1,
  hidden boolean not null default false,
  created_at timestamptz not null default clock_timestamp()
);
create table hdms_closure_test.rate_limit (
  bucket timestamptz primary key,
  writes integer not null
);
alter table hdms_closure_test.rows enable row level security;
alter table hdms_closure_test.rate_limit enable row level security;
revoke all on hdms_closure_test.rows, hdms_closure_test.rate_limit from public, anon, authenticated, service_role;
create function public.hdms_closure_test_access_v1(p_op text,p_id uuid,p_revision integer,p_payload jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_slot timestamptz := date_bin(interval '15 minutes', clock_timestamp(),timestamptz '2026-01-01T00:00:00Z');
  v_count integer;
  v_rows jsonb;
begin
  if p_op is null or p_op not in ('list','save','hide','restore') or
     (p_op = 'save' and (p_payload is null or jsonb_typeof(p_payload)<>'object' or octet_length(p_payload::text)>8192))
     then raise exception 'invalid test command' using errcode='22023'; end if;
  if p_op <> 'list' then
    perform pg_advisory_xact_lock(40961205,2);
    delete from hdms_closure_test.rate_limit where bucket < v_slot - interval '1 hour';
    insert into hdms_closure_test.rate_limit as rate(bucket,writes) values(v_slot,1)
      on conflict(bucket) do update set writes=rate.writes+1 returning writes into v_count;
    if v_count > 60 then raise exception 'test capacity' using errcode='PT429'; end if;
    if p_op='save' and p_id is null and p_revision=0 then
      if (select count(*) from hdms_closure_test.rows) >= 100 then
        raise exception 'test capacity' using errcode='PT429';
      end if;
      insert into hdms_closure_test.rows(payload) values(p_payload);
    else
      update hdms_closure_test.rows
      set payload=case when p_op='save' then p_payload else payload end,
          hidden=(p_op='hide'),revision=revision+1
      where id=p_id and revision=p_revision and hidden=(p_op='restore');
      if not found then raise exception 'stale test command' using errcode='PT409'; end if;
    end if;
  end if;
  select coalesce(jsonb_agg(payload || jsonb_build_object('id',id,'revision',revision,'hidden',hidden)
    order by created_at,id),'[]'::jsonb) into v_rows from hdms_closure_test.rows;
  return v_rows;
end $$;
revoke all on function public.hdms_closure_test_access_v1(text,uuid,integer,jsonb) from public,anon,authenticated;
grant execute on function public.hdms_closure_test_access_v1(text,uuid,integer,jsonb) to service_role;
commit;
