#!/usr/bin/env bash
# Run only in the isolated commissioning container, after fixture-before.sql.
set -euo pipefail
psql=(docker exec -i hdms-focus-commission psql -XAtq -h 127.0.0.1 -U postgres -v ON_ERROR_STOP=1)
coproc LEGACY { exec "${psql[@]}"; }
legacy_pid=$LEGACY_PID
trap 'kill "$legacy_pid" 2>/dev/null || true; wait "$legacy_pid" 2>/dev/null || true' EXIT

printf '%s\n' 'begin;' \
  "update public.doh_detour_routes set description='installer-lock-fixture' where id='fixture-a';" \
  '\echo legacy-write-locked' >&"${LEGACY[1]}"
read -r -t 10 ready <&"${LEGACY[0]}"
[[ "$ready" == legacy-write-locked ]]

status=0
failure=$("${psql[@]}" -v VERBOSITY=verbose < tools/focus-commissioning/install.sql 2>&1) || status=$?
if [[ "$status" != 3 || "$failure" != *"55P03: canceling statement due to lock timeout"* ]]; then
  printf 'Expected installer lock timeout, got exit %s:\n%s\n' "$status" "$failure" >&2
  exit 1
fi
[[ "$("${psql[@]}" -c "select to_regnamespace('hdms_focus_direct') is null
  and not exists (select from pg_roles where rolname in ('hdms_focus_runtime','hdms_focus_reader'))
  and not exists (select from pg_trigger where tgname in ('hdms_focus_graph_row','hdms_focus_graph_truncate'))")" == t ]]

printf '%s\n' 'commit;' '\q' >&"${LEGACY[1]}"
wait "$legacy_pid"
trap - EXIT
[[ "$("${psql[@]}" -c "select description from public.doh_detour_routes where id='fixture-a'")" == installer-lock-fixture ]]
echo 'Focus installer timed out cleanly; the legacy writer committed.'
