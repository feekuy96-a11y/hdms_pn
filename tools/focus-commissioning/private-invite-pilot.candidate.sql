-- Candidate for the single approved private pilot; do not apply before exact isolated QA and rollout gates.
-- Atomic installation only: no credentials, grant rows, publication, canonical data writes, or native operator changes.
begin;
set local lock_timeout = '1s';
set local statement_timeout = '5s';
do $precheck$
begin
  if (select count(*) from pg_class where oid in
      (to_regclass('public.doh_detour_routes'),to_regclass('public.doh_flood_routes'))
      and relrowsecurity) <> 2 then
    raise exception 'expected operational RLS shape is missing';
  end if;
end
$precheck$;
create schema hdms_focus_private;
create schema hdms_focus_invite;
revoke all on schema hdms_focus_private from public, anon, authenticated, service_role;
create role hdms_focus_invite_definer nologin noinherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
create table hdms_focus_private.slot (
  route_id text not null check (route_id='D-aa337c1d-536d-47ba-867a-292151263d2e'),
  direction text not null check (direction='FORWARD'),
  slot_version bigint not null check (slot_version between 1 and 9007199254740991),
  saved jsonb not null check (jsonb_typeof(saved)='object'),
  primary key(route_id,direction)
);
revoke all on hdms_focus_private.slot from public, anon, authenticated, service_role;
alter table hdms_focus_private.slot enable row level security;
alter table hdms_focus_private.slot force row level security;
create role hdms_focus_invite_runtime nologin noinherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
revoke all on schema hdms_focus_invite from public, anon, authenticated, service_role;
grant usage on schema hdms_focus_invite to hdms_focus_invite_runtime;

create table hdms_focus_invite.grant_entry (
  secret_hash text primary key check (secret_hash ~ '^[0-9a-f]{64}$'),
  route_id text not null check (route_id='D-aa337c1d-536d-47ba-867a-292151263d2e'),
  direction text not null check (direction='FORWARD'),
  issued_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  check (expires_at > issued_at and expires_at <= issued_at + interval '24 hours')
);
alter table hdms_focus_invite.grant_entry enable row level security;
revoke all on all tables in schema hdms_focus_invite from public, anon, authenticated, service_role, hdms_focus_invite_runtime;

-- Not a browser-facing RPC. The dedicated runtime has EXECUTE only here.
-- Never accepts an actor ID; authorization is the exact grant, not a simulated user.
create function hdms_focus_invite.checkpoint(
  p_op text,p_hash text,p_route text,p_direction text,p_version bigint,p_saved jsonb
) returns jsonb language plpgsql volatile security definer set search_path = pg_catalog, pg_temp
as $$
declare
  grant_record hdms_focus_invite.grant_entry%rowtype;
  route_payload jsonb;
  next_version bigint;
begin
  if p_op is null or p_op not in ('access','route','slot','save') then return null; end if;
  if p_op='save' then
    if current_setting('transaction_isolation') <> 'serializable' or
      current_setting('transaction_read_only') <> 'off' or p_version is null or
      p_version not between 0 and 9007199254740990 or p_saved is null or
      jsonb_typeof(p_saved)<>'object' or octet_length(p_saved::text)>65536
    then return null; end if;
    select g.* into grant_record from hdms_focus_invite.grant_entry g
      where g.secret_hash=p_hash and g.route_id=p_route and g.direction=p_direction for share;
  else
    select g.* into grant_record from hdms_focus_invite.grant_entry g
      where g.secret_hash=p_hash and g.route_id=p_route and g.direction=p_direction;
  end if;
  if not found or grant_record.revoked_at is not null or grant_record.expires_at <= clock_timestamp()
  then return null; end if;

  -- Same eligible-route contract as the private native operator path.
  select jsonb_build_object('id',d.id::text, 'direction_mode',d.direction_mode::text,
    'geometry_revision',d.geometry_revision::text, 'description',d.description,
    'is_active',d.is_active, 'deleted_at',d.deleted_at,
    'explicit_line', case when p_direction='FORWARD' then d.coordinates_json else d.reverse_coordinates_json end)
  into route_payload from public.doh_detour_routes d
  where d.id=p_route and d.is_active and d.deleted_at is null
    and ((p_direction='FORWARD' and d.direction_mode in ('TWO_WAY','FORWARD_ONLY')) or
         (p_direction='REVERSE' and d.direction_mode in ('TWO_WAY','REVERSE_ONLY')))
    and (public.doh_detour_has_active_event_link(d.id,true) or nullif(d.flood_id_ref,'') is null
         or exists (select 1 from public.doh_flood_routes f
                    where f.id=d.flood_id_ref and f.is_active and f.deleted_at is null));
  if route_payload is null then return null; end if;
  if p_op='access' then return '{"allowed":true}'::jsonb; end if;
  if p_op='route' then return route_payload; end if;
  if p_op='slot' then
    return coalesce((select jsonb_build_object('version',s.slot_version::text,'saved',s.saved)
      from hdms_focus_private.slot s where s.route_id=p_route and s.direction=p_direction),'{"version":"0"}'::jsonb);
  end if;

  if grant_record.expires_at <= clock_timestamp() then return null; end if;
  if p_version=0 then
    insert into hdms_focus_private.slot(route_id,direction,slot_version,saved) values(p_route,p_direction,1,p_saved)
    on conflict (route_id,direction) do nothing returning slot_version into next_version;
  else
    update hdms_focus_private.slot set slot_version=slot_version+1,saved=p_saved
      where route_id=p_route and direction=p_direction and slot_version=p_version returning slot_version into next_version;
  end if;
  return case when next_version is not null then jsonb_build_object('version',next_version::text) else null end;
end
$$;
revoke all on function hdms_focus_invite.checkpoint(text,text,text,text,bigint,jsonb)
  from public, anon, authenticated, service_role;
grant execute on function hdms_focus_invite.checkpoint(text,text,text,text,bigint,jsonb) to hdms_focus_invite_runtime;
grant usage on schema public, hdms_focus_private to hdms_focus_invite_definer;
grant usage, create on schema hdms_focus_invite to hdms_focus_invite_definer;

grant execute on function public.doh_detour_has_active_event_link(text, boolean) to hdms_focus_invite_definer;

grant select (id,direction_mode,geometry_revision,description,is_active,deleted_at,coordinates_json,
              reverse_coordinates_json,flood_id_ref)
  on public.doh_detour_routes to hdms_focus_invite_definer;
create policy invite_definer_detour_pilot on public.doh_detour_routes
  for select to hdms_focus_invite_definer using(id='D-aa337c1d-536d-47ba-867a-292151263d2e' and geometry_revision=3);
grant select (id,is_active,deleted_at) on public.doh_flood_routes to hdms_focus_invite_definer;
create policy invite_definer_flood_pilot on public.doh_flood_routes
  for select to hdms_focus_invite_definer using
  (id in (select flood_id_ref from public.doh_detour_routes where id='D-aa337c1d-536d-47ba-867a-292151263d2e'));

-- The grant row is locked during save. Ownership of this new private table
-- permits that lock without an additional privilege in the runtime login.
-- Managed Supabase postgres has CREATEROLE but not SUPERUSER. Role creation
-- supplies ADMIN, not SET. Allow only the existing deployer to transfer these
-- two new objects, then remove the temporary grant within the transaction.
grant hdms_focus_invite_definer to current_user with admin false, inherit false, set true granted by current_user;
alter table hdms_focus_invite.grant_entry owner to hdms_focus_invite_definer;
grant select, insert, update on hdms_focus_private.slot to hdms_focus_invite_definer;
create policy invite_definer_slot_pilot on hdms_focus_private.slot
  for all to hdms_focus_invite_definer
  using(route_id='D-aa337c1d-536d-47ba-867a-292151263d2e' and direction='FORWARD')
  with check(route_id='D-aa337c1d-536d-47ba-867a-292151263d2e' and direction='FORWARD');
alter function hdms_focus_invite.checkpoint(text,text,text,text,bigint,jsonb) owner to hdms_focus_invite_definer;
revoke create on schema hdms_focus_invite from hdms_focus_invite_definer;
revoke hdms_focus_invite_definer from current_user granted by current_user;
do $owner_check$
begin
  if not (select rolsuper from pg_roles where rolname=current_user)
    and pg_has_role(current_user,'hdms_focus_invite_definer','SET') then
    raise exception 'transient owner transfer grant still permits SET ROLE';
  end if;
end
$owner_check$;
commit;
