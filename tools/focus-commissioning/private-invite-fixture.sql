-- No fixture is pointed at the operational database.
insert into hdms_focus_invite.grant_entry(secret_hash,route_id,direction,issued_at,expires_at,revoked_at) values
  (repeat('a',64),'fixture-b','FORWARD',clock_timestamp()-interval '5 minutes',clock_timestamp()+interval '5 minutes',null),
  (repeat('b',64),'fixture-b','FORWARD',clock_timestamp()-interval '5 minutes',clock_timestamp()-interval '1 minute',null),
  (repeat('c',64),'fixture-b','FORWARD',clock_timestamp()-interval '5 minutes',clock_timestamp()+interval '5 minutes',clock_timestamp());

begin isolation level repeatable read read only;
set local role hdms_focus_invite_runtime;
do $test$
begin
  if has_schema_privilege(current_user,'hdms_focus_private','USAGE')
    or has_table_privilege(current_user,'hdms_focus_invite.grant_entry','SELECT')
    or has_table_privilege(current_user,'public.doh_detour_routes','UPDATE')
    or has_function_privilege('anon','hdms_focus_invite.checkpoint(text,text,text,text,bigint,jsonb)','EXECUTE')
    or has_function_privilege('authenticated','hdms_focus_invite.checkpoint(text,text,text,text,bigint,jsonb)','EXECUTE')
    or has_function_privilege('service_role','hdms_focus_invite.checkpoint(text,text,text,text,bigint,jsonb)','EXECUTE')
  then raise exception 'runtime grants outside invitation scope'; end if;
  if hdms_focus_invite.checkpoint('route',repeat('a',64),'fixture-b','FORWARD',0,null)->>'id' is distinct from 'fixture-b'
    or hdms_focus_invite.checkpoint('slot',repeat('a',64),'fixture-b','FORWARD',0,null)->>'version' is distinct from '0'
    or hdms_focus_invite.checkpoint('route',repeat('a',64),'fixture-b','REVERSE',0,null) is not null
    or hdms_focus_invite.checkpoint('route',repeat('a',64),'fixture-a','FORWARD',0,null) is not null
    or hdms_focus_invite.checkpoint('slot',repeat('b',64),'fixture-b','FORWARD',0,null) is not null
    or hdms_focus_invite.checkpoint('slot',repeat('c',64),'fixture-b','FORWARD',0,null) is not null
    or hdms_focus_invite.checkpoint('save',repeat('a',64),'fixture-b','FORWARD',0,'{}') is not null
  then raise exception 'wrong scope, expiry or read-only mode allowed'; end if;
end
$test$;
commit;

begin isolation level serializable;
set local role hdms_focus_invite_runtime;
do $test$
begin
  if hdms_focus_invite.checkpoint('save',repeat('a',64),'fixture-b','REVERSE',0,'{}') is not null
    or hdms_focus_invite.checkpoint('save',repeat('b',64),'fixture-b','FORWARD',0,'{}') is not null
    or hdms_focus_invite.checkpoint('save',repeat('c',64),'fixture-b','FORWARD',0,'{}') is not null
  then raise exception 'wrong scope, expiry or revoked save allowed'; end if;
  if hdms_focus_invite.checkpoint('save',repeat('a',64),'fixture-b','FORWARD',0,'{"fixture":1}')->>'version' is distinct from '1'
    or hdms_focus_invite.checkpoint('save',repeat('a',64),'fixture-b','FORWARD',0,'{"fixture":9}') is not null
    or hdms_focus_invite.checkpoint('save',repeat('a',64),'fixture-b','FORWARD',1,'{"fixture":2}')->>'version' is distinct from '2'
  then raise exception 'scoped save or revision CAS failed'; end if;
end
$test$;
commit;

do $test$
begin
  if (select count(*) from hdms_focus_private.slot)<>1
    or (select saved->>'fixture' from hdms_focus_private.slot where route_id='fixture-b' and direction='FORWARD') is distinct from '2'
    or (select geometry_revision from public.doh_detour_routes where id='fixture-b') <> 1
    or to_regnamespace('hdms_focus_direct') is not null
  then raise exception 'unexpected write outside invited private slot'; end if;
end
$test$;
select 'Focus invite: scoped runtime, expiry, revocation and revision CAS PASS';
