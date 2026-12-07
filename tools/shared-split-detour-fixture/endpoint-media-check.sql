-- Disposable test only: this is not a production migration or a media endpoint.
begin;
create table hdms_split_test.endpoint_media (
  direction text primary key references hdms_split_test.directions(direction),
  revision integer not null check (revision > 0),
  start_bytes bytea check (octet_length(start_bytes) between 16 and 65536),
  end_bytes bytea check (octet_length(end_bytes) between 16 and 65536)
);
alter table hdms_split_test.endpoint_media enable row level security;
revoke all on hdms_split_test.endpoint_media from public, anon, authenticated, service_role;

create function hdms_split_test.save_with_endpoint_media(
  direction text, expected integer, payload jsonb, start_bytes bytea, end_bytes bytea
) returns jsonb language plpgsql set search_path = '' as $fn$
declare receipt jsonb;
begin
  -- The caller will supply re-encoded images; this proof checks only storage size and atomicity.
  receipt := public.hdms_split_test_workspace_v1('save',$1,$2,$3);
  insert into hdms_split_test.endpoint_media as m
    values ($1,(receipt->>'revision')::integer,$4,$5)
  on conflict on constraint endpoint_media_pkey do update
    set revision=excluded.revision,start_bytes=excluded.start_bytes,end_bytes=excluded.end_bytes;
  return receipt;
end $fn$;
revoke all on function hdms_split_test.save_with_endpoint_media(text,integer,jsonb,bytea,bytea)
  from public, anon, authenticated, service_role;

-- Reading only the current route revision must never return images for replaced pins.
create view hdms_split_test.current_endpoint_media with (security_invoker=true) as
  select m.* from hdms_split_test.endpoint_media m join hdms_split_test.directions d
    using (direction,revision);
revoke all on hdms_split_test.current_endpoint_media from public, anon, authenticated, service_role;

do $test$
declare
  sample jsonb := '{"start":"6.8, 101.4","end":"6.9, 101.5","path":"6.8, 101.4\\n6.9, 101.5"}';
  a bytea := decode(repeat('11',16),'hex');
  b bytea := decode(repeat('22',16),'hex');
  c bytea := decode(repeat('33',16),'hex');
  d bytea := decode(repeat('44',16),'hex');
begin
  if has_table_privilege('anon','hdms_split_test.current_endpoint_media','SELECT')
     or has_table_privilege('authenticated','hdms_split_test.endpoint_media','SELECT')
     or has_function_privilege('service_role',
       'hdms_split_test.save_with_endpoint_media(text,integer,jsonb,bytea,bytea)','EXECUTE')
  then raise exception 'unexpected access to lab photo storage'; end if;

  perform public.hdms_split_test_workspace_v1('save','forward',0,sample);
  if exists (select from hdms_split_test.current_endpoint_media) then
    raise exception 'legacy save should not fabricate photos';
  end if;
  perform hdms_split_test.save_with_endpoint_media('forward',1,sample,a,b);
  perform hdms_split_test.save_with_endpoint_media('reverse',0,sample,c,d);
  if not exists (select from hdms_split_test.current_endpoint_media
       where direction='forward' and revision=2 and start_bytes=a and end_bytes=b)
     or not exists (select from hdms_split_test.current_endpoint_media
       where direction='reverse' and revision=1 and start_bytes=c and end_bytes=d)
  then raise exception 'wrong image slot or direction'; end if;

  begin
    perform hdms_split_test.save_with_endpoint_media('forward',1,sample,c,d);
    raise exception 'stale save accepted';
  exception when sqlstate 'PT409' then null; end;
  begin
    perform hdms_split_test.save_with_endpoint_media('forward',2,sample,a,decode(repeat('55',65537),'hex'));
    raise exception 'oversized image accepted';
  exception when check_violation then null; end;
  if not exists (select from hdms_split_test.current_endpoint_media
       where direction='forward' and revision=2 and start_bytes=a and end_bytes=b)
  then raise exception 'failed image operation changed current record'; end if;

  perform hdms_split_test.save_with_endpoint_media('forward',2,sample,null,b);
  if not exists (select from hdms_split_test.current_endpoint_media
       where direction='forward' and revision=3 and start_bytes is null and end_bytes=b)
     or not exists (select from hdms_split_test.current_endpoint_media
       where direction='reverse' and revision=1 and start_bytes=c and end_bytes=d)
  then raise exception 'deleting one slot modified another'; end if;
  perform public.hdms_split_test_workspace_v1('save','forward',3,sample);
  if exists (select from hdms_split_test.current_endpoint_media where direction='forward')
     or not exists (select from hdms_split_test.current_endpoint_media where direction='reverse')
  then raise exception 'old photo revision remained visible'; end if;
  if (public.hdms_split_test_workspace_v1('display',null,null,null)->'reverse')
       ?| array['start_bytes','end_bytes','revision','media']
  then raise exception 'photo metadata leaked into existing display response'; end if;
end $test$;
rollback;
