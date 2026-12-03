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
  # Synthetic local GoTrue and Mailpit only (no external delivery).
  mkdir -p supabase/templates
  printf '<html><body><p>HDMS_OWNER_TEST_CODE: {{ .Token }}</p></body></html>\n' >supabase/templates/split-owner-otp.html
  python3 - <<'PYCONF'
from pathlib import Path
import re
p=Path("supabase/config.toml")
s=p.read_text()
s=re.sub(r'(?m)^site_url\s*=.*$', 'site_url = "https://127.0.0.1:54391"', s, count=1)
s=re.sub(r'(?m)^email_sent\s*=.*$', 'email_sent = 30', s, count=1)
a,b=s.split("[auth.email]",1)
first,sep,rest=b.partition("\n[")
first=re.sub(r'(?m)^max_frequency\s*=.*$', 'max_frequency = "1s"', first,count=1)
p.write_text(a+"[auth.email]"+first+sep+rest+'\n[auth.email.template.magic_link]\nsubject = "HDMS disposable OTP"\ncontent_path = "./supabase/templates/split-owner-otp.html"\n')
PYCONF
  mkdir -p supabase/migrations
  printf 'create table public.doh_flood_events(id text primary key);\n' >supabase/migrations/20260101000000_synthetic_event_fixture.sql
  for f in 20261202142500_private_split_detour_tables.sql 20261202142600_private_split_detour_rpc.sql 20261202143100_private_split_detour_draft_storage.sql; do
    cp "$repo/supabase/migrations/$f" supabase/migrations/
  done
  supabase start -x studio,imgproxy,realtime,logflare,vector,supavisor,postgres-meta,edge-runtime
  supabase status -o env >"$temp/project.env"
) >/dev/null
env_read(){ sed -nE 's/^'"$1"'="?([^"]+)"?$/\1/p' "$temp/project.env"; }
[[ "$(env_read API_URL)" == "http://127.0.0.1:54321" ]] || { echo "Unexpected isolated Supabase API origin"; exit 1; }
export QA_LOCAL_ANON_KEY="$(env_read ANON_KEY)"
export QA_LOCAL_SERVICE_ROLE_KEY="$(env_read SERVICE_ROLE_KEY)"
[[ -n "$QA_LOCAL_ANON_KEY" && -n "$QA_LOCAL_SERVICE_ROLE_KEY" ]] || { echo "Local API keys missing"; exit 1; }
export HDMS_QA_INTEGRATED_OWNER=1
export HDMS_QA_AUDIT_FILE="$temp/private-request-counts"
: >"$HDMS_QA_AUDIT_FILE"
node --input-type=module - "$temp/synthetic-identities.json" <<'SEED'
import {writeFileSync} from "node:fs";
const local="http://127.0.0.1:54321";
const key=process.env.QA_LOCAL_SERVICE_ROLE_KEY;
const identities={};
for(const [label,email] of [["owner","split-owner@sample.test"],["other","split-other@sample.test"]]){
  const response=await fetch(local+"/auth/v1/admin/users",{method:"POST",
    headers:{apikey:key,authorization:"Bearer "+key,"content-type":"application/json"},
    body:JSON.stringify({email,email_confirm:true})});
  if(!response.ok)throw new Error("Synthetic identity provisioning failed: HTTP "+response.status);
  const user=await response.json();
  if(typeof user.id!=="string")throw new Error("Synthetic identity did not return an ID");
  identities[label]={id:user.id,email};
}
writeFileSync(process.argv[2],JSON.stringify(identities),{mode:0o600});
SEED
export HDMS_QA_IDENTITIES="$temp/synthetic-identities.json"
export HDMS_SPLIT_DETOUR_OWNER_UID="$(node -p 'require(process.argv[1]).owner.id' "$HDMS_QA_IDENTITIES")"
export HDMS_SPLIT_DETOUR_OWNER_ENABLED=1
export HDMS_SPLIT_DETOUR_OWNER_BROWSER_ORIGIN=https://127.0.0.1:54391
openssl req -x509 -nodes -newkey rsa:2048 -keyout "$temp/ca-key.pem" -out "$temp/local-ca.pem" -days 1 \
  -subj "/CN=Disposable HDMS QA CA" -addext 'basicConstraints=critical,CA:TRUE' \
  -addext 'keyUsage=critical,keyCertSign,cRLSign' >/dev/null 2>&1
openssl req -new -nodes -newkey rsa:2048 -keyout "$temp/local-key.pem" -out "$temp/leaf.csr" \
  -subj "/CN=127.0.0.1" >/dev/null 2>&1
printf '%s\n' 'basicConstraints=critical,CA:FALSE' 'keyUsage=critical,digitalSignature,keyEncipherment' \
  'extendedKeyUsage=serverAuth' 'subjectAltName=IP:127.0.0.1' > "$temp/leaf.ext"
openssl x509 -req -in "$temp/leaf.csr" -CA "$temp/local-ca.pem" -CAkey "$temp/ca-key.pem" \
  -CAcreateserial -out "$temp/local-leaf.pem" -days 1 -extfile "$temp/leaf.ext" >/dev/null 2>&1
node scripts/qa-private-split-owner-web-transport.mjs "$temp/local-key.pem" "$temp/local-leaf.pem" "$HDMS_QA_AUDIT_FILE" >"$temp/tls.log" 2>&1 &
tls_pid=$!
entry="$repo/supabase/functions/hdms-split-detour-drafts/index.ts"
grep -Fq 'Deno.serve(makeDraftHandler' "$entry"
# Copy the actual entrypoint next to its imports, changing only bind address/port.
sed 's/Deno\.serve(makeDraftHandler/Deno.serve({ hostname: "127.0.0.1", port: 54389 }, makeDraftHandler/' "$entry" >"$qa_entry"
DENO_CERT="$temp/local-ca.pem" SUPABASE_URL="https://127.0.0.1:54390" SUPABASE_SERVICE_ROLE_KEY="$QA_LOCAL_SERVICE_ROLE_KEY" SUPABASE_ANON_KEY="$QA_LOCAL_ANON_KEY" \
  deno run --no-prompt --no-lock --node-modules-dir=none \
  --allow-net=127.0.0.1:54389,127.0.0.1:54390 \
  --allow-env=HDMS_SPLIT_DETOUR_DRAFTS_MACHINE_CODE,HDMS_SPLIT_DETOUR_OWNER_UID,HDMS_SPLIT_DETOUR_OWNER_ENABLED,HDMS_SPLIT_DETOUR_OWNER_BROWSER_ORIGIN,SUPABASE_URL,SUPABASE_ANON_KEY,SUPABASE_SERVICE_ROLE_KEY,NODE_ENV,CI \
  "$qa_entry" >"$temp/edge.log" 2>&1 &
edge_pid=$!
ready(){ local url="$1" status="$2" pid="$3"; for _ in $(seq 1 90); do
  kill -0 "$pid" 2>/dev/null || break
  [[ "$(curl -sS -o /dev/null -w '%{http_code}' --max-time 2 "$url" 2>/dev/null||true)" == "$status" ]] && return 0
  sleep 1
done; echo "Isolated QA service did not become ready: $url"; return 1; }
if ! ready http://127.0.0.1:54389/ 401 "$edge_pid"; then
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
status="$(curl -sk --max-time 10 -o /dev/null -w '%{http_code}' \
  -H "Origin: https://127.0.0.1:54391" -H 'content-type: application/json' \
  -d '{"action":"listDrafts","limit":1}' https://127.0.0.1:54390/functions/v1/hdms-split-detour-drafts)"
[[ "$status" == "401" ]] || { echo "Unauthenticated preflight was not denied: HTTP $status"; exit 1; }
export BASE_PATH=/hdms_pn NEXT_PUBLIC_HDMS_SPLIT_OWNER_AUTH=EMAIL_OTP NEXT_PUBLIC_HDMS_SPLIT_DETOUR_METADATA=1 NEXT_OUTPUT=export
unset NEXT_PUBLIC_HDMS_DIVIDED_DETOUR_AGGREGATE
export NEXT_PUBLIC_SUPABASE_URL=https://127.0.0.1:54390 NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY="$QA_LOCAL_ANON_KEY"
export NEXT_TELEMETRY_DISABLED=1
cat >"$temp/fonts.cjs" <<'FONTS'
module.exports=Object.fromEntries(Object.entries({
  Prompt:"400;500;600;700;800",Sarabun:"300;400;500;600;700"
}).map(([family,weights])=>["https://fonts.googleapis.com/css2?family="+family+":wght@"+weights+"&display=swap",
  '@font-face { font-family: "'+family+'"; src: local("Arial"); font-style: normal; font-weight: 400; }']));
FONTS
NEXT_FONT_GOOGLE_MOCKED_RESPONSES="$temp/fonts.cjs" ./node_modules/.bin/next build --webpack
PORT=31903 node scripts/serve-pages.mjs >"$temp/site.log" 2>&1 &
bridge_pid=$!
ready http://127.0.0.1:31903/hdms_pn/admin/ 200 "$bridge_pid"
./node_modules/.bin/playwright test -c scripts/private-split-owner-web.playwright.cjs --reporter=line
