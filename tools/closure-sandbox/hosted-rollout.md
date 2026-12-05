# Separate hosted closure rehearsal, default OFF

Candidate: existing /admin/?workspace=test. Same origin and UI form components, no
legacy Admin shell mounted in this view. The ordinary /admin path is untouched.
All collaborating browsers share a test-only list; authorization to publish or
edit operational records is **not** granted. Default data is empty. The verified
public closure projection count was zero at check time, so no actual or dummy rows
are imported. A closure's saved A/B position is the synthetic grid selected by
the operator, not a real GPS coordinate. Photos, online map providers, official
feeds, other private drafts and Google Drive are excluded.

## Deploy order (not run)

1. Verify dedicated test capacity and access scope; apply only
   `20261205070000_closure_test_workspace.sql` (private schema and one service-only
   RPC; no existing tables modified). Audit RPC grants and empty store.
2. Deploy only `hdms-closure-test-workspace` with gateway JWT disabled for this
   dedicated endpoint. Configure `HDMS_CLOSURE_TEST_ORIGIN` with the exact site
   origin. Leave `HDMS_CLOSURE_TEST_ENABLED` off pending review. Server credentials
   stay in the Edge environment; the implementation calls only the sandbox RPC and does not query operational tables.
3. The reviewed source switch `HDMS_CLOSURE_TEST_SOURCE_ROLLOUT` in
   `.github/workflows/deploy.yml` enables only the test link in a trusted Pages
   main build. GitHub repository Settings → Secrets and variables → Actions →
   Variables: explicit `HDMS_CLOSURE_TEST_WEB_ROLLOUT=0` overrides the source
   switch on the next build; absent uses the source switch. A value of `1` is
   an explicit opt-in; other unexpected values fail closed. The flag is forwarded
   only by trusted successful same-repository main push CI or manual dispatch
   selecting main; otherwise it is zero.
   The current public Supabase origin supplied by the existing Pages configuration
   is used; the browser app appends just `/functions/v1/hdms-closure-test-workspace`.
   It does not need a complete endpoint URL or any browser secret.
   A separate Supabase project origin would require a later scoped config input.
   Set the Edge-side
   `HDMS_CLOSURE_TEST_ORIGIN` to the actual Pages site origin, not the backend.
   Verify that `workspace=test` mounts only the test view. CORS
   restricts browsers, not non-browser callers; when enabled the synthetic
   workspace is deliberately collaborative, and it must not accept real data.
4. Authorize activation independently. For verification use this isolated test
   queue only, from two sessions; never post fabricated closures to the official
   notice feed. Check default empty state, exact A/B after reload, stale save 409,
   hide/restore, and untouched ordinary /admin behavior.

Limits: normalized grid only, safe fixed data projection, 8 KiB maximum request,
100 retained rows (including hidden) and 60 successful writes per 15-minute
window. No image writes. The SQL restores only a sandbox row. Rollback: disable the Edge gate and verify that the endpoint rejects requests; set the
repo override to `0` or change the source switch in `.github/workflows/deploy.yml`
to `0` and rebuild Pages to remove the UI, leaving the test schema intact.
A reviewed eventually shared test origin/store must distinguish this workspace
from normal public citizen flow. No production deploy/permissions here.
