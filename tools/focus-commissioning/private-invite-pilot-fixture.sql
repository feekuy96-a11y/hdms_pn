-- Synthetic data and exact approved pilot identifier; never run on production.
insert into public.doh_detour_routes(id,direction_mode,geometry_revision,is_active)
values ('D-aa337c1d-536d-47ba-867a-292151263d2e','TWO_WAY',3,true);
insert into hdms_focus_invite.grant_entry(secret_hash,route_id,direction,expires_at)
values (repeat('a',64),'D-aa337c1d-536d-47ba-867a-292151263d2e','FORWARD',clock_timestamp()+interval '10 minutes');
alter role hdms_focus_invite_runtime login;
begin isolation level serializable;
set local role hdms_focus_invite_runtime;
do $test$
begin
  if hdms_focus_invite.checkpoint('route',repeat('a',64),'D-aa337c1d-536d-47ba-867a-292151263d2e','FORWARD',0,null)->>'geometry_revision' is distinct from '3'
    or hdms_focus_invite.checkpoint('slot',repeat('a',64),'D-aa337c1d-536d-47ba-867a-292151263d2e','REVERSE',0,null) is not null
    or hdms_focus_invite.checkpoint('access',repeat('a',64),'fixture-b','FORWARD',0,null) is not null
    or hdms_focus_invite.checkpoint('save',repeat('a',64),'D-aa337c1d-536d-47ba-867a-292151263d2e','FORWARD',0,'{"fixture":true}')->>'version' is distinct from '1'
  then raise exception 'pilot scope or private save failed'; end if;
end
$test$;
commit;
-- Simulate an operational revision change in the disposable DB, not via the runtime.
update public.doh_detour_routes set geometry_revision=4 where id='D-aa337c1d-536d-47ba-867a-292151263d2e';
begin isolation level serializable;
set local role hdms_focus_invite_runtime;
do $test$
begin
  if hdms_focus_invite.checkpoint('access',repeat('a',64),'D-aa337c1d-536d-47ba-867a-292151263d2e','FORWARD',0,null) is not null
    or hdms_focus_invite.checkpoint('save',repeat('a',64),'D-aa337c1d-536d-47ba-867a-292151263d2e','FORWARD',1,'{"fixture":false}') is not null
  then raise exception 'pilot still accepted a replaced geometry revision'; end if;
end
$test$;
commit;
do $test$
begin
  if (select count(*)=1 and bool_and(slot_version=1 and saved->>'fixture'='true') from hdms_focus_private.slot)
      is distinct from true
    or to_regclass('hdms_focus_private.owner_scope') is not null
    or to_regrole('hdms_focus_private_runtime') is not null
  then raise exception 'pilot altered extra state or installed the native path'; end if;
end
$test$;
select 'Focus invite: independent exact pilot save and stale-scope denial PASS';
