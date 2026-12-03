# Confirmed turn storage boundary (reference, not deployed)

## Data evidence and placement

The legacy Edge upsert accepts an entire `detour_meta` object; an old payload can replace it. The base SQL feed serializes the full detour row, and the public wrapper filters eligible rows rather than redacting each nested key. Adding private coordinates to that field is therefore neither omission-safe nor private. No legacy migration or public projection is changed.

For the private aggregate, place the bounded optional `confirmedTurns` document in the existing per-direction `hdms_private.split_detour_directions.details` JSONB; do not create another table. The staged private RPC currently replaces that JSONB, so it is **not safe to enable this reference by sending a new key to an existing writer**. A future authenticated write must integrate the omission-preserving transform with revision compare-and-set in the same transaction. Grant/Edge exposure and retention require separate approval.

## Direction and identity

Use the exact existing canonical direction branch and numbered guidance entry shown to the editor, not guessed from geometry order. Legacy advice provides presentation ordinals, not durable step IDs. Compute a versioned fingerprint from route ID, direction, independently versioned routing revision, exact authoritative guidance text, exact travel-order polyline and authoritative step metadata. For old data, derive a revision-scoped ID from direction, fingerprint and existing numbered entry. If production cannot prove the identity, exact trace or direction, do not offer a confirmed Focus coordinate. Neither an operator proposal nor an automatic same-trace suggestion qualifies as a saved confirmation.

Validate only explicit confirmed batches with exact scope and fingerprint, unique numbered eligible turn identities, valid longitude/latitude and a bounded route corridor. Current reference stores at most 60 verified pins and derives marker-safe IDs; future adapters attach display instruction/maneuver from matching canonical guidance rather than duplicating it in storage. A point must fall inside its own travel-order line, and the attached sequence must move forward. Reject projections ambiguous on a loop/repeated trace. Validation never moves or fills a coordinate, rewrites guidance, or renumbers steps. The local planar 25-metre check is an isolated conservative reference consistent with the prototype; a release must verify calibrated GIS tolerances against local routes and staff guidance.

## Updating or reopening

Older clients omitting coordinates preserve current bindings when the authoritative context matches. If route text, geometry, source step identity or routing revision changes, retain the old batch privately as stale and never reactivate it by returning to old text. Only explicit renewed confirmation can create a new current binding. Keep opposite-direction JSONB and both media slots untouched. Do not infer coordinates from adjacent manoeuvres or bind merely by a matching ordinal. This reference intentionally has no clear-all client command.

A later implementation must derive the context server-side from canonical directional data inside the writer's stale-revision contract, merge without erasing media/unknown legacy keys, exclude stale and private data from public reads, and emit only an approved allowlisted projection after independently approved publishing and rollback gates. The current output is reference tests, not proof of a deployed writer. Real browser Focus and production migration are outside this stage.

## Local proof

Run `node --test tests/backend/confirmed-turn-storage-reference.test.mjs`. Provide an isolated PGlite module via `PGLITE_MODULE` to additionally exercise a real PostgreSQL JSONB round trip using only synthetic fixture rows. The fixture is not a migration.
