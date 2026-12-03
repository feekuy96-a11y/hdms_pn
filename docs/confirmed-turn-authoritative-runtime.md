# Confirmed turn publication runtime seam (not registered)

Three server-only modules compose the existing confirmed guidance contract into production-shaped
boundaries. They do not add a Supabase Function entry point, database migration, credential, app
caller, production grant or environment flag. The already-applied #279 inert migration is **not**
replayed; its exact table is consumed only when a separately approved role/runtime is attached.

- `confirmed-turn-publication-routes.mjs`: owner POST requires the dedicated same-origin session
  verifier plus a narrow request marker, bounded JSON and resource authorization inside the
  transaction. Review submits the exact existing public step IDs, private draft association,
  current published revision/private fingerprint and expected receipt version. It cannot submit
  coordinates. The server chooses only explicitly saved #232 coordinates for the same ordinal,
  instruction and maneuver; wrong/missing/duplicate steps are rejected. Withdrawal is a separate
  CAS, keeps only the bounded tombstone and works for a formerly public route.
- `confirmed-turn-publication-postgres.mjs`: parameterized one-row lookups (never the full public
  RPC); current eligibility mirrors the deployed public detour predicate. Read the receipt,
  exact permitted direction and explicit public/private traces in one DB snapshot. No reverse
  inference; even a reversed or differently ordered line is not proof. Review uses a serializable
  transaction and expected-version CAS. Bind role, deadline and transactional driver separately.
- `confirmed-turn-publication-snapshot.mjs`: reuse #232 authoritative direction parsing and
  revalidation; the directional splitter and display cleanup now use the same verbatim pure
  helper as the public UI. Build the canonical revision from public detour, direction, geometry
  revision, ordered coordinates, full selected-direction cleaned guidance and its existing
  numbered text/maneuver. Public stable IDs embed that public revision, never private IDs or a
  bare guidance array index. Unknown/revoked/edited/unavailable results emit null.
- The public reader defaults off (both opt-ins require boolean true in a bound constructor),
  GET only, one explicit detour/direction/revision, `no-store` on every response. Never include in
  original public display payload, service worker, stale/offline cache, generic public RPC or legacy
  metadata. #265 already implements cleanup and late-response protections.

## Exact deployment blockers, not reruns

1. Verify current owner-only session/gateway (#273 or approved actual equivalent), narrow review
   role and signed audience/replay handling (#259); reuse device-independent actor, not a new
   browser identity, assumed preprocess header or legacy machine trust. Bind independently
   authorized resource association, noting the catalog found zero genuine reviews. No permission
   changes by this PR.
2. Validate the packaged official Deno/Edge entry once the real restricted channel is registered.
   Pure `lib/detour-directional-guidance.ts` now avoids the old client Action dependency while
   normal web callers keep compatible re-exports. The direction-number contract verifies the
   original citizen renderer, and editing a non-turn item invalidates a previous turn ID without
   renumbering. No inferred reverse turn from single-direction legacy text.
3. Wire a reviewed least-privilege transactional DB adapter and HTTP route; check exact public
   revision/direction identity propagated from the current citizen snapshot, without broad grants.
   Then have the authenticated owner explicitly review one genuine published route/direction and
   confirm the no-store public read/withdrawal in #265. No guessed/migrated confirmations.

Run the new focused Node24 contract test without starting the app or database:
`node --test tests/backend/confirmed-turn-authoritative-runtime.test.mjs`.
Prior #272 proves durable local CAS and #265 proves actual app browser phone/desktop behavior;
they are not repeated by this narrow boundary test.
