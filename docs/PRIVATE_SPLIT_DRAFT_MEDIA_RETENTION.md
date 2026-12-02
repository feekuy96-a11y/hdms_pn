# Private split-draft photo reconciliation (read-only)

The private split editor and gateway must not delete active photos or decide that a lost response means a save failed. Failed attempts with a definite failure are already cleaned up by the writer when possible. After an uncertain response, keep potentially committed objects; retry the same operation UUID and unchanged payload or reopen to verify. References are private signed URLs only, expiring after five minutes.

Before an owner-only pilot, review an isolated inventory and decide how the operator will monitor quota and stop new writes before exhaustion. Never point a dry-run harness at a production project. For a future reviewed inventory producer, capture one complete listing of the dedicated `hdms-split-detour-drafts-private` bucket and all committed start/end references from `hdms_private.split_detour_directions`. Do not accept partial listings, unrelated buckets, guessed names, or snapshots of only currently open drafts. Keep manifests private. Report missing referenced objects as incidents instead of cleanup candidates.

Take two complete snapshots at least 24 hours apart. An object is a candidate for investigation only if already at least 48 hours old at the first snapshot, unchanged in both, and unreferenced at both. Check immutable storage identity as well as path and modification time. Do not infer identity from a public URL. The planner has no network, SQL, credentials, scheduler, or deletion capability. Its output is not deletion input. Never log private object paths in public Actions outputs.

For a later physical cleanup, require separate owner approval and a separate tested maintenance procedure: stop the private writer, drain in-flight operations, take and compare fresh complete references and object versions, ensure the snapshot matches the expected project and bucket, and have rollback/recovery available. No automatic deletion or hosted configuration is included in this draft.

Run `node --test tests/backend/split-detour-drafts-retention.test.mjs`. Verify the hosted writer separately only after the end-to-end Storage, permissions and owner device gates.
