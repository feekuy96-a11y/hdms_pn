-- Separate quarantine; no exposed read, release action, or feed sync.
begin;
create schema hdms_closure_intake;
revoke all on schema hdms_closure_intake from public, anon, authenticated, service_role;
create table hdms_closure_intake.entries (
  capability_hash text primary key check (capability_hash ~ '^[a-f0-9]{64}$'),
  revision integer not null default 1 check (revision between 1 and 1001),
  last_op text not null default 'create' check (last_op in ('create','update','delete','restore')),
  received_at timestamptz not null default clock_timestamp(),
  removed_at timestamptz,
  report jsonb not null check (jsonb_typeof(report) = 'object' and octet_length(report::text) <= 8192)
);
alter table hdms_closure_intake.entries enable row level security;
revoke all on hdms_closure_intake.entries from public, anon, authenticated, service_role;

create function public.hdms_submit_closure_intake_v1(
  p_operation text, p_capability_hash text, p_revision integer, p_report jsonb
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_operation is null or p_operation not in ('create', 'update', 'delete', 'restore') or
     p_capability_hash is null or p_capability_hash !~ '^[a-f0-9]{64}$' or p_revision is null or
     (p_operation = 'create' and p_revision <> 0) or
     (p_operation <> 'create' and p_revision not between 1 and 1000) or
     (p_operation in ('delete', 'restore') and p_report is not null) or
     (p_operation in ('create', 'update') and (p_report is null or jsonb_typeof(p_report) <> 'object' or octet_length(p_report::text) > 8192)) then
    raise exception 'invalid closure intake' using errcode = '22023';
  end if;

  if p_operation = 'create' then
    -- Serialize only queue capacity and create retries, not unrelated HDMS writes.
    perform pg_advisory_xact_lock(40961205, 1);
    if exists (select 1 from hdms_closure_intake.entries where capability_hash = p_capability_hash
      and revision = 1 and removed_at is null and report = p_report) then return; end if;
    if exists (select 1 from hdms_closure_intake.entries where capability_hash = p_capability_hash) then
      raise exception 'closure intake conflict' using errcode = 'PT409';
    end if;
    if (select count(*) from hdms_closure_intake.entries) >= 1000 or
       (select count(*) from hdms_closure_intake.entries where received_at >= clock_timestamp() - interval '15 minutes') >= 30 then
      raise exception 'closure intake capacity' using errcode = 'PT429';
    end if;
    insert into hdms_closure_intake.entries (capability_hash, report) values (p_capability_hash, p_report);
  elsif p_operation = 'update' then
    update hdms_closure_intake.entries set report = p_report, revision = revision + 1, last_op = 'update'
      where capability_hash = p_capability_hash and revision = p_revision and removed_at is null;
    if not found and not exists (select 1 from hdms_closure_intake.entries where capability_hash = p_capability_hash
      and revision = p_revision + 1 and last_op = 'update' and removed_at is null and report = p_report) then
      raise exception 'closure intake conflict' using errcode = 'PT409';
    end if;
  elsif p_operation = 'delete' then
    update hdms_closure_intake.entries set removed_at = clock_timestamp(), revision = revision + 1, last_op = 'delete'
      where capability_hash = p_capability_hash and revision = p_revision and removed_at is null;
    if not found and not exists (select 1 from hdms_closure_intake.entries where capability_hash = p_capability_hash
      and revision = p_revision + 1 and last_op = 'delete' and removed_at is not null) then
      raise exception 'closure intake conflict' using errcode = 'PT409';
    end if;
  else
    update hdms_closure_intake.entries set removed_at = null, revision = revision + 1, last_op = 'restore'
      where capability_hash = p_capability_hash and revision = p_revision and removed_at is not null;
    if not found and not exists (select 1 from hdms_closure_intake.entries where capability_hash = p_capability_hash
      and revision = p_revision + 1 and last_op = 'restore' and removed_at is null) then
      raise exception 'closure intake conflict' using errcode = 'PT409';
    end if;
  end if;
end;
$$;
revoke all on function public.hdms_submit_closure_intake_v1(text, text, integer, jsonb) from public, anon, authenticated;
grant execute on function public.hdms_submit_closure_intake_v1(text, text, integer, jsonb) to service_role;
commit;
