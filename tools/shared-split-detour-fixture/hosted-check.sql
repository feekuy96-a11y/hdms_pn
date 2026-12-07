-- Run against a disposable database only.
begin;
do $test$
declare
  path jsonb := '{"start":"6.8, 101.4","end":"6.9, 101.5","path":"6.8, 101.4\n6.9, 101.5","routeNote":"internal"}';
  out jsonb;
  before_edit jsonb;
  i integer;
begin
  if has_schema_privilege('anon','hdms_split_test','USAGE')
    or has_table_privilege('service_role','hdms_split_test.directions','UPDATE')
    or has_function_privilege('anon','public.hdms_split_test_workspace_v1(text,text,integer,jsonb)','EXECUTE')
    or has_function_privilege('authenticated','public.hdms_split_test_workspace_v1(text,text,integer,jsonb)','EXECUTE')
    or not has_function_privilege('service_role','public.hdms_split_test_workspace_v1(text,text,integer,jsonb)','EXECUTE')
    then raise exception 'unsafe data access'; end if;
  if public.hdms_split_test_workspace_v1('edit',null,null,null) <> '{}' then raise exception 'not empty'; end if;
  perform public.hdms_split_test_workspace_v1('save','forward',0,
    path || '{"guidance":"ขาไปเดิม","turns":[{"point":"6.85, 101.45","kind":"left"}]}');
  perform public.hdms_split_test_workspace_v1('save','reverse',0,
    path || '{"guidance":"ขากลับเดิม","turns":[{"point":"6.84, 101.44","kind":"uturn"}]}');
  before_edit := public.hdms_split_test_workspace_v1('edit',null,null,null);
  perform public.hdms_split_test_workspace_v1('save','forward',1,
    (before_edit#>'{forward,value}') || '{"guidance":"ขาไปที่เจ้าหน้าที่แก้"}');
  begin
    perform public.hdms_split_test_workspace_v1('save','forward',1,path);
    raise exception 'stale writer succeeded';
  exception when sqlstate 'PT409' then null; end;
  out := public.hdms_split_test_workspace_v1('edit',null,null,null);
  if (out#>>'{forward,revision}')::int is distinct from 2 or (out#>>'{reverse,revision}')::int is distinct from 1
    or (out->'reverse') is distinct from (before_edit->'reverse') then raise exception 'cross-direction overwrite'; end if;
  if out#>>'{forward,value,guidance}' is distinct from 'ขาไปที่เจ้าหน้าที่แก้'
    or ((out#>'{forward,value}') - 'guidance') is distinct from ((before_edit#>'{forward,value}') - 'guidance')
    then raise exception 'guidance update changed other saved fields'; end if;
  out := public.hdms_split_test_workspace_v1('display',null,null,null);
  if out#>>'{forward,path}' is null or (out->'forward') ?| array['routeNote','revision','guidance','value']
    then raise exception 'display projection leaks'; end if;
  if out#>>'{forward,turns,0,kind}' is distinct from 'left'
    or out#>>'{reverse,turns,0,kind}' is distinct from 'uturn'
    then raise exception 'turn lost or crossed direction'; end if;
  perform public.hdms_split_test_workspace_v1('save','forward',2,path || '{"turns":[]}');
  out := public.hdms_split_test_workspace_v1('display',null,null,null);
  if out#>'{forward,turns}' is distinct from '[]'::jsonb or out#>>'{reverse,turns,0,kind}' is distinct from 'uturn'
    then raise exception 'delete crossed direction'; end if;
  for i in 3..13 loop
    perform public.hdms_split_test_workspace_v1('save','forward',i,path);
  end loop;
  begin
    perform public.hdms_split_test_workspace_v1('save','forward',14,path);
    raise exception 'rate cap not enforced';
  exception when sqlstate 'PT429' then null; end;
  out := public.hdms_split_test_workspace_v1('edit',null,null,null);
  if (out#>>'{forward,revision}')::int is distinct from 14 then raise exception 'rate limit did not roll back'; end if;
end $test$;
rollback;
