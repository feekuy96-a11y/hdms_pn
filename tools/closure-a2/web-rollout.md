# Activate the closure web feature only after the operator path is verified

The build defaults OFF. Pages bakes the feature into the static bundle only when the authorized repository variable `HDMS_CLOSURE_WEB_ROLLOUT` is exactly `1` and the build targets `main` (CI push or manual main dispatch). This change neither sets the repository variable nor activates the separate Edge setting.

## Hard activation prerequisites

- Verified hosted Edge/canonical schema and active citizen public reader; no unauthorized production writes in smoke.
- A valid Supabase Auth **session in HDMS’s browser context** for the approved operator. `lib/hdms-api.ts` forwards the existing browser session token, if any; `lib/supabase/client.ts` only constructs the browser client; `app/login/page.tsx` deliberately returns 404. Neither the project/dashboard account, a verified email, nor the existing public `/admin` URL creates an app session.
- The verified account owns the narrow approved `road_closure_editor` role and protected `road_closure_publish: true` permission. Do not turn on the web build to work around a missing session or test with actual publish actions.
- If no verified app-session source exists, keep this disabled. Review a closure-only first-time handoff through a supported Supabase Auth flow from the HDMS origin, then reuse its normal existing session; do not add a routine prompt to existing admin workflows, copy dashboard tokens, infer authentication from an email, or consult request-body role fields. This design decision is separate from this flag-only change.

## Rollback

Set `HDMS_CLOSURE_WEB_ROLLOUT` to `0` (or remove it) and run/publish a new authorized Pages build of `main`; the previously published static bundle is not changed by editing a variable alone. If activation must be stopped immediately, separately disable the Edge publication switch through the authorized backend channel so cached UI cannot publish while Pages rebuilds. After publishing the rollback bundle, verify the action is no longer shown and legacy admin/public behavior still works. Do not delete records, retract unrelated notices or undo database changes as a flag rollback.
