-- Disposable PostgreSQL only. This is not a production migration.
-- Simulate the narrower target: canonical tables already use RLS; the private
-- function owner is neither the database owner nor a member of an API role.
begin;
create role hdms_focus_invite_definer nologin noinherit nosuperuser nocreatedb nocreaterole noreplication nobypassrls;
alter role hdms_focus_invite_runtime login;

grant usage on schema public, hdms_focus_private to hdms_focus_invite_definer;
grant usage, create on schema hdms_focus_invite to hdms_focus_invite_definer;

-- Match the inspected production helper's definer behavior in this fixture only.
alter function public.doh_detour_has_active_event_link(text, boolean) security definer;
alter function public.doh_detour_has_active_event_link(text, boolean) set search_path = pg_catalog, pg_temp;
grant execute on function public.doh_detour_has_active_event_link(text, boolean) to hdms_focus_invite_definer;

grant select (id,direction_mode,geometry_revision,description,is_active,deleted_at,coordinates_json,
              reverse_coordinates_json,flood_id_ref)
  on public.doh_detour_routes to hdms_focus_invite_definer;
create policy invite_definer_detour_fixture on public.doh_detour_routes
  for select to hdms_focus_invite_definer using(id='fixture-b');
grant select (id,is_active,deleted_at) on public.doh_flood_routes to hdms_focus_invite_definer;
create policy invite_definer_flood_fixture on public.doh_flood_routes
  for select to hdms_focus_invite_definer using
  (id in (select flood_id_ref from public.doh_detour_routes where id='fixture-b'));

-- The grant row is locked during save. Ownership of this new private table
-- permits that lock without an additional privilege in the runtime login.
alter table hdms_focus_invite.grant_entry owner to hdms_focus_invite_definer;
grant select, insert, update on hdms_focus_private.slot to hdms_focus_invite_definer;
create policy invite_definer_slot_fixture on hdms_focus_private.slot
  for all to hdms_focus_invite_definer
  using(route_id='fixture-b' and direction='FORWARD')
  with check(route_id='fixture-b' and direction='FORWARD');
alter function hdms_focus_invite.checkpoint(text,text,text,text,bigint,jsonb) owner to hdms_focus_invite_definer;
revoke create on schema hdms_focus_invite from hdms_focus_invite_definer;
commit;

begin read only;
set local role hdms_focus_invite_definer;
do $check$
begin
  if (select count(id) from public.doh_detour_routes) <> 1
    or exists(select 1 from public.doh_detour_routes where id='fixture-a')
    or has_table_privilege(current_user,'public.doh_detour_routes','UPDATE')
  then raise exception 'definer escaped the canonical read scope'; end if;
end
$check$;
rollback;
