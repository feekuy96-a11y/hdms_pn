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

## Verification matrix
| Condition | Expected | Evidence at this revision |
| --- | --- | --- |
| Invited route/direction, save and reopen | Same saved coordinates; stale revision denied | Node fixture |
| Wrong route/direction, expired or revoked token (including after preview) | No route read or write after denial | Node fixture |
| A/B media token, bad origin, unexpected query or large body | Rejected without touching data | Node fixture |
| DB runtime, grant operations, expiry/revoke race and normal legacy writes | Exact scope, no deleted/public/canonical modifications | Pending disposable real PostgreSQL |
| /admin fragment handling and desktop/mobile save/reopen | No login or leaked token; no citizen UI change | Pending integration and CI |

The test gateway is not mounted. The mock grant decision is not proof that a
production service, database runtime or live link is ready.
