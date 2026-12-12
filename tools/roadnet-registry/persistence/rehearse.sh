#!/usr/bin/env bash
set -euo pipefail
dir=tools/roadnet-registry/persistence
db="roadnet-rehearsal-$$"
tmp="$(mktemp -d)"
trap 'docker rm -f "$db" >/dev/null 2>&1 || true; rm -rf "$tmp"' EXIT
docker run -d --name "$db" --network none -e POSTGRES_HOST_AUTH_METHOD=trust postgres:17 >/dev/null
for _ in {1..50}; do
  if docker exec "$db" pg_isready -q -h 127.0.0.1 -U postgres; then break; fi
  sleep 0.2
done
docker exec "$db" pg_isready -q -h 127.0.0.1 -U postgres
docker cp "$dir" "$db:/tmp/roadnet"

psql_db() {
  docker exec -i "$db" psql -XqAt -U postgres -v ON_ERROR_STOP=1 "$@"
}
psql_db -f /tmp/roadnet/roadnet-ingest.contract.sql
# An already-installed candidate must fail; any existing rows must survive.
if printf 'SET SESSION AUTHORIZATION roadnet_fixture_installer;\n\\i /tmp/roadnet/roadnet-ingest.candidate.sql\n' |
    psql_db >"$tmp/collision" 2>&1; then
  echo 'unexpected reinstallation success' >&2
  exit 1
fi
grep -F 'already exists' "$tmp/collision" >/dev/null
test "$(psql_db -c 'select count(*) from hdms_roadnet.import_batch')" = 1

# The first client holds a transaction open until the competing insert is
# actually blocked on the same operation, regardless of runner speed.
mkfifo "$tmp/hold"
exec 3<>"$tmp/hold"
docker exec -i -e PGAPPNAME=roadnet_first "$db" psql -XqAt -U postgres -v ON_ERROR_STOP=1 \
  <"$tmp/hold" >"$tmp/first" 2>&1 &
first=$!
cat >&3 <<'SQL'
begin;
set role hdms_roadnet_ingest_runtime;
select hdms_roadnet.stage_account(repeat('a',64),'11111111-1111-4111-8111-111111111111','pavement',
  '55555555-5555-4555-8555-555555555555',repeat('2',64),'[{"startMm":0,"endMm":200000,"data":{"winner":true}}]');
SQL
await_backend() {
  local query="$1"
  for _ in {1..60}; do
    if [[ "$(psql_db -c "$query")" == t ]]; then return; fi
    sleep 0.1
  done
  echo 'expected transaction state not observed' >&2
  cat "$tmp/first"
  if [[ -f "$tmp/second" ]]; then cat "$tmp/second"; fi
  return 1
}
await_backend "select exists(select from pg_stat_activity where application_name='roadnet_first' and state='idle in transaction')"

docker exec -i -e PGAPPNAME=roadnet_second "$db" psql -XqAt -U postgres -v ON_ERROR_STOP=1 \
  >"$tmp/second" 2>&1 <<'SQL' &
set role hdms_roadnet_ingest_runtime;
select hdms_roadnet.stage_account(repeat('a',64),'11111111-1111-4111-8111-111111111111','pavement',
  '55555555-5555-4555-8555-555555555555',repeat('2',64),'[{"startMm":0,"endMm":200000,"data":{"winner":false}}]');
SQL
second=$!
await_backend "select exists(select from pg_stat_activity where application_name='roadnet_second' and wait_event_type='Lock')"
printf 'commit;\n\\q\n' >&3
exec 3>&-
wait "$first"
wait "$second"
grep -x 'staged' "$tmp/first" >/dev/null
grep -x 'conflict' "$tmp/second" >/dev/null
test "$(psql_db -c 'select count(*) from hdms_roadnet.import_batch')" = 2
echo 'concurrent changed operation rejected after the first writer committed'

printf 'SET SESSION AUTHORIZATION roadnet_fixture_installer;\n\\i /tmp/roadnet/roadnet-ingest-disable.candidate.sql\nRESET SESSION AUTHORIZATION;\n' | psql_db
psql_db <<'SQL'
set role hdms_roadnet_ingest_runtime;
do $check$
begin
  begin
    perform hdms_roadnet.stage_account(repeat('a',64),'11111111-1111-4111-8111-111111111111',
      'pavement','66666666-6666-4666-8666-666666666666',repeat('2',64),
      '[{"startMm":0,"endMm":200000,"data":{}}]');
    raise exception 'rollback left Roadnet runtime able to stage';
  exception when insufficient_privilege then null;
  end;
end
$check$;
reset role;
do $check$
begin
  if (select count(*) from hdms_roadnet.import_batch) <> 2
    or (select count(*) from hdms_roadnet.ingest_invite) <> 5
    or not exists (select from hdms_roadnet.import_batch
      where payload->0->'data'->>'winner'='true')
    or (select marker from public.roadnet_untouched_fixture where id=1) <> 'must remain unchanged'
    then raise exception 'rollback changed retained or unrelated data'; end if;
end
$check$;
\echo rollback denied entry and retained grants, pending batches and unrelated fixture
SQL
