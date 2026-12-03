# Inactive public Focus turn mount seam

## Current branch

This change does not read or write hosted data. The existing map and A/B behavior are unchanged.
The closed seam is in `components/map/useLongdoFocusLayer.ts` (additional independent layout effect);
`public-focus-turn-lifecycle.ts` accepts only an injected source. No page or production caller supplies
one. The build flag `NEXT_PUBLIC_HDMS_CONFIRMED_FOCUS_TURNS` is off unless set to exactly `1`;
nothing is put in the build/deployment workflow. No environment flag alone can make a request.
The pure contract in `lib/public-confirmed-turn-projection.ts` is the exact #234 proposal.

One public detour and direction at a time. The detour must already be in the filtered citizen
snapshot; closed or unknown scope never bypasses that authority. Do not use an inferred reverse
line even where the old focus can draw it. Its existing renderer remains unchanged. A future renderer
must own a separate non-editable layer and rows with its own removal callback, never neighboring
route layers. Cleanup aborts and drops late results on target/direction/current public revision changes,
exit, unmount, offline/hidden or a provisional 12-second upper lease. No browser cache, retries,
service worker, reconnect fallback, refresh from old responses, or change of A/B/pan/zoom/traffic.
The phase candidate starts one lease; decide revalidation and revocation lag before enabling it.

## Smallest safe next production decision (not implemented)

- **Authority:** who can publish and revoke confirmed turns for an already-public route using an
  approved authenticated staff path across devices? Existing anonymous legacy writer cannot grant
  approval. Private D2 ids must never imply a mapping to public detours. Until a reviewer explicitly
  chooses the public route, allowed direction, and exact confirmed points, publish nothing.
- **Record required:** a persisted authoritative association scoped to exact public detour ID and
  direction plus the exact public guidance/ordered-line revision and reviewed #232 private context
  and coordinates (including point identity). Review is separate from private confirmation.
  Persist a revisioned active/revoked state (or equivalently another authoritative view with the
  same guarantees); changes to either scope, line, instructions, or approved point invalidate it.
  With the database owner decide where it lives, who can write it, and whether this composes with
  the existing transaction. Do not place raw private data in existing `detour_meta`.
- **Public endpoint design:** prefer separately reviewed uncached read, atomically intersecting the
  same active/non-Draft/non-deleted citizen visibility predicate as
  `doh_get_public_system_data_display_rpc` and the current exact direction/revision/review. From the
  same current snapshot obtain canonical public step IDs/ordinal and verified coordinates. Use strict
  allowlist and `no-store`; do not route public reads through generic staff actions or use staff keys
  in the browser. Main payload, existing fallback and offline behavior need not change; on those
  unsupported contexts omit markers. Never turn cached route visibility into permission to show
  previously revoked points. Define upper bound for an already open warm view and revalidation
  on focus entry/direction change before release.
- **App caller once ready:** construct independent current context from the authoritative public
  snapshot in `components/public/usePublicDashboardData.ts` and propagate only to public Focus
  in `app/page.tsx` / the shared map and `useLongdoFocusLayer.ts`. Connect the shared #230 read-only
  presenter and `GisFocusModeBar.tsx` as one lifecycle; never supply drag handlers. A second narrow
  candidate can integrate the presenter with fixture transport, but cannot make live markers
  supported until the authoritative association and actual transport exist.

## Verification

Run `node --test tests/unit/public-focus-turn-lifecycle.test.mjs`. Validate actual release later with
isolated #232 → approved publish/revoke → public read → real app Focus on both desktop/mobile.
Repeat current revision/direction switches with delayed responses, old payload, withdrawal while
warm, offline and tab hidden, and check existing #239 linked flood labels/A-B/zoom/traffic untouched.
Disable the public flag independently on regression; legacy navigation cannot depend on this seam.
