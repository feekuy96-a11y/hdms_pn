#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
cd "$(git rev-parse --show-toplevel)"
repo="$PWD"
temp="$(mktemp -d)"
mkdir "$temp/project"
tls_pid="" edge_pid="" bridge_pid=""
qa_entry="$repo/supabase/functions/hdms-split-detour-drafts/.qa-entry.mts"
cleanup(){
  for pid in "$bridge_pid" "$edge_pid" "$tls_pid"; do if [[ -n "$pid" ]]; then kill "$pid" 2>/dev/null || true; fi; done
  (cd "$temp/project"; supabase stop --no-backup >/dev/null 2>&1) || true
  rm -f "$qa_entry"
  rm -rf "$temp"
}
trap cleanup EXIT
command -v docker >/dev/null
command -v supabase >/dev/null
command -v deno >/dev/null
unset SUPABASE_ACCESS_TOKEN SUPABASE_DB_PASSWORD
(
  cd "$temp/project"
  supabase init >/dev/null
  mkdir -p supabase/migrations
  printf 'create table public.doh_flood_events(id text primary key);\n' >supabase/migrations/20260101000000_synthetic_event_fixture.sql
  for f in 20261202142500_private_split_detour_tables.sql 20261202142600_private_split_detour_rpc.sql 20261202143100_private_split_detour_draft_storage.sql; do
    cp "$repo/supabase/migrations/$f" supabase/migrations/
  done
  supabase start -x studio,mailpit,imgproxy,realtime,logflare,vector,supavisor,postgres-meta,edge-runtime
  supabase status -o env >"$temp/project.env"
) >/dev/null
env_read(){ sed -nE 's/^'"$1"'="?([^"]+)"?$/\1/p' "$temp/project.env"; }
[[ "$(env_read API_URL)" == "http://127.0.0.1:54321" ]] || { echo "Unexpected isolated Supabase API origin"; exit 1; }
export QA_LOCAL_ANON_KEY="$(env_read ANON_KEY)"
export QA_LOCAL_SERVICE_ROLE_KEY="$(env_read SERVICE_ROLE_KEY)"
[[ -n "$QA_LOCAL_ANON_KEY" && -n "$QA_LOCAL_SERVICE_ROLE_KEY" ]] || { echo "Local API keys missing"; exit 1; }
export HDMS_SPLIT_DETOUR_DRAFTS_MACHINE_CODE="$(openssl rand -base64 32 | tr '+/' '-_' | tr -d '=\n')"
openssl req -x509 -nodes -newkey rsa:2048 -keyout "$temp/ca-key.pem" -out "$temp/local-ca.pem" -days 1 \
  -subj "/CN=Disposable HDMS QA CA" -addext 'basicConstraints=critical,CA:TRUE' \
  -addext 'keyUsage=critical,keyCertSign,cRLSign' >/dev/null 2>&1
openssl req -new -nodes -newkey rsa:2048 -keyout "$temp/local-key.pem" -out "$temp/leaf.csr" \
  -subj "/CN=127.0.0.1" >/dev/null 2>&1
printf '%s\n' 'basicConstraints=critical,CA:FALSE' 'keyUsage=critical,digitalSignature,keyEncipherment' \
  'extendedKeyUsage=serverAuth' 'subjectAltName=IP:127.0.0.1' > "$temp/leaf.ext"
openssl x509 -req -in "$temp/leaf.csr" -CA "$temp/local-ca.pem" -CAkey "$temp/ca-key.pem" \
  -CAcreateserial -out "$temp/local-leaf.pem" -days 1 -extfile "$temp/leaf.ext" >/dev/null 2>&1
node scripts/qa-private-split-storage-transport.mjs tls "$temp/local-key.pem" "$temp/local-leaf.pem" >"$temp/tls.log" 2>&1 &
tls_pid=$!
entry="$repo/supabase/functions/hdms-split-detour-drafts/index.ts"
grep -Fq 'Deno.serve(makeDraftHandler' "$entry"
# Copy the actual entrypoint next to its imports, changing only bind address/port.
sed 's/Deno\.serve(makeDraftHandler/Deno.serve({ hostname: "127.0.0.1", port: 54389 }, makeDraftHandler/' "$entry" >"$qa_entry"
DENO_CERT="$temp/local-ca.pem" SUPABASE_URL="https://127.0.0.1:54390" SUPABASE_SERVICE_ROLE_KEY="$QA_LOCAL_SERVICE_ROLE_KEY" \
  deno run --no-prompt --no-lock --node-modules-dir=none \
  --allow-net=127.0.0.1:54389,127.0.0.1:54390 \
  --allow-env=HDMS_SPLIT_DETOUR_DRAFTS_MACHINE_CODE,SUPABASE_URL,SUPABASE_SERVICE_ROLE_KEY,NODE_ENV,CI \
  "$qa_entry" >"$temp/edge.log" 2>&1 &
edge_pid=$!
ready(){ local url="$1" status="$2" pid="$3"; for _ in $(seq 1 90); do
  kill -0 "$pid" 2>/dev/null || break
  [[ "$(curl -sS -o /dev/null -w '%{http_code}' --max-time 2 "$url" 2>/dev/null||true)" == "$status" ]] && return 0
  sleep 1
done; echo "Isolated QA service did not become ready: $url"; return 1; }
if ! ready http://127.0.0.1:54389/ 405 "$edge_pid"; then
  # Output only boot diagnostics, with fresh local credentials/tokens redacted.
  node --input-type=module - "$temp/edge.log" <<'ERRORS'
import {readFileSync} from "node:fs";
let value=readFileSync(process.argv[2],"utf8");
for(const k of ["QA_LOCAL_ANON_KEY","QA_LOCAL_SERVICE_ROLE_KEY","HDMS_SPLIT_DETOUR_DRAFTS_MACHINE_CODE"]){
  const secret=process.env[k]; if(secret)value=value.split(secret).join("[redacted]");
}
console.error(value.split("\n").filter(line=>/error|permission|denied|listening|not supported/i.test(line)).slice(-15).join("\n"));
ERRORS
  exit 1
fi
# Verify the authenticated Edge can actually reach PostgREST through trusted TLS,
# before starting the expensive browser build; this reads only an empty fixture.
status="$(curl -sS --max-time 10 -o "$temp/edge-preflight.json" -w '%{http_code}' \
  -H "x-hdms-staff-code: $HDMS_SPLIT_DETOUR_DRAFTS_MACHINE_CODE" -H 'content-type: application/json' \
  -d '{"action":"listDrafts"}' http://127.0.0.1:54389/)"
if [[ "$status" != "200" ]]; then echo "Isolated Edge/PostgREST preflight failed: HTTP $status"; exit 1; fi
node -e 'const answer=JSON.parse(require("node:fs").readFileSync(process.argv[1],"utf8"));if(!Array.isArray(answer.items)||answer.items.length!==0) process.exit(1);console.log("Real isolated Edge/PostgREST empty-draft preflight passed")' "$temp/edge-preflight.json"
export BASE_PATH=/hdms_pn NEXT_PUBLIC_HDMS_DIVIDED_DETOUR_AGGREGATE=1 NEXT_PUBLIC_HDMS_SPLIT_DETOUR_METADATA=1 NEXT_OUTPUT=export
export NEXT_PUBLIC_SUPABASE_URL=https://split-storage-fixture.supabase.co NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=synthetic-qa
export NEXT_TELEMETRY_DISABLED=1 HDMS_TEST_ACTUAL_SPLIT_STORAGE=1
cat >"$temp/fonts.cjs" <<'FONTS'
module.exports=Object.fromEntries(Object.entries({
  Prompt:"400;500;600;700;800",Sarabun:"300;400;500;600;700"
}).map(([family,weights])=>["https://fonts.googleapis.com/css2?family="+family+":wght@"+weights+"&display=swap",
  '@font-face { font-family: "'+family+'"; src: local("Arial"); font-style: normal; font-weight: 400; }']));
FONTS
NEXT_FONT_GOOGLE_MOCKED_RESPONSES="$temp/fonts.cjs" ./node_modules/.bin/next build --webpack
PORT=31903 HDMS_QA_LOSE_COMMITTED_CREATE_RESPONSE=1 HDMS_ENABLE_LOCAL_SPLIT_DRAFTS=1 HDMS_LOCAL_SUPABASE_URL=https://split-storage-fixture.supabase.co \
  HDMS_LOCAL_SUPABASE_PUBLISHABLE_KEY="$QA_LOCAL_ANON_KEY" node \
  --import ./scripts/qa-private-split-storage-transport.mjs scripts/serve-local-split-drafts.mjs >"$temp/bridge.log" 2>&1 &
bridge_pid=$!
ready http://127.0.0.1:31903/hdms_pn/admin/ 200 "$bridge_pid"
./node_modules/.bin/playwright test -c scripts/private-split-storage.playwright.cjs --reporter=line
node scripts/qa-private-split-storage-acl.mjs
