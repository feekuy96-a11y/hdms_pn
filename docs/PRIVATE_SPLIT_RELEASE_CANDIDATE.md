# PDCA: private split-detour candidate

## Plan
Keep production public reports and the existing Admin workflow as-is. Reuse standard map controls in the selected side only (A→B or B→A), preserve four distinct endpoints, and keep approved URL anchors in travel order. Do not expose a write path on Pages.

## Do / Check
- This source draft consolidates #207, #210, #211, #213, #216, #218 and #219 on current main. #205 is already deployed as three empty, protected tables. Do not rerun it or do a bulk migration push: repository 20261202142500 corresponds to hosted record 20261202145834.
- Validate the exact integrated SHA in normal repository CI and a disposable real Supabase PostgreSQL + Storage flow, both desktop and touch. Save reverse first, reopen, save forward, reopen, check all four photos and metadata, clear one side only, deny unauthorized URLs and direct calls, and check expiration/replay. Add direct drag of an existing point on desktop and touch; earlier scoped test proved add/midpoint and routing rejection, not this action.
- Keep optional metadata checked at the database adapter, at the owner-only bridge and in the browser. Earlier independent tests missed that the bridge dropped persisted fields when reopening. Retain its regression in CI/real Storage job.
- Verify no privileged material in the static bundle. The hosted write path stays off until owner device access, isolated media reconciliation/quota policy and rollout controls pass. For rollback stop only the private writer while retaining its committed rows and photos. Do not delete without a separate reviewed decision.

## Act
If any gate fails, keep the legacy form live and the candidate off; fix the first demonstrated cause, add a regression and rerun the exact build. Report CI, deployed SHA and actual behavior separately. Saved-photo interchange is intentionally blocked (no cross-slot proof); do not suggest deleting photos to bypass the guard.
