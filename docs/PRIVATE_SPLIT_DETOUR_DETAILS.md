# Private split detour details (candidate, not deployed)

This is a staff-only supplement to a **previously saved, explicitly split** detour. It does not create a parent route, change public map geometry or guidance, publish anything, touch an old A/B photo pair, or add a login requirement to the old site. Standard forms and read actions remain unchanged. A parent must have `detour_meta.carriageway_type = ASYMMETRIC_DETOUR` recorded by existing save and a recognized travel direction. Legacy records without that explicit marker, including one-way records recorded as a single centerline, are not guessed into scope. A new split route must therefore first be saved in the normal form before this supplemental editor may save. The existing publication/visibility of that parent is not affected by saving the private supplemental details.

## Wire contract

- POST authenticated machine-to-machine to `hdms-split-detour`. `x-hdms-staff-code` is injected only by a private gateway, never typed by staff, sent by the browser, stored on a client, or written in a URL/log. `HDMS_SPLIT_DETOUR_ACCESS_CODE` is a deployment-only value generated from 32 random bytes as unpadded base64url. Missing/malformed configuration fails closed. Use gateway rate limits and coordinate rotation with the controlled local deployment.
- Read: `{action:"read", detourId}`. An eligible route with no supplemental details returns `{revision:0,details:{}}`.
- Save: `{action:"save", detourId, direction:"ab"|"ba", expectedRevision, details:{start,end,line,roadSide:"left"|"right",routeNote?,guidance?}}`. Both endpoints include `coord:[lon,lat]`; line begins and ends at those exact anchors in travel order. AB is A then B; BA is B then A. No geographic side is assumed. The explicit physical road side is saved and returned per direction; a two-way detour rejects reuse of the same side across both directions (409).
- Each endpoint may have `caption` and either `newPhoto:{mimeType,dataBase64}` or `keepPhoto:true`; without either, the slot has no photo. Existing photos can only be reused in their own slot. JPEG, PNG and WebP, up to 2 MiB per image each. Store private paths, never supplied URLs. Reads/saves return `{revision,details:{ab?,ba?}}` with optional short-lived signed `url` at each endpoint; consumers must not persist those URLs or substitute them for record metadata.
- A stale revision, disallowed direction or unsupported parent returns 409. For conflict, first reopen and reconcile. On `saved_reopen` the direction committed but signing failed; reopen. On `save_status_unknown_reopen` a transport fault makes the outcome ambiguous; reopen before retry. Pre-commit upload failure and explicit SQL rejections remove staged candidates best-effort. Never remove potentially committed media on an ambiguous response.

## Release prerequisites

1. Run SQL + function + gateway in an isolated Supabase test environment with wholly synthetic route and images. Confirm ordinary/admin legacy routes and public-facing RPCs do not reveal these records; verify private object policy and that Supabase service-role Storage creates signed URLs and denies direct object access.
2. Serve the admin from a controlled local gateway origin; do **not** CORS-enable a public Pages-to-loopback writer. Bind only loopback, enforce exact Host/Origin plus same-origin fetch, forbid embed and redirects to arbitrary paths, and rate limit. Do not expose a local writer to the LAN. Trust the owner’s OS/user session as the local trust boundary; a shared machine or remote access requires separate OS/gateway authorization. Gateway owns the machine credential and must redact secrets and signed URLs in telemetry. Keep feature disabled without the gateway.
3. Establish a private object reconciliation/retention job before production. A process crash or ambiguous RPC response can leave unreferenced objects; deleting a legacy parent does not cascade into private records (API refuses deleted parent and isolates a reused ID by creation time). The job must compare a private object manifest against committed slot paths plus a safe staging grace period and support rollback/reconciliation. No automated physical deletion is included here.
4. With those gates passed, staged order: migration first, Edge with *no* credential (inert), then provision credential on Edge and controlled gateway, perform smoke using only specifically authorized synthetic drafts, then enable the local form. Revert by disabling the gateway/function access; retain existing private records unless the owner explicitly authorizes a separately scoped deletion.

Verification: Node contract tests and the SQL fixture use synthetic data; the latter runs actual PostgreSQL through PGlite. The fixture models ACL, stale revision, separate private slots, one-way and reused IDs; it does not exercise Supabase Storage HTTP, the deployed Edge gateway, or actual device/production access.

```sh
node --test tests/backend/split-detour-contract.test.mjs
# Point to an isolated @electric-sql/pglite 0.3.14 installation, not a remote DB.
PGLITE_MODULE=/path/to/pglite/dist/index.js node --test tests/backend/split-detour-sql.test.mjs
```

## Owner-only local form (no user login or code prompt)

- The owner opens the local HDMS build at `http://127.0.0.1:<port>/hdms_pn/admin/` on the same trusted machine. Do not bind or forward this port outside that machine, tunnel it, or open a shared browser on it.
- Build with `BASE_PATH=/hdms_pn NEXT_PUBLIC_HDMS_DIVIDED_DETOUR_SAVE=1 npm run build:pages`. GitHub Pages omits the switch; even if present in a build, the browser check only shows the form at loopback. The server must also explicitly enable `HDMS_LOCAL_SPLIT_DETOUR=1`.
- Start `scripts/serve-pages.mjs` with the same `BASE_PATH` and a pinned `PORT`. Set `HDMS_SUPABASE_URL`, `HDMS_SUPABASE_PUBLISHABLE_KEY`, and the machine access code in the launcher environment through a private, non-versioned config. The code must match the Supabase Edge secret and never use a `NEXT_PUBLIC_` name. The local server neither persists operational data nor uses the Supabase service role.
- Open a previously saved split detour through **รายการทางเลี่ยง → แก้ไข → เปิดเครื่องมือวาดแผนที่ → เปิดฟอร์มแยกฝั่ง**. For a new route, save its normal parent draft first. Then save each direction explicitly. Reopening reads from Supabase, and reopening or refreshing obtains fresh short-lived image URLs. This module does not publish any of the private records or replace the existing public detour geometry. Only the current admin profile has access according to the local computer's boundary; other local programs with access to the device are inside that boundary.
- The loopback gateway checks the exact Host, Origin, fetch context, route and method; rejects being embedded, sets no cross-origin allowance and forwards only to the fixed Supabase function. It deliberately has no alternative write transport or auto-retry. Keep the local build and the scripts it trusts current, and use it only on a trusted device. Stop the local listener when it is no longer needed.

```sh
node --test scripts/local-split-detour-proxy.test.mjs
# Owner-mode integration browser tests use only intercepted, synthetic requests.
# The default build intentionally skips the locally enabled test.
NEXT_PUBLIC_HDMS_DIVIDED_DETOUR_SAVE=1 PLAYWRIGHT_BASE_URL=http://127.0.0.1:3400 BASE_PATH=/hdms_pn \
  npm run test:e2e -- tests/e2e/saved-split-detour-local.spec.ts
```
