-- One private Focus pilot invite only; candidate, not an automatically applied migration.
-- Substitute exactly one verified SHA-256 hex digest below. Never paste the bearer here.
begin;
set local lock_timeout = '1s';
set local statement_timeout = '5s';
set local hdms.focus_issuer_digest = '__FOCUS_INVITE_SHA256__';

do $before$
declare
  roles_before jsonb;
begin
  if current_user <> session_user
    or not exists (select from pg_roles where rolname=current_user and rolcreaterole and not rolsuper)
    or pg_has_role(current_user,'hdms_focus_invite_definer','SET')
    or has_table_privilege(current_user,'hdms_focus_invite.grant_entry','INSERT') then
    raise exception 'unexpected Focus issuer role or direct privilege';
  end if;
  select jsonb_agg(to_jsonb(m) order by m.grantor) into roles_before
  from pg_auth_members m
  where m.roleid=to_regrole('hdms_focus_invite_definer') and m.member=to_regrole(current_user);
  if roles_before is null or not exists (select from jsonb_array_elements(roles_before) as entry
      where entry->>'admin_option'='true') then
    raise exception 'existing direct Focus ADMIN grant required';
  end if;
  if current_setting('hdms.focus_issuer_digest') !~ '^[0-9a-f]{64}$' then
    raise exception 'expected a single lowercase SHA-256 hex digest';
  end if;
  perform set_config('hdms.focus_issuer_role',current_user,true);
  perform set_config('hdms.focus_issuer_memberships',roles_before::text,true);
end
$before$;

-- PostgreSQL 17 grants are keyed by grantor. Modify/revoke only a temporary
-- self-granted membership; the protected previous grant is checked below.
grant hdms_focus_invite_definer to current_user with admin false, inherit false, set true granted by current_user;
set local role hdms_focus_invite_definer;
lock table hdms_focus_invite.grant_entry in share row exclusive mode;

do $issue$
declare
  pilot constant text := 'D-aa337c1d-536d-47ba-867a-292151263d2e';
  issued timestamptz := clock_timestamp();
begin
  if exists (select from hdms_focus_invite.grant_entry where revoked_at is null and expires_at > issued)
    or exists (select from hdms_focus_private.slot where route_id=pilot and direction='FORWARD') then
    raise exception 'Focus pilot already holds an active invite or private slot';
  end if;
  if (select count(*) from public.doh_detour_routes d
    where d.id=pilot and d.geometry_revision::text='3' and d.is_active and d.deleted_at is null
      and d.direction_mode in ('TWO_WAY','FORWARD_ONLY')
      and (public.doh_detour_has_active_event_link(d.id,true) or nullif(d.flood_id_ref,'') is null
        or exists (select from public.doh_flood_routes f
          where f.id=d.flood_id_ref and f.is_active and f.deleted_at is null))) <> 1 then
    raise exception 'approved Focus route revision or eligibility not found';
  end if;
  insert into hdms_focus_invite.grant_entry(secret_hash,route_id,direction,issued_at,expires_at)
    values(current_setting('hdms.focus_issuer_digest'),pilot,'FORWARD',issued,issued + interval '2 hours');
end
$issue$;

reset role;
revoke hdms_focus_invite_definer from current_user granted by current_user;
do $after$
declare
  roles_after jsonb;
begin
  select jsonb_agg(to_jsonb(m) order by m.grantor) into roles_after
  from pg_auth_members m
  where m.roleid=to_regrole('hdms_focus_invite_definer') and m.member=to_regrole(current_user);
  if current_user <> current_setting('hdms.focus_issuer_role')
    or roles_after is distinct from current_setting('hdms.focus_issuer_memberships')::jsonb
    or pg_has_role(current_user,'hdms_focus_invite_definer','SET')
    or has_table_privilege(current_user,'hdms_focus_invite.grant_entry','INSERT') then
    raise exception 'Focus role membership was not restored exactly';
  end if;
end
$after$;
commit;
