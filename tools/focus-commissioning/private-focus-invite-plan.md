# Focus: scoped, expiring invite under /admin

## Why this is separate
#403's PrivateFocusCheckpoint obtains a Supabase session and its Edge handler
verifies a native operator. The chosen link has no login step. Do not replace,
fake or loosen that verifier, and do not consume the separate A/B media invite.
Continue to use the existing Focus validation, geometry fingerprint and slot CAS.
No public publication or writes to canonical operational route rows.

## Next changes, in order
1. Stage a separate private invite grant store. Credentials are random 256-bit
   values with a Focus-only prefix. Retain only SHA-256 hashes. Each grant binds
   exactly one route and direction, has a hard expiry and can be revoked.
2. Add a dedicated runtime without Data API table access. Read/write only via
   guarded functions for the selected route/direction. In the same transaction
   as save, lock the invite grant against concurrent revocation, verify its
   binding/expiry again at write time, and compare the checkpoint revision.
   Avoid direct grants on canonical tables, public projections and other slots.
3. Connect the existing /admin form only when a valid invite is present. Read
   the secret from the URL fragment, remove it before any fetch from that
   path, keep it in memory only, and omit credentials, query secrets and logs.
   Never pass the secret to map providers or analytics. Keep both entry flags
   off by default and leave the native JWT path unchanged.
4. Verify on disposable PostgreSQL, then in /admin under Chromium and WebKit
   from a second browser with the same invite. Only after the pilot route and
   direction are approved, check the exact runtime credentials and release with
   production gates. No test save of an operational record by the assistant.

## Shared-access contract
- No Supabase user login. Keep the browser on the dedicated HTTPS Edge transport;
  the privileged `hdms_focus_invite.checkpoint` RPC remains in a non-exposed
  schema and executable only by the dedicated runtime, never `anon`, `PUBLIC`,
  or `authenticated`. The Edge validates the request; PostgreSQL enforces the
  same link and exact scope before reading or saving. Visiting `/admin` grants
  nothing. The general public display is unchanged.
- First production scope: ปน.2065 A→B only, route
  `D-aa337c1d-536d-47ba-867a-292151263d2e`, geometry revision 3. Recheck
  revision and eligibility immediately before issuance.

## Verification matrix
| Condition | Expected | Evidence (ef928a9, isolated only) |
| --- | --- | --- |
| Invited route and direction; second browser opens saved checkpoint | Same coordinates; stale revision denied | Chromium + WebKit, real handler and TLS PostgreSQL |
| Wrong route/direction, expired or revoked token | No private read or write | Browser and disposable PostgreSQL checks |
| A/B media token, bad origin, unexpected query or oversized request | Rejected before database call | Node fixtures |
| Legacy or public rows and grants | Unchanged; no direct API grants | Disposable PostgreSQL checks |
| Trusted Pages main with or without explicit flag | Unset and non-1 remain disabled | Check workflow configuration and exact release run |

[Integrated evidence](https://github.com/feekuy96-a11y/hdms_pn/actions/runs/47982629071/job/147195333480)
does not establish deployment to the real Supabase project.

## Production gate and rollback
1. Prepare an additive production migration separately from the fixture SQL;
   review ownership, narrow definer privileges, and forbidden role grants in the
   actual PG17 catalog. Do not apply the disposable bootstrap verbatim.
2. Provision only the scoped runtime credential in the Edge secret store and
   verify TLS identity and current database role. Keep the Edge enable flag off
   until verified; no service-role key in the browser and no widened native
   session permissions. Keep the public projection unchanged.
3. Only after the backend gate passes, allow
   `HDMS_FOCUS_INVITE_WEB_ROLLOUT=1` on the trusted Pages release. Confirm the
   deployed SHA and unauthorised denial. No production test save or private
   credential in logs. Issue one expiring link only after verifying scope.
4. To roll back, revoke only the pilot grant and disable the Edge feature first;
   turn off the Pages flag on the next approved build. Do not delete saved
   checkpoints or revert unrelated routes.
