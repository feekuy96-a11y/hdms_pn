-- Disposable-only administrator Focus invitation candidate; never apply to production.
-- Requires the #403 operator store. Does not access any pilot schema.
begin;
set local lock_timeout = '1s';
set local statement_timeout = '5s';
create schema hdms_focus_operator_invite;
create role hdms_focus_operator_invite_definer nologin noinherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
create role hdms_focus_operator_invite_runtime nologin noinherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
revoke all on schema hdms_focus_operator_invite from public, anon, authenticated, service_role;
grant usage on schema hdms_focus_operator_invite to hdms_focus_operator_invite_runtime;

create table hdms_focus_operator_invite.grant_entry (
  secret_hash text primary key check (secret_hash ~ '^[0-9a-f]{64}$'),
  route_id text not null check (route_id ~ '^[a-zA-Z0-9_-]{1,64}$'),
  direction text not null check (direction in ('FORWARD','REVERSE')),
  check (route_id <> 'D-aa337c1d-536d-47ba-867a-292151263d2e' or direction <> 'FORWARD'),
  issued_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  check (expires_at > issued_at and expires_at <= issued_at + interval '2 hours')
);
alter table hdms_focus_operator_invite.grant_entry enable row level security;
revoke all on all tables in schema hdms_focus_operator_invite from public, anon, authenticated, service_role, hdms_focus_operator_invite_runtime;

-- Not a browser-facing RPC. The dedicated runtime has EXECUTE only here.
-- Never accepts an actor ID; authorization is the exact grant, not a simulated user.
create function hdms_focus_operator_invite.checkpoint(
  p_op text,p_hash text,p_route text,p_direction text,p_version bigint,p_saved jsonb
) returns jsonb language plpgsql volatile security definer set search_path = pg_catalog, pg_temp
as $$
declare
  grant_record hdms_focus_operator_invite.grant_entry%rowtype;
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
    select g.* into grant_record from hdms_focus_operator_invite.grant_entry g
      where g.secret_hash=p_hash and g.route_id=p_route and g.direction=p_direction for share;
  else
    select g.* into grant_record from hdms_focus_operator_invite.grant_entry g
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
      from hdms_focus_operator.slot s where s.route_id=p_route and s.direction=p_direction),'{"version":"0"}'::jsonb);
  end if;

  if grant_record.expires_at <= clock_timestamp() then return null; end if;
  if p_version=0 then
    insert into hdms_focus_operator.slot(route_id,direction,slot_version,saved) values(p_route,p_direction,1,p_saved)
    on conflict (route_id,direction) do nothing returning slot_version into next_version;
  else
    update hdms_focus_operator.slot set slot_version=slot_version+1,saved=p_saved
      where route_id=p_route and direction=p_direction and slot_version=p_version returning slot_version into next_version;
  end if;
  if grant_record.expires_at <= clock_timestamp() then
    raise exception 'Focus grant expired before save commit' using errcode = '40001';
  end if;
  return case when next_version is not null then jsonb_build_object('version',next_version::text) else null end;
end
$$;
revoke all on function hdms_focus_operator_invite.checkpoint(text,text,text,text,bigint,jsonb)
  from public, anon, authenticated, service_role;
grant execute on function hdms_focus_operator_invite.checkpoint(text,text,text,text,bigint,jsonb) to hdms_focus_operator_invite_runtime;

-- Only a project administrator may execute this SECURITY INVOKER function.
-- No persistent issuer grant or browser/RPC service_role EXECUTE is installed.
create function hdms_focus_operator_invite.admin_grant(
  p_action text, p_hash text, p_route text, p_direction text, p_ttl_seconds integer
) returns boolean language plpgsql volatile security invoker set search_path = pg_catalog, pg_temp
as $admin$
declare started timestamptz;
begin
  if p_hash is null or p_hash !~ '^[0-9a-f]{64}$' or p_route is null or
     p_route !~ '^[a-zA-Z0-9_-]{1,64}$' or p_direction is null or p_direction not in ('FORWARD','REVERSE') or
     (p_route = 'D-aa337c1d-536d-47ba-867a-292151263d2e' and p_direction='FORWARD') then return false; end if;
  if p_action = 'revoke' then
    update hdms_focus_operator_invite.grant_entry set revoked_at = clock_timestamp()
    where secret_hash=p_hash and route_id=p_route and direction=p_direction and revoked_at is null;
    return found;
  end if;
  if p_action is distinct from 'issue' or p_ttl_seconds is null or p_ttl_seconds not between 1 and 7200 then return false; end if;
  perform pg_advisory_xact_lock(hashtextextended(p_route || ':' || p_direction, 0));
  started := clock_timestamp();
  if exists (select 1 from hdms_focus_operator_invite.grant_entry
    where route_id=p_route and direction=p_direction and revoked_at is null and expires_at>started)
  then return false; end if;
  if not exists (select 1 from public.doh_detour_routes d
    where d.id=p_route and d.is_active and d.deleted_at is null
      and (case p_direction when 'FORWARD' then d.direction_mode in ('TWO_WAY','FORWARD_ONLY')
                                       else d.direction_mode in ('TWO_WAY','REVERSE_ONLY') end)
      and case when jsonb_typeof(case p_direction when 'FORWARD' then d.coordinates_json else d.reverse_coordinates_json end)='array'
        then jsonb_array_length(case p_direction when 'FORWARD' then d.coordinates_json else d.reverse_coordinates_json end)>=2
        else false end
      and (public.doh_detour_has_active_event_link(d.id,true) or nullif(d.flood_id_ref,'') is null
           or exists(select 1 from public.doh_flood_routes f
              where f.id=d.flood_id_ref and f.is_active and f.deleted_at is null)))
  then return false; end if;
  insert into hdms_focus_operator_invite.grant_entry(secret_hash,route_id,direction,issued_at,expires_at)
  values(p_hash,p_route,p_direction,started,started+make_interval(secs=>p_ttl_seconds))
  on conflict(secret_hash) do nothing;
  return found;
end
$admin$;
revoke all on function hdms_focus_operator_invite.admin_grant(text,text,text,text,integer)
  from public, anon, authenticated, service_role, hdms_focus_operator_invite_runtime;

-- The isolated fixture installer owns admin_grant. Only checkpoint has a
-- NOLOGIN definer with limited read/slot authority; runtime cannot issue grants.
grant usage on schema public, hdms_focus_operator to hdms_focus_operator_invite_definer;
grant usage, create on schema hdms_focus_operator_invite to hdms_focus_operator_invite_definer;
grant execute on function public.doh_detour_has_active_event_link(text,boolean) to hdms_focus_operator_invite_definer;
grant select (id,direction_mode,geometry_revision,description,is_active,deleted_at,coordinates_json,
              reverse_coordinates_json,flood_id_ref)
  on public.doh_detour_routes to hdms_focus_operator_invite_definer;
grant select (id,is_active,deleted_at) on public.doh_flood_routes to hdms_focus_operator_invite_definer;
create policy operator_invite_route on public.doh_detour_routes for select to hdms_focus_operator_invite_definer
 using (exists (select 1 from hdms_focus_operator_invite.grant_entry g
   where g.route_id=id and g.revoked_at is null and g.expires_at>clock_timestamp()));
create policy operator_invite_flood on public.doh_flood_routes for select to hdms_focus_operator_invite_definer
 using (id in (select flood_id_ref from public.doh_detour_routes));
-- Installer/project admin retains table ownership for manual issuance.
-- The NOLOGIN checkpoint definer needs UPDATE-column privilege only to lock
-- a selected grant FOR SHARE; the SQL role has no public login or token issuer.
grant select, update (revoked_at) on hdms_focus_operator_invite.grant_entry to hdms_focus_operator_invite_definer;
create policy operator_invite_grant_read on hdms_focus_operator_invite.grant_entry
  for select to hdms_focus_operator_invite_definer using (true);
create policy operator_invite_grant_lock on hdms_focus_operator_invite.grant_entry
  for update to hdms_focus_operator_invite_definer using (true) with check (false);
grant select, insert, update on hdms_focus_operator.slot to hdms_focus_operator_invite_definer;
create policy operator_invite_slot on hdms_focus_operator.slot for all to hdms_focus_operator_invite_definer
 using (exists (select 1 from hdms_focus_operator_invite.grant_entry g where
   g.route_id=slot.route_id and g.direction=slot.direction and g.revoked_at is null and g.expires_at>clock_timestamp()))
 with check (exists (select 1 from hdms_focus_operator_invite.grant_entry g where
   g.route_id=slot.route_id and g.direction=slot.direction and g.revoked_at is null and g.expires_at>clock_timestamp()));
-- A managed project admin has CREATEROLE but is not SUPERUSER. Preserve
-- automatic ADMIN membership and use only a transaction-local SET grant for
-- this new function's ownership transfer. Never use it as a runtime identity.
do $managed_transfer$
begin
  if not (select rolsuper from pg_roles where rolname=current_user) then
    execute format(
      'grant hdms_focus_operator_invite_definer to %I with admin false, inherit false, set true granted by %I',
      current_user,current_user);
  end if;
end
$managed_transfer$;
alter function hdms_focus_operator_invite.checkpoint(text,text,text,text,bigint,jsonb) owner to hdms_focus_operator_invite_definer;
revoke create on schema hdms_focus_operator_invite from hdms_focus_operator_invite_definer;
do $managed_restore$
begin
  if not (select rolsuper from pg_roles where rolname=current_user) then
    execute format('revoke hdms_focus_operator_invite_definer from %I granted by %I',current_user,current_user);
    if pg_has_role(current_user,'hdms_focus_operator_invite_definer','SET') then
      raise exception 'operator invite definer SET membership was not removed';
    end if;
  end if;
end
$managed_restore$;
commit;
