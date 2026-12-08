#!/usr/bin/env bash
set -euo pipefail
dir=tools/focus-commissioning
db="focus-issue-rehearsal-$$"
tmp="$(mktemp -d)"
trap 'docker rm -f "$db" >/dev/null 2>&1 || true; rm -rf "$tmp"' EXIT
docker run -d --name "$db" --network none -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17 >/dev/null
for _ in {1..50}; do
  if docker exec "$db" pg_isready -q -h 127.0.0.1 -U postgres; then break; fi
  sleep 0.2
done
docker exec "$db" pg_isready -q -h 127.0.0.1 -U postgres

psql_db() {
  docker exec -i "$db" psql -XqAt -U postgres -v ON_ERROR_STOP=1 "$@"
}
{
  cat "$dir/fixture-before.sql"
  cat <<'SQL'
create role fixture_deployer nologin noinherit nosuperuser createrole;
grant create on database postgres to fixture_deployer;
grant usage,create on schema public to fixture_deployer;
alter table public.doh_detour_routes owner to fixture_deployer;
alter table public.doh_flood_routes owner to fixture_deployer;
alter table public.doh_event_detour_links owner to fixture_deployer;
alter table public.doh_event_segments owner to fixture_deployer;
alter function public.doh_detour_has_active_event_link(text,boolean) security definer;
alter function public.doh_detour_has_active_event_link(text,boolean) owner to fixture_deployer;
set session authorization fixture_deployer;
SQL
  cat "$dir/private-invite-pilot.candidate.sql"
  cat <<'SQL'
reset session authorization;
insert into public.doh_detour_routes(id,direction_mode,geometry_revision,is_active)
  values ('D-aa337c1d-536d-47ba-867a-292151263d2e','TWO_WAY',3,true);
SQL
} | psql_db

membership() {
  psql_db -c "select coalesce(jsonb_agg(to_jsonb(m) order by m.grantor),'[]'::jsonb)
    from pg_auth_members m where m.roleid='hdms_focus_invite_definer'::regrole and m.member='fixture_deployer'::regrole"
}
before="$(membership)"
[[ "$before" == *'"admin_option": true'* && "$before" != *'"set_option": true'* ]]
issued_count() { psql_db -c 'select count(*) from hdms_focus_invite.grant_entry'; }
assert_retained() {
  [[ "$(membership)" == "$before" && "$(issued_count)" == "$1" ]]
  [[ "$(psql_db -c 'select count(*) from hdms_focus_private.slot')" == 0 ]]
}
expected_failure() {
  local pattern="$1"
  if psql_db >"$tmp/failure" 2>&1; then
    echo "expected failure: $pattern" >&2
    return 1
  fi
  grep -F "$pattern" "$tmp/failure" >/dev/null || { cat "$tmp/failure"; return 1; }
}
set_installer() { printf '%s\n' 'set session authorization fixture_deployer;'; }
fixture_digest="$(printf '%064d' '1')"
candidate() { sed "s/__FOCUS_INVITE_SHA256__/$fixture_digest/" "$dir/private-invite-issue.candidate.sql"; }

{
  set_installer
  printf "%s\n" "insert into hdms_focus_invite.grant_entry(secret_hash,route_id,direction,expires_at)
    values ('$fixture_digest','D-aa337c1d-536d-47ba-867a-292151263d2e','FORWARD',clock_timestamp()+interval '1 hour');"
} | expected_failure 'permission denied for table grant_entry'
assert_retained 0

{
  set_installer
  cat "$dir/private-invite-issue.candidate.sql"
} | expected_failure 'expected a single lowercase SHA-256 hex digest'
assert_retained 0

psql_db -c "update public.doh_detour_routes set geometry_revision=4 where id='D-aa337c1d-536d-47ba-867a-292151263d2e'"
{ set_installer; candidate; } | expected_failure 'approved Focus route revision or eligibility not found'
assert_retained 0
psql_db -c "update public.doh_detour_routes set geometry_revision=3 where id='D-aa337c1d-536d-47ba-867a-292151263d2e'"

# Force abort after insert, restoration and checks, but before commit.
{ set_installer; candidate | sed 's/^commit;$/select 1\/0; commit;/'; } |
  expected_failure 'division by zero'
assert_retained 0
echo 'direct write denied; bad digest, stale revision and forced post-insert rollback left no data or membership changes'

{ set_installer; candidate; } | psql_db
assert_retained 1
{ set_installer; candidate; } | expected_failure 'Focus pilot already holds an active invite or private slot'
assert_retained 1

psql_db <<'SQL'
do $check$
begin
  if not exists (select from hdms_focus_invite.grant_entry
    where route_id='D-aa337c1d-536d-47ba-867a-292151263d2e' and direction='FORWARD'
      and secret_hash=lpad('1',64,'0') and expires_at=issued_at+interval '2 hours' and revoked_at is null)
    or not exists (select from public.doh_detour_routes
      where id='D-aa337c1d-536d-47ba-867a-292151263d2e' and geometry_revision=3)
    or has_function_privilege('anon','hdms_focus_invite.checkpoint(text,text,text,text,bigint,jsonb)','EXECUTE') then
    raise exception 'unexpected issued scope, revision, or anonymous privilege';
  end if;
end
$check$;
set role hdms_focus_invite_runtime;
do $check$
begin
  if hdms_focus_invite.checkpoint('route',lpad('1',64,'0'),'D-aa337c1d-536d-47ba-867a-292151263d2e','FORWARD',0,null)
      ->>'geometry_revision' is distinct from '3'
    or hdms_focus_invite.checkpoint('access',lpad('1',64,'0'),'D-aa337c1d-536d-47ba-867a-292151263d2e','REVERSE',0,null) is not null
    or hdms_focus_invite.checkpoint('access',lpad('1',64,'0'),'fixture-b','FORWARD',0,null) is not null then
    raise exception 'issued grant did not validate exactly the one approved direction';
  end if;
end
$check$;
reset role;
SQL
echo '2h scoped hash accepted once; replay denied; original issuer membership, canonical rev3 and empty slot preserved'
