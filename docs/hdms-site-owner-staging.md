# HDMS-PN: staged single-owner write guard

This draft adds a server-only default-off guard to the existing admin write handler.
It does not alter production, accounts, roles, RLS, the current `/admin` startup, or
public reads. It neither activates a policy nor sends a sign-in link.

In an isolated HDMS project only, `HDMS_SITE_OWNER_ROUTE_STAGE=1` gates the
existing route upsert/delete/restore, incident or detour status, timeline,
event–detour link changes, mitigation projects, highway layers, map styles,
offices, system settings, media upload/cleanup and job list/retry using the existing browser session and `HDMS_SITE_OWNER_USER_ID`.
Missing/invalid config fails closed for these actions when the flag is set.
Do not set this flag in production until the same-site smoke is ready. A separate
opt-in build flag, `NEXT_PUBLIC_HDMS_SITE_OWNER_STAGE=1`, mounts an account panel on
the existing `/admin/` URL, asks for an email link without creating an account,
and checks verified status using the read-only action. Ordinary builds do not
mount it, and the server status action returns 404 with its staging flag off. This is not whole-site protection: the report nudge and broad private data reads still need separate caller
mapping and rehearsal. The usual public reads are not gated by this flag.

The browser does not call the privileged queue worker directly. The admin
forms and the two-minute database schedule both use
`syncReportingRowAction`, and full admin reads also wake pending jobs.
Do not put the shared nudge behind a browser-only owner check or distinguish
the worker by the literal heartbeat body. A later separate worker change must
verify server authority, preserve queue/trigger semantics and prove an
owner save still reaches the existing Drive/Sheets destinations. This stage
does not touch those destinations or broaden access.

## Central permission path for management buttons

Use the existing controller in `app/actions/doh-actions.ts` and call
`invokeHdms` in `lib/hdms-api.ts` for admin writes handled by the action API.
Each existing action keeps its selected record, validation, storage target
and confirmation behavior. The shared server module
`supabase/functions/_shared/hdms-site-owner-guard.mjs` decides which fixed
operations require an owner and verifies the live Auth session before any
privileged read or write. Don't add button-local permissions, reuse this
guard for public reads/worker identity, or add a direct write fallback.
Register new admin commands explicitly and cover add/edit/read-back and
cancel/confirm delete with synthetic data before release.

## Activation contract for the next slice

- Bind the server-side guard to the **HDMS-PN project's** native Supabase Auth
  client and one exact project-local Auth user UUID, supplied by server config.
  Do not share the separate PN Weekly project's UUID, issuer, or session. Do
  not derive the owner from an email, user metadata, URL, or browser storage.
- The guard uses [Supabase Auth getUser(jwt)](https://supabase.com/docs/reference/javascript/auth-getuser)
  to verify each caller's bearer access token. A false result must never authorize
  a mutation; keep handlers unavailable on the staged path until configured.
- Keep existing reads public as appropriate. For each protected writer, put
  the authorization check before service-role work and preserve the existing
  validation, payload, selected row, confirmation, and read-back. Before
  calling the rollout complete, audit other Edge functions, database RPCs,
  Storage operations, and direct-table paths that could bypass the guarded writer.
- Keep the `/admin/` shell and sign-in panel usable on the current URL before
  owner verification. Load the private workspace only after verification in
  the eventual protected mode. Do not block public reads or the sign-in panel
  behind a successful admin data query.
- Verify staging on desktop/mobile with isolated sample data: unauthenticated
  and wrong-account writes denied; owner add → edit → save/read back →
  cancel delete → confirm delete removes only the sample. Production deployment,
  account setup, and writer cutover are separate steps; don't turn off a guard
  by silently routing protected writes to an unguarded handler.

Run the isolated tests with `node --test tests/hdms-site-owner-*.test.mjs`.

## Admin startup and read cutover (not enabled)

Separate opt-in flags `HDMS_SITE_OWNER_READ_STAGE=1` (Edge) and
`NEXT_PUBLIC_HDMS_SITE_OWNER_READ_STAGE=1` (client) are rehearsal-only.
The Edge flag verifies the three workspace reads using existing user
credentials and RLS, not a service-role read. The client flag stops the
full-data fallback; the public fallback is untouched. This does not
modify any database access. In the rehearsal build, the same `/admin/`
URL keeps its account panel available before authentication, mounts the
workspace only after verification, and discards that workspace's separate
query cache when verification is lost.

The admin page bootstraps with `getSystemDataAction`, then populates the
operational and static GIS caches. In-session refreshes use the two split
admin actions; `DetourPointPhotoPreview` also uses the operational read. The
legacy browser transport can fall back to the full database RPC when the
Edge network fails. The public read and its fallback deliberately use the
separate public projection. A guard on the admin page or Edge alone does
not change database permissions: read-only production catalog inspection
confirmed the existing full RPC execute grants for `anon` and
`authenticated`, and separate table SELECT policies. It did not request
private records or establish which existing records are visible. This release
must not claim that all private data is protected by the write stage.

Before activation, rehearse the following in a disposable project:

1. Verify the shell and current read/cache behavior with staging off. In the
   protected mode, verify that the shell is usable before sign-in, but the
   owner workspace (including caches and photo preview) loads only after
   verified ownership; restore that behavior on sign-out/session expiry.
2. Test only synthetic public and draft fixtures. Confirm the owner gets the
   intended records and wrong-account/no-session requests do not get drafts.
   Test the direct RPC/table grants as well as Edge and its outage behavior.
   The protected browser path must not fall back to legacy private reads.
3. Verify citizen reads both with Edge and with its ordinary public-only
   fallback. They must still show the published fixture, never the private
   draft. Keep the scheduled report nudge independent of browser sign-in.
4. Compare the previous and staged web/Edge versions, database permissions,
   and rollback order before changing any production setting. If the owner
   cannot load the workspace, roll back the affected release only via an
   already authorized protected route; do not restore by making private
   records or writes public. Mark migration, CI, live deployment and live
   verification separately.

## Production status check before any access cutover

This change does not set any release variables. The main Pages workflow
recognizes `HDMS_SITE_OWNER_WEB_ROLLOUT=panel` or `protected`; any other
value leaves the existing site unchanged. Do not choose `protected` yet.

1. Record the existing Pages SHA and the active `hdms-api` version before
   deploying matching code with all flags off. Check the allowed exact
   `/hdms_pn/admin/` Auth redirect and project-local, verified account first.
2. When ready to verify the real callback, enable only server
   `HDMS_SITE_OWNER_STATUS_STAGE=1` alongside the server-owned owner binding
   and use Pages `panel`. This adds an owner-status result only: no private
   rows, no new writes, no change to the report worker, and no forced lockout.
   Verify account sign-in and sign-out from the actual admin URL without
   editing records. If it fails, remove both opt-ins and restore the
   preceding Pages/Edge configuration; leave all RLS and business data alone.
3. Treat this check as an intermediate state, not activation. A production
   catalog check found write grants but no permissive anonymous write policy
   on the reviewed HDMS tables; ten of those tables also have a direct
   anonymous SELECT grant with RLS. The full and display RPCs are
   security-invoker and still executable by anonymous and authenticated roles.
   Grants do not establish visible rows. Use synthetic fixtures to check the
   public and private projections, alternative write paths and the report
   scheduler before enabling the protected release. Do not probe private
   production rows, remove an existing grant without identifying its caller,
   or present the panel-only stage as a complete access cutover.
