#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
cd "$(git rev-parse --show-toplevel)"
repo="$PWD"
temp="$(mktemp -d)"
mkdir "$temp/project"
cleanup(){ (cd "$temp/project"; supabase stop --no-backup >/dev/null 2>&1)||true; rm -rf "$temp"; }
trap cleanup EXIT
case "$QA_TURN_MODE" in dormant|synthetic-owner);; *) exit 1;; esac
unset SUPABASE_ACCESS_TOKEN SUPABASE_DB_PASSWORD
export QA_MACHINE_CODE="$(openssl rand -base64 32 | tr '+/' '-_' | tr -d '=\n')"
(
  cd "$temp/project"
  supabase init >/dev/null
  mkdir -p supabase/migrations supabase/functions lib
  printf 'create table public.doh_flood_events (id text primary key);\n' >supabase/migrations/20260101000000_fixture_event.sql
  for f in 20261202142500_private_split_detour_tables.sql 20261202142600_private_split_detour_rpc.sql \
    20261202143100_private_split_detour_draft_storage.sql 20261203015500_private_confirmed_turn_writer.sql; do
    cp "$repo/supabase/migrations/$f" supabase/migrations/
  done
  cp -r "$repo/supabase/functions/hdms-split-detour-drafts" supabase/functions/
  cp "$repo/lib/confirmed-turn-storage-reference.ts" "$repo/lib/detour-presentation.ts" lib/
  printf '\n[functions.hdms-split-detour-drafts]\nverify_jwt = false\n' >> supabase/config.toml
  printf 'HDMS_SPLIT_DETOUR_DRAFTS_MACHINE_CODE=%s\n' "$QA_MACHINE_CODE" >supabase/functions/.env
  if [[ "$QA_TURN_MODE" == synthetic-owner ]]; then
    printf 'HDMS_ENABLE_PRIVATE_CONFIRMED_TURNS=1\n' >>supabase/functions/.env
  fi
  # Do not exclude edge-runtime: this job must exercise official local packaging,
  # not import the entrypoint directly into a host-side Deno process.
  supabase start -x studio,mailpit,imgproxy,realtime,logflare,vector,supavisor,postgres-meta
  supabase status -o env >"$temp/project.env"
) >/dev/null
env_read(){ sed -nE 's/^'"$1"'="?([^"]+)"?$/\1/p' "$temp/project.env"; }
[[ "$(env_read API_URL)" == "http://127.0.0.1:54321" ]] || { echo "Unexpected API origin"; exit 1; }
export QA_LOCAL_ANON_KEY="$(env_read ANON_KEY)"
[[ -n "$QA_LOCAL_ANON_KEY" ]]
if ! node scripts/check-private-turn-packaging-qa.mjs; then
  # Some versions put Edge boot errors only in the runtime's container log.
  # Read only this one, local disposable container. Strip all generated credentials.
  docker logs --tail 100 supabase_edge_runtime_project >"$temp/edge.log" 2>&1 || true
  node --input-type=module - "$temp/edge.log" <<'EOFLOG'
import {readFileSync} from "node:fs";
let lines=readFileSync(process.argv[2],"utf8");
for(const name of ["QA_MACHINE_CODE","QA_LOCAL_ANON_KEY"]){
  const v=process.env[name]; if(v)lines=lines.split(v).join("[redacted]");
}
lines=lines.replace(/\beyJ[A-Za-z0-9_.-]{20,}\b/g,"[redacted JWT]");
console.error(lines.split("\n").filter(x=>/error|not found|boot|resolve|worker|permission|bundle/i.test(x)).slice(-35).join("\n"));
EOFLOG
  exit 1
fi
