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
3. Build Pages with `NEXT_PUBLIC_HDMS_CLOSURE_SANDBOX_HOSTED=1` supplied explicitly
   to authorized main build only, and verify that `workspace=test` mounts only
   the test view; current Pages config does not forward this new flag. CORS
   restricts browsers, not non-browser callers; when enabled the synthetic
   workspace is deliberately collaborative, and it must not accept real data.
4. Authorize activation independently. For verification use this isolated test
   queue only, from two sessions; never post fabricated closures to the official
   notice feed. Check default empty state, exact A/B after reload, stale save 409,
   hide/restore, and untouched ordinary /admin behavior.

Limits: normalized grid only, safe fixed data projection, 8 KiB maximum request,
100 retained rows (including hidden) and 60 successful writes per 15-minute
window. No image writes. The SQL restores only a sandbox row. Rollback: Edge flag
OFF immediately; rebuild Pages with frontend OFF, leave test schema intact.
A reviewed eventually shared test origin/store must distinguish this workspace
from normal public citizen flow. No production deploy/permissions here.
