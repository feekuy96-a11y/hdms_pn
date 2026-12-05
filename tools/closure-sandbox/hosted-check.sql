begin;
do $assert$
begin
  if has_function_privilege('anon','public.hdms_closure_test_access_v1(text,uuid,integer,jsonb)','execute')
    or has_function_privilege('authenticated','public.hdms_closure_test_access_v1(text,uuid,integer,jsonb)','execute')
    or has_table_privilege('service_role','hdms_closure_test.rows','select,insert,update,delete')
    then raise exception 'sandbox permissions wider than expected'; end if;
end $assert$;
set local role service_role;
do $check$
declare
  v jsonb;
  r uuid;
begin
  v := public.hdms_closure_test_access_v1('list',null,0,null);
  if v <> '[]'::jsonb then raise exception 'not empty by default'; end if;
  v := public.hdms_closure_test_access_v1('save',null,0,'{"label":"synthetic","a":{"position":[12,34]},"b":{"position":[56,78]}}');
  r := (v->0->>'id')::uuid;
  if v->0->'a'->'position' <> '[12,34]'::jsonb then raise exception 'position changed'; end if;
  v := public.hdms_closure_test_access_v1('hide',r,1,null);
  if (v->0->>'hidden') <> 'true' then raise exception 'hide failed'; end if;
  begin
    perform public.hdms_closure_test_access_v1('save',r,1,'{"label":"stale"}');
    raise exception 'overwrote stale data';
  exception when sqlstate 'PT409' then null; end;
  v := public.hdms_closure_test_access_v1('restore',r,2,null);
  if (v->0->>'hidden') <> 'false' or v->0->'b'->'position' <> '[56,78]'::jsonb
    then raise exception 'restore did not preserve geometry'; end if;
end $check$;
rollback;
