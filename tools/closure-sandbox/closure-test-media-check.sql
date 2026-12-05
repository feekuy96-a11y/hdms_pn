begin;
do $scope$
begin
  if has_table_privilege('service_role','hdms_closure_test.photos','select,insert,update,delete')
    or has_function_privilege('anon','public.hdms_closure_test_media_v2(text,uuid,integer,jsonb,text,text,text)','execute')
    or has_function_privilege('authenticated','public.hdms_closure_test_media_v2(text,uuid,integer,jsonb,text,text,text)','execute')
  then raise exception 'unexpected photo permissions'; end if;
end $scope$;

set local role service_role;
do $check$
declare
  jpg text := '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAgGBgcGBQgHBwcJCQgKDBQNDAsLDBkSEw8UHRofHh0aHBwgJC4nICIsIxwcKDcpLDAxNDQ0Hyc5PTgyPC4zNDL/2wBDAQkJCQwLDBgNDRgyIRwhMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjIyMjL/wAARCAACAAIDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwDraKKK/KD7Q//Z';
  r uuid;
  v jsonb;
  p jsonb := '{"label":"fixture","note":"private details","a":{"position":[12,34],"area":"private area"},"b":{"position":[56,78]}}';
begin
  v := public.hdms_closure_test_media_v2('save',null,0,p,jpg,jpg,null);
  r := (v->0->>'id')::uuid;
  if v->0->>'_photo_a' <> 'true' or v->0->>'_photo_b' <> 'true' then raise exception 'two slots not written'; end if;
  v := public.hdms_closure_test_media_v2('map',null,0,null,null,null,null);
  if v->0 ? 'note' or v->0->'a' ? 'area' or v->0->'a'->'position' <> '[12,34]'::jsonb
    then raise exception 'map projection includes private fields'; end if;
  if decode(public.hdms_closure_test_media_v2('photo',r,1,null,null,null,'b')#>>'{}','base64') <> decode(jpg,'base64')
    then raise exception 'bytes not returned'; end if;
  perform public.hdms_closure_test_access_v1('save',r,1,p);
  if public.hdms_closure_test_media_v2('photo',r,1,null,null,null,'a') <> 'null'::jsonb
    or public.hdms_closure_test_media_v2('photo',r,2,null,null,null,'a') = 'null'::jsonb
    then raise exception 'legacy save did not preserve slot or revision guard'; end if;
  v := public.hdms_closure_test_media_v2('save',r,2,p,'',null,null);
  if v->0->>'_photo_a' <> 'false' or v->0->>'_photo_b' <> 'true' then raise exception 'incorrect selective removal'; end if;
  begin
    perform public.hdms_closure_test_media_v2('save',r,3,p,jpg,repeat('A',87388),null);
    raise exception 'invalid photo not rejected';
  exception when sqlstate '22023' then null; end;
  v := public.hdms_closure_test_media_v2('list',null,0,null,null,null,null);
  if v->0->>'revision' <> '3' or v->0->>'_photo_a' <> 'false' then raise exception 'partial mutation'; end if;
  begin
    perform public.hdms_closure_test_media_v2('save',r,2,p,jpg,null,null);
    raise exception 'stale write accepted';
  exception when sqlstate 'PT409' then null; end;
  v := public.hdms_closure_test_media_v2('hide',r,3,null,null,null,null);
  if v->0->>'_photo_b' <> 'false'
    or public.hdms_closure_test_media_v2('map',null,0,null,null,null,null) <> '[]'::jsonb
    or public.hdms_closure_test_media_v2('photo',r,4,null,null,null,'b') <> 'null'::jsonb
    then raise exception 'hidden photo escaped'; end if;
  v := public.hdms_closure_test_media_v2('restore',r,4,null,null,null,null);
  if v->0->>'revision' <> '5' or v->0->>'_photo_b' <> 'true' then raise exception 'restore lost photo'; end if;
end $check$;
rollback;
