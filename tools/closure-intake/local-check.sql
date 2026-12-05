-- Disposable PostgreSQL only. Run after the migration with Supabase role names.
begin;
do $$
begin
  if has_function_privilege('anon', 'public.hdms_submit_closure_intake_v1(text,text,integer,jsonb)', 'execute') or
     has_function_privilege('authenticated', 'public.hdms_submit_closure_intake_v1(text,text,integer,jsonb)', 'execute') or
     has_table_privilege('service_role', 'hdms_closure_intake.entries', 'select,insert,update,delete') then
    raise exception 'unexpected exposure';
  end if;
end $$;

set local role service_role;
select public.hdms_submit_closure_intake_v1('create', repeat('a',64), 0, '{"synthetic":"first"}');
select public.hdms_submit_closure_intake_v1('create', repeat('a',64), 0, '{"synthetic":"first"}');
select public.hdms_submit_closure_intake_v1('create', repeat('c',64), 0, '{"synthetic":"other"}');
do $$
begin
  begin
    perform public.hdms_submit_closure_intake_v1('update', repeat('b',64), 1, '{"synthetic":"denied"}');
    raise exception 'wrong capability updated a record';
  exception when sqlstate 'PT409' then null;
  end;
  begin
    perform public.hdms_submit_closure_intake_v1('delete', repeat('b',64), 1, null);
    raise exception 'wrong capability removed a record';
  exception when sqlstate 'PT409' then null;
  end;
end $$;
select public.hdms_submit_closure_intake_v1('update', repeat('a',64), 1, '{"synthetic":"edit"}');
select public.hdms_submit_closure_intake_v1('update', repeat('a',64), 1, '{"synthetic":"edit"}');
do $$
begin
  begin
    perform public.hdms_submit_closure_intake_v1('delete', repeat('a',64), 1, null);
    raise exception 'stale revision removed a record';
  exception when sqlstate 'PT409' then null;
  end;
end $$;
select public.hdms_submit_closure_intake_v1('delete', repeat('a',64), 2, null);
select public.hdms_submit_closure_intake_v1('delete', repeat('a',64), 2, null);
do $restore_check$
begin
  begin
    perform public.hdms_submit_closure_intake_v1('restore', repeat('b',64), 3, null);
    raise exception 'wrong capability restored a record';
  exception when sqlstate 'PT409' then null;
  end;
  begin
    perform public.hdms_submit_closure_intake_v1('restore', repeat('a',64), 2, null);
    raise exception 'stale revision restored a record';
  exception when sqlstate 'PT409' then null;
  end;
end $restore_check$;
select public.hdms_submit_closure_intake_v1('restore', repeat('a',64), 3, null);
select public.hdms_submit_closure_intake_v1('restore', repeat('a',64), 3, null);
reset role;
do $$
begin
  if (select count(*) from hdms_closure_intake.entries) <> 2 or
     not exists (select 1 from hdms_closure_intake.entries where capability_hash = repeat('a',64) and revision = 4
       and removed_at is null and report = '{"synthetic":"edit"}'::jsonb) or
     not exists (select 1 from hdms_closure_intake.entries where capability_hash = repeat('c',64) and revision = 1
       and removed_at is null and report = '{"synthetic":"other"}') then
    raise exception 'unexpected private queue state';
  end if;
end $$;
rollback;
