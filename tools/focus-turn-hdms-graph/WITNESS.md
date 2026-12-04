# Monotonic Focus witness, disposable reference only

The production graph has no audited monotonic row versions or durable association membership stamps.
Current values and geometry revision alone cannot distinguish restored values or associations.
The reference obtains the exact scope's legacy and managed link, event segment, and flood identities
plus their versions; it requires both detour-link and event-segment parent membership stamps,
including explicitly initialized empty parents. Missing evidence or overflow fails closed.
Canonical PostgreSQL text preserves bigint versions before hashing, and a capture generation and
selected direction are part of the digest. It never sends the witness or actor to the public.

The reference caps rows at 32 managed links, 32 segments per event, and 256 segments in total;
limit+1 rejects overflow, it never hashes a truncated graph. These caps bound witness composition,
not production latency. An authorized database owner must review indexes and statement deadlines,
full mutation/cascade/association coverage, cutover and safe rollback. Stamp coverage must be
initialized under a new generation without enabling old receipts or deriving history from current
values. No migration, runtime import or production permissions are in this draft.

The PostgreSQL fixture executes exact source SQL units, with synthetic base tables. Separate
read/write PostgreSQL sessions prove a repeatable-read snapshot stays coherent while a later fresh
read changes witness after ABA; a response assembled already cannot be retroactively revoked.
The disposable driver and Node query adapter both use the same reference SQL. Focus #309 still
requires a trusted server transaction transport, true authorized reviewer and audited real-case
approval independently of this evidence.
