# Private split-draft Edge/loopback phase (candidate, off by default)

This phase layers on the private tables and service-only RPC. It adds a separate private image bucket, an Edge entrypoint and explicit developer/test tooling. It does not add paths to normal Pages, change the old listener or API, publish any draft, configure a hosted project or load any production data.

## Gate and data flow

- Static build, owner-controlled workstation only. The private server is started explicitly via `HDMS_ENABLE_LOCAL_SPLIT_DRAFTS=1` and `node scripts/serve-local-split-drafts.mjs`; it binds IPv4 `127.0.0.1` exclusively. Build with the separately reviewed front-end flag so this origin serves the matching local UI. Use the same BASE_PATH for build and for the local listener. The normal GitHub Pages URL and standard file server are not configured to use the bridge. External JavaScript is blocked on the private origin; retain the built-in Leaflet basemap and verify any Longdo-dependent UX separately.
- `POST <BASE_PATH>/api/local-split-detour-drafts/` accepts the five reviewed actions only. It requires the exact localhost Host/Origin with the selected port, same-origin browser fetch metadata, explicit `x-hdms-local: 1`, JSON and a loopback peer. Embedded cross-site use is denied. Reads time out after 14 seconds; mutations after 54 seconds. The reader and writer use a two-request active local cap.
- Take the project root HTTPS URL and publishable API key from the isolated project configuration; set `HDMS_LOCAL_SUPABASE_URL` and `HDMS_LOCAL_SUPABASE_PUBLISHABLE_KEY` only in the loopback server's environment. The isolated project must be an explicitly approved test target; this tool is not permission to use the live project. Set a separately generated secret (32 cryptographic random bytes, unpadded base64url) in the server environments as `HDMS_SPLIT_DETOUR_DRAFTS_MACHINE_CODE`. Never use an officer's password or input, nor put the secret in a URL, front-end bundle, public variable or diagnostics.
- The bridge sends the secret in `x-hdms-staff-code` to the fixed `hdms-split-detour-drafts` Edge function. Browser headers, credentials and Origin are not forwarded. The Edge rejects browser-origin requests, unauthenticated callers and bad/absent machine configuration before creating a service client. Only the dedicated RPC and bucket are called; no authorization or endpoint changes on the legacy service. No CORS is offered by either side.
- Private media are keyed by draft/immutable attempt/direction/slot. No client path or URL is accepted. Staging only commits references in the checked PostgreSQL revision. If the second upload fails or an explicit DB rejection occurs, the new attempt objects alone are removed best-effort. On uncertainty after submission, keep possibly committed objects; replay the identical operation ID and payload without reuploading. New reads use 5-minute signed URLs for the private project bucket only. A signing error after commit is reported as `saved_reopen`. The bridge filters unexpected status, response fields and image origins.
- Replaced and ambiguous media remain private and await a separately reviewed reconciliation task. Do not automatically purge old references or point a dry-run runner at production. Do not merge or enable a real writer without a bounded retention/reconciliation policy and proof of staged media behavior.

## Testing and rollback

```sh
PGLITE_MODULE=/path/to/pglite/dist/index.js node --test tests/backend/split-detour-edge.test.mjs tests/backend/split-detour-loopback.test.mjs
deno check supabase/functions/hdms-split-detour-drafts/index.ts
```

The PostgreSQL fixture applies the migrations against an isolated engine and invokes the exact service RPC. It also proves the new bucket's restrictive SQL policy blocks anonymous/authenticated objects while preserving an unrelated old object. Uploads, signatures and ambiguous transport are intercepted; no real Storage HTTP was tested. Before real enablement, verify actual isolated Supabase Edge + Storage path, role/ACL, signing on a real synthetic photo, expired URL rejection, owner browser binding, desktop/mobile workflow and cleanup, then exact CI. No hosted isolated target was available.

Safe rollback is to stop the private listener and disable the specific writer/credential. Retain existing private database rows and objects; never delete historical photos as part of rollback.
