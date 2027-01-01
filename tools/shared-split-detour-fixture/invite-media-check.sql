-- Disposable CI only.
begin;
do $test$
declare
  digest text := repeat('a',64);
  v jsonb := '{"start":"6, 101","end":"7, 102","path":"6, 101\n7, 102"}';
  a text := encode(decode(repeat('01',16),'hex'),'base64');
  b text := encode(decode(repeat('02',16),'hex'),'base64');
  probe jsonb;
begin
  if has_function_privilege('anon','public.hdms_split_test_media_v2(text,text,text,integer,jsonb,text,text,text)','EXECUTE')
     or has_function_privilege('authenticated','public.hdms_split_test_media_v2(text,text,text,integer,jsonb,text,text,text)','EXECUTE')
     or has_table_privilege('service_role','hdms_split_test.media_invite','SELECT')
  then raise exception 'unexpected direct access'; end if;
  insert into hdms_split_test.media_invite values(true,decode(digest,'hex'),clock_timestamp()+interval '1 hour');
  if public.hdms_split_test_media_v2(digest,'access') <> '{"allowed":true}'::jsonb then raise exception 'grant unavailable'; end if;
  perform public.hdms_split_test_media_v2(digest,'save','forward',0,v,null,a,b);
  perform public.hdms_split_test_media_v2(digest,'save','reverse',0,v,null,b,a);
  perform public.hdms_split_test_media_v2(digest,'save','forward',1,v,null,'keep',null);
  if (public.hdms_split_test_media_v2(digest,'read','forward',2,null,'start')->>'image') is distinct from a
     or (public.hdms_split_test_media_v2(digest,'read','forward',2,null,'end')->>'image') is not null
     or (public.hdms_split_test_media_v2(digest,'read','reverse',1,null,'end')->>'image') is distinct from a
  then raise exception 'slot retention or direction wrong'; end if;
  begin
    perform public.hdms_split_test_media_v2(digest,'save','forward',1,v,null,b,b);
    raise exception 'stale accepted';
  exception when sqlstate 'PT409' then null; end;
  if (public.hdms_split_test_workspace_v1('display',null,null,null)->'forward') ?| array['image','media','revision']
  then raise exception 'private attributes exposed'; end if;
  perform public.hdms_split_test_workspace_v1('save','reverse',1,v);
  probe := public.hdms_split_test_media_v2(digest,'read','reverse',1,null,'end');
  if probe->>'image' is not null then raise exception 'outdated photo returned'; end if;
  update hdms_split_test.media_invite set expires_at=clock_timestamp()-interval '1 second';
  begin
    perform public.hdms_split_test_media_v2(digest,'access');
    raise exception 'expired accepted';
  exception when sqlstate 'PT403' then null; end;
end $test$;
rollback;
