# Private split owner web UI (candidate, off by default)

The existing /admin/ and single-line editing remain unchanged. Only choosing the split form for a new detour can enter this separately gated sign-in. A browser session is not authorization: the app waits for a verified Edge read and sends the current credential on every private request. Unauthorized, expired, disabled, or unverifiable requests never expose the side editor and do not fall back to the legacy save action. Returning explicitly to the single-line form remains possible.

## Build and rollout prerequisites

- No deployment workflow sets `NEXT_PUBLIC_HDMS_SPLIT_OWNER_AUTH=EMAIL_OTP` in this draft. Treat this as a UI/test opt-in, not a security boundary. The existing owner-loopback test/bridge path is unchanged.
- Before a release, confirm the intended Supabase project already has the owner's verified user identity; the Edge must separately verify the bearer credential, the preapproved immutable owner UID, and the allowed origin. No browser field, local storage, or public build flag may grant access.
- Verify the approved project delivers a **numeric email code**, not a magic link, before choosing this mode. This form cannot handle a magic-link callback. Requesting a code uses `shouldCreateUser:false` and does not create a new user. Verify provider abuse limits/delivery for the real owner separately; tests never send mail.
- The owner session uses a distinct Supabase storage key and is not reused by ordinary HDMS calls. Same-origin scripts can still access browser storage. Review all scripts/services on the entire allowed production host, including other paths, or use a dedicated trusted origin before enabling. Do not expose service-role secrets to the static site.
- First qualify the browser and backend in a disposable real Supabase stack with a synthetic owner and a synthetic unauthorized identity, then re-run four-photo private Storage ACL and native touch qualification on the exact integrated SHA. Keep the feature off until configuration is explicitly approved.

## Browser test

Use the existing static Playwright runner. Run default-off and an isolated build with `NEXT_PUBLIC_HDMS_SPLIT_OWNER_AUTH=EMAIL_OTP`, `NEXT_PUBLIC_SUPABASE_URL=https://split-owner-fixture.example.invalid`, and a synthetic publishable value; intercept all auth and Edge requests. The focused spec tests boot, read-only authority probe, refresh, denial, expiry, logout, and return to the normal form. It does not establish real email delivery, owner entitlement, or hosted readiness.
