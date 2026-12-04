-- Disposable fixtures only. No authentication or production grants.
create table doh_flood_routes (
  id varchar(50) primary key, is_active boolean not null, deleted_at timestamptz,
  direction_meta jsonb not null default '{}'::jsonb
);
create table doh_detour_routes (
  id varchar(50) primary key, is_active boolean not null, deleted_at timestamptz,
  flood_id_ref varchar(50), description text not null default 'step',
  direction_mode text not null default 'TWO_WAY',
  updated_at timestamptz not null default now()
);
-- Narrow shim for the underlying display aggregate. It models the relevant
-- deleted-row restriction only; the outer citizen wrapper below is exact.
create function doh_get_system_data_display_rpc() returns jsonb language sql stable as $$
  select jsonb_build_object(
    'floodRoutes',coalesce((select jsonb_agg(f) from doh_flood_routes f where f.deleted_at is null),'[]'),
    'detourRoutes',coalesce((select jsonb_agg(d) from doh_detour_routes d where d.deleted_at is null),'[]'),
    'timelineUpdates','[]'::jsonb)
$$;
-- EXACT MIGRATION DEFINITIONS INSTALLED HERE

create schema focus_fixture;
create sequence focus_fixture.epoch;
alter table doh_detour_routes add column fx_epoch bigint not null default nextval('focus_fixture.epoch');
alter table doh_flood_routes add column fx_epoch bigint not null default nextval('focus_fixture.epoch');
alter table doh_event_detour_links add column fx_epoch bigint not null default nextval('focus_fixture.epoch');
alter table doh_event_segments add column fx_epoch bigint not null default nextval('focus_fixture.epoch');
create table focus_fixture.membership (kind text,id text,epoch bigint not null,primary key(kind,id));
create table focus_fixture.receipt (detour_id text primary key,witness jsonb);

create function focus_fixture.bump() returns trigger language plpgsql as $$
begin
  if to_jsonb(new)-array['fx_epoch','updated_at'] is distinct from to_jsonb(old)-array['fx_epoch','updated_at'] then
    new.fx_epoch := nextval('focus_fixture.epoch');
  else
    new.fx_epoch := old.fx_epoch;
  end if;
  return new;
end $$;
create trigger fx_epoch before update on doh_detour_routes for each row execute function focus_fixture.bump();
create trigger fx_epoch before update on doh_flood_routes for each row execute function focus_fixture.bump();
create trigger fx_epoch before update on doh_event_detour_links for each row execute function focus_fixture.bump();
create trigger fx_epoch before update on doh_event_segments for each row execute function focus_fixture.bump();

-- Membership stamps survive departed children, including membership of the
-- segment in the event even if the detour's event link itself never changes.
create function focus_fixture.touch_parent() returns trigger language plpgsql as $$
declare before_row jsonb; after_row jsonb; parent text;
begin
  if tg_op <> 'INSERT' then before_row := to_jsonb(old); end if;
  if tg_op <> 'DELETE' then after_row := to_jsonb(new); end if;
  if tg_op = 'UPDATE' and before_row->tg_argv[0] is not distinct from after_row->tg_argv[0]
      and before_row->tg_argv[1] is not distinct from after_row->tg_argv[1] then return null; end if;
  for parent in select distinct id from (values (before_row->>tg_argv[0]),(after_row->>tg_argv[0])) a(id)
      where id is not null order by id loop
    insert into focus_fixture.membership values(tg_argv[0],parent,nextval('focus_fixture.epoch'))
    on conflict(kind,id) do update set epoch=nextval('focus_fixture.epoch');
  end loop;
  return null;
end $$;
create trigger fx_membership after insert or update or delete on doh_event_segments
  for each row execute function focus_fixture.touch_parent('event_id','flood_id');
create trigger fx_membership after insert or update or delete on doh_event_detour_links
  for each row execute function focus_fixture.touch_parent('detour_id','event_id');

create function focus_fixture.eligible(target text) returns boolean language sql stable as $$
  select exists (
    select 1 from jsonb_array_elements(public.doh_get_public_system_data_display_rpc()->'detourRoutes') item
    where item->>'id'=target
  )
$$;
create function focus_fixture.witness(target text) returns jsonb language sql stable as $$
  select jsonb_build_array(d.fx_epoch,lmem.epoch,f.id,f.fx_epoch,
    (select coalesce(jsonb_agg(jsonb_build_array(l.event_id,l.event_direction,l.fx_epoch,smem.epoch,
      (select coalesce(jsonb_agg(jsonb_build_array(s.flood_id,s.fx_epoch,sf.fx_epoch) order by s.flood_id),'[]')
       from doh_event_segments s join doh_flood_routes sf on sf.id=s.flood_id where s.event_id=l.event_id))
      order by l.event_id,l.event_direction),'[]')
    from doh_event_detour_links l
    left join focus_fixture.membership smem on smem.kind='event_id' and smem.id=l.event_id
    where l.detour_id=d.id))
  from doh_detour_routes d
  left join doh_flood_routes f on f.id=d.flood_id_ref
  left join focus_fixture.membership lmem on lmem.kind='detour_id' and lmem.id=d.id
  where d.id=target and focus_fixture.eligible(target)
$$;
create function focus_fixture.approve(target text) returns void language sql as $$
  insert into focus_fixture.receipt select target,w from focus_fixture.witness(target) w where w is not null
  on conflict(detour_id) do update set witness=excluded.witness
$$;
create function focus_fixture.visible(target text) returns boolean language sql stable as $$
  select coalesce((select r.witness=focus_fixture.witness(target) from focus_fixture.receipt r where r.detour_id=target),false)
$$;
create function focus_fixture.expect(label text, ok boolean) returns void language plpgsql as $$
begin
  if ok is distinct from true then raise exception 'Assertion failed: %', label; end if;
end $$;

insert into doh_flood_routes(id,is_active,direction_meta) values
 ('LF',true,'{"eventId":"EL"}'),('MF',true,'{"eventId":"EM"}'),('Dormant',false,'{"eventId":"EI"}');
insert into doh_detour_routes(id,is_active,flood_id_ref) values
 ('L',true,'LF'),('M',true,'Dormant'),('Independent',true,null);
insert into doh_event_detour_links(event_id,detour_id,event_direction,detour_direction,position,recommendation)
 values('EM','M','A_TO_B','FORWARD',1,'PENDING');
select focus_fixture.expect('native helper recognizes managed path despite inactive legacy target',
 focus_fixture.eligible('M') and public.doh_detour_has_active_event_link('M',true));
select focus_fixture.approve('L'),focus_fixture.approve('M'),focus_fixture.approve('Independent');
select focus_fixture.expect('explicit approvals are visible',focus_fixture.visible('L') and focus_fixture.visible('M'));

update doh_flood_routes set is_active=false where id='LF';
select focus_fixture.expect('actual legacy eligibility loses inactive flood',not focus_fixture.eligible('L') and not focus_fixture.visible('L'));
update doh_flood_routes set is_active=true where id='LF';
select focus_fixture.expect('legacy restoration does not resurrect receipt',focus_fixture.eligible('L') and not focus_fixture.visible('L'));
select focus_fixture.approve('L');

update doh_event_detour_links set recommendation='WITHDRAWN' where detour_id='M';
select focus_fixture.expect('actual M2M withdrawal with unusable legacy reference disappears',not focus_fixture.eligible('M'));
update doh_event_detour_links set recommendation='PENDING' where detour_id='M';
select focus_fixture.expect('M2M restoration still hides old approval',focus_fixture.eligible('M') and not focus_fixture.visible('M'));
select focus_fixture.approve('M');

update doh_flood_routes set direction_meta='{"eventId":"EO"}' where id='MF';
select focus_fixture.expect('actual segment trigger moved flood to different event',not focus_fixture.eligible('M'));
update doh_flood_routes set direction_meta='{"eventId":"EM"}' where id='MF';
select focus_fixture.expect('restored segment membership still hides old approval',focus_fixture.eligible('M') and not focus_fixture.visible('M'));
select focus_fixture.approve('M');

update doh_flood_routes set deleted_at=statement_timestamp() where id='LF';
select focus_fixture.expect('native soft-delete clears legacy FK, remains eligible as standalone, receipt still hidden',
 focus_fixture.eligible('L') and not focus_fixture.visible('L') and (select flood_id_ref is null from doh_detour_routes where id='L'));
update doh_flood_routes set deleted_at=null where id='LF';
select focus_fixture.expect('native restore recreates segment but does not reattach legacy FK',
 (select event_id='EL' from doh_event_segments where flood_id='LF') and not focus_fixture.visible('L'));
select focus_fixture.expect('unchanged unrelated review still current',focus_fixture.visible('Independent'));
\echo Actual checkout eligibility/soft-delete graph fixture: 11 checks passed.

-- Reference-only cutover/no-history-inference fixture. Stamps for empty parents
-- are explicit; a missing or incomplete stamp set cannot be treated as epoch 0.
create table focus_fixture.coverage (detour_id text primary key,generation bigint not null);
insert into focus_fixture.coverage select id,nextval('focus_fixture.epoch') from doh_detour_routes;
insert into focus_fixture.membership
 select 'detour_id',id,nextval('focus_fixture.epoch') from doh_detour_routes
 on conflict(kind,id) do nothing;
