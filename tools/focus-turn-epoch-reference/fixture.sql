-- DISPOSABLE FIXTURE. Synthetic temporary relations only; never a migration.
begin;
create temp sequence focus_epoch;
create temp table detour (
  id text primary key, active boolean not null, guidance text not null,
  association_epoch bigint not null default 0,
  epoch bigint not null default nextval('pg_temp.focus_epoch')
);
create temp table flood (
  id text primary key, active boolean not null,
  epoch bigint not null default nextval('pg_temp.focus_epoch')
);
create temp table event_link (
  detour_id text references detour, flood_id text references flood, usable boolean not null,
  epoch bigint not null default nextval('pg_temp.focus_epoch'),
  primary key(detour_id, flood_id)
);
create temp table receipt (
  detour_id text primary key references detour,
  version bigint not null, witness jsonb
);

create function pg_temp.advance_epoch() returns trigger language plpgsql as $$
begin
  if to_jsonb(new) - 'epoch' is distinct from to_jsonb(old) - 'epoch' then
    new.epoch := nextval('pg_temp.focus_epoch');
  else
    new.epoch := old.epoch;
  end if;
  return new;
end $$;
create trigger detour_epoch before update on detour for each row execute function pg_temp.advance_epoch();
create trigger flood_epoch before update on flood for each row execute function pg_temp.advance_epoch();
create trigger link_epoch before update on event_link for each row execute function pg_temp.advance_epoch();

-- Membership tombstone: current dependency rows alone cannot witness
-- absent -> added -> absent. Parent row updates commit with the association.
create function pg_temp.advance_membership_epoch() returns trigger language plpgsql as $membership$
declare old_parent text; new_parent text;
begin
  if tg_op <> 'INSERT' then old_parent := old.detour_id; end if;
  if tg_op <> 'DELETE' then new_parent := new.detour_id; end if;
  if tg_op = 'UPDATE' then
    if (old.detour_id,old.flood_id) is not distinct from (new.detour_id,new.flood_id) then return null; end if;
  end if;
  update pg_temp.detour set association_epoch=nextval('pg_temp.focus_epoch') where id in (old_parent,new_parent);
  return null;
end $membership$;
create trigger link_membership_epoch after insert or delete or update of detour_id,flood_id on event_link
for each row execute function pg_temp.advance_membership_epoch();

-- Call from a single statement or a repeatable-read transaction. Scope is one synthetic
-- route/direction. Keep every link, including inactive ones, in deterministic key order.
create function pg_temp.current_witness(route text) returns jsonb language sql stable as $$
  select case when d.active and (count(l.flood_id)=0 or bool_or(l.usable and f.active))
    then jsonb_build_array(d.epoch, coalesce(jsonb_agg(
      jsonb_build_array(l.flood_id, l.epoch, f.epoch) order by l.flood_id
    ) filter(where l.flood_id is not null), '[]'::jsonb))
    end
  from pg_temp.detour d
  left join pg_temp.event_link l on l.detour_id=d.id
  left join pg_temp.flood f on f.id=l.flood_id
  where d.id=route
  group by d.id
$$;

-- A first review expects 0; subsequent review compares both the selected live
-- witness and saved receipt version. A loss to concurrent source change may write
-- an older witness only, which never qualifies a subsequent snapshot for display.
create function pg_temp.review(route text, expected bigint, selected jsonb) returns boolean language sql as $$
  with qualified as (
    select route as route_id
    where selected is not null and pg_temp.current_witness(route)=selected
  ), inserted as (
    insert into pg_temp.receipt
    select route_id, 1, selected from qualified where expected=0
    on conflict do nothing returning 1
  ), updated as (
    update pg_temp.receipt r set version=r.version+1, witness=selected
    from qualified q where r.detour_id=q.route_id and r.version=expected and expected>0
    returning 1
  )
  select exists (select 1 from inserted union all select 1 from updated)
$$;
create function pg_temp.withdraw(route text, expected bigint) returns boolean language sql as $$
  with withdrawn as (
    update pg_temp.receipt set version=version+1,witness=null
    where detour_id=route and version=expected returning 1
  )
  select exists (select 1 from withdrawn)
$$;
create function pg_temp.readable(route text) returns boolean language sql stable as $$
  select coalesce((
    select witness=pg_temp.current_witness(route) from pg_temp.receipt where detour_id=route
  ),false)
$$;
create function pg_temp.expect(label text, actual boolean, intended boolean) returns void language plpgsql as $$
begin
  if actual is distinct from intended then
    raise exception '%: expected %, got %', label, intended, actual;
  end if;
end $$;

insert into detour(id, active, guidance) values ('A',true,'turn left'),('B',true,'unrelated');
insert into flood(id,active) values ('F',true);
insert into event_link(detour_id,flood_id,usable) values ('A','F',true);
select pg_temp.expect('A starts unreviewed', pg_temp.readable('A'),false);
select pg_temp.expect('initial A review', pg_temp.review('A',0,pg_temp.current_witness('A')),true);
select pg_temp.expect('initial B review', pg_temp.review('B',0,pg_temp.current_witness('B')),true);
select pg_temp.expect('active reviewed A visible', pg_temp.readable('A'),true);
update detour set guidance=guidance where id='A';
select pg_temp.expect('no-op does not revoke A', pg_temp.readable('A'),true);

create temp table prior as select pg_temp.current_witness('A') as witness;
update detour set guidance='turn right' where id='A';
select pg_temp.expect('changed guidance hidden', pg_temp.readable('A'),false);
update detour set guidance='turn left' where id='A';
select pg_temp.expect('restored guidance still hidden', pg_temp.readable('A'),false);
select pg_temp.expect('stale preview cannot review', pg_temp.review('A',1,(select witness from prior)),false);
select pg_temp.expect('explicit rereview', pg_temp.review('A',1,pg_temp.current_witness('A')),true);

update detour set active=false where id='A';
select pg_temp.expect('inactive route hidden', pg_temp.readable('A'),false);
update detour set active=true where id='A';
select pg_temp.expect('reactivated route still hidden', pg_temp.readable('A'),false);
select pg_temp.expect('explicit rereview of active route', pg_temp.review('A',2,pg_temp.current_witness('A')),true);

update flood set active=false where id='F';
select pg_temp.expect('inactive linked flood hides A', pg_temp.readable('A'),false);
update flood set active=true where id='F';
select pg_temp.expect('reactivated linked flood cannot restore receipt', pg_temp.readable('A'),false);
select pg_temp.expect('explicit rereview with active flood', pg_temp.review('A',3,pg_temp.current_witness('A')),true);

update event_link set usable=false where detour_id='A';
select pg_temp.expect('withdrawn association hides A', pg_temp.readable('A'),false);
update event_link set usable=true where detour_id='A';
select pg_temp.expect('restored association still hidden', pg_temp.readable('A'),false);
select pg_temp.expect('explicit rereview of restored link', pg_temp.review('A',4,pg_temp.current_witness('A')),true);
delete from event_link where detour_id='A';
insert into event_link(detour_id,flood_id,usable) values ('A','F',true);
select pg_temp.expect('replace same association still hidden', pg_temp.readable('A'),false);
select pg_temp.expect('unrelated active review stays visible', pg_temp.readable('B'),true);
select pg_temp.expect('stale receipt CAS rejected', pg_temp.review('A',4,pg_temp.current_witness('A')),false);
select pg_temp.expect('proper rereview before withdrawal', pg_temp.review('A',5,pg_temp.current_witness('A')),true);

update detour set active=false where id='A';
select pg_temp.expect('withdrawal permitted with inactive route', pg_temp.withdraw('A',6),true);
update detour set active=true where id='A';
select pg_temp.expect('withdrawal remains hidden', pg_temp.readable('A'),false);
select pg_temp.expect('old receipt cannot undo withdrawal', pg_temp.review('A',6,pg_temp.current_witness('A')),false);
select pg_temp.expect('unrelated route still visible after withdrawal', pg_temp.readable('B'),true);
insert into detour(id,active,guidance) values ('C',true,'formerly unlinked');
insert into flood(id,active) values ('X',false);
select pg_temp.expect('initial C standalone review',pg_temp.review('C',0,pg_temp.current_witness('C')),true);
select pg_temp.expect('initial unlinked C visible',pg_temp.readable('C'),true);
insert into event_link(detour_id,flood_id,usable) values ('C','X',true);
select pg_temp.expect('new link to inactive flood hides C',pg_temp.readable('C'),false);
delete from event_link where detour_id='C';
select pg_temp.expect('absence restored but C still hidden',pg_temp.readable('C'),false);
select pg_temp.expect('B unaffected by C membership edits',pg_temp.readable('B'),true);
rollback;
\echo Focus eligibility ABA fixture: 31 assertions passed
