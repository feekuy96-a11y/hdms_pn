-- Disposable CI candidate only. Requires private-slot.staged.sql. No live grant rows.
begin;
set local lock_timeout = '1s';
set local statement_timeout = '5s';
create schema hdms_focus_invite;
create role hdms_focus_invite_runtime nologin noinherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
revoke all on schema hdms_focus_invite from public, anon, authenticated, service_role;
grant usage on schema hdms_focus_invite to hdms_focus_invite_runtime;

create table hdms_focus_invite.grant_entry (
  secret_hash text primary key check (secret_hash ~ '^[0-9a-f]{64}$'),
  route_id text not null check (route_id ~ '^[a-zA-Z0-9_-]{1,64}$'),
  direction text not null check (direction in ('FORWARD','REVERSE')),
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
  if p_op='access' then return '{"allowed":true}'::jsonb; end if;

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
commit;
