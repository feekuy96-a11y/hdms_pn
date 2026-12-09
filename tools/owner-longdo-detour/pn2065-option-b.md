# PN.2065 A→B, Option B (not installed)

Owner selected the Supabase-authenticated Edge. Do not add a sign-in screen, inject a provider key into browser code, or reuse another capability. The staged Edge requires an existing nonanonymous Supabase session whose verified Auth UUID matches an explicit server-only allowlist of one UUID. Verify the account provenance before configuring it. Browser-origin checks do not substitute for verified Auth.

## Installation gate

- The one-use SQL from #362 remains separate. If the already-installed RPC matches the exact signature and ACL, do not create the schema again. Run the read-only preflight independently if needed. Do not insert any approvals from CI or a frontend. The database administrator issues an exact revision-3 FORWARD approval with its trusted pin pair, short expiry, and one operation ID; for this path the owner field is the literal prefix `supabase-v1:` plus the separately verified owner Auth UUID. This path cannot consume the older signing path's hashed actor approval unintentionally.
- Owner confirms server REST entitlement, permitted display and free quota; do not set feature flags on inference. Keep `HDMS_LONGDO_FIRST_ROUTE_KEY` in the existing Edge secret only. Edge must use verified gateway JWT plus `auth.getUser(jwt)`, exact UUID and nonanonymous checks. Leave Edge off until qualified. Required server metadata: `HDMS_PN2065_SESSION_PREVIEW_ENABLED`, `HDMS_PN2065_LONGDO_ENTITLEMENT_OK`, `HDMS_PN2065_LONGDO_IMAGERY_OK`, `HDMS_PN2065_SESSION_SITE_ORIGIN`, `HDMS_PN2065_SESSION_OWNER_UID`, `HDMS_PN2065_SESSION_OPERATION_ID`.
- When connecting the owner button, re-use the existing authorized `auth.getSession()` flow, not public browser comparison. Send bodyless POST with that session JWT from the approved Pages origin. Hide outside the intended owner surface, and disable immediately after click; no retry or automatic invocation. Re-use the Longdo-only map renderer; display distance/seconds only if supplied by Longdo's response, never estimate or substitute stored values. On release, one approved request only. Never store the returned route or directions.
- Rollback: disable the new server flag first; revoke the unused exact approval if needed, then hide the button or remove just this separate Edge. No change to A mode, any other direction, previous secrets, route data, or existing display.

## Tests

`node --test tests/backend/{pn2065-session-preview,pn2065-longdo-approval-consumer,approved-detour-longdo-caller,longdo-detour-preview-plan}.test.mjs`

The provider and Auth are intercepted fixtures. Passing this test does not prove deploy, actual license eligibility, browser/Edge connectivity or a real Longdo reply.
