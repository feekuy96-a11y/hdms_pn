# Direct Focus on the existing /admin detour map

This review-only path removes the incompatible private split-draft association.
The current shared map's exact published route and A→B/B→A direction provide only a
scope; owner chooses a published guidance step and explicitly enters its actual
coordinate. The control mounts on the existing admin Focus map, default off, and
never takes the existing auto-focus coordinate as an operator-selected point.
There is one Save/confirmation, no secondary screen or publish step.

The dedicated Edge source factory reuses the protected existing Supabase getUser
flow, server-owned Focus capability, exact origin, and per-operator route+direction
grant under the same database transaction. Its reader and writer depend on an
authoritative monotonic witness in that transaction, not on old draft or route
geometry matching. First Save allocates only the direct private slot and receipt
for that selected route/direction. Existing direct points are retained only after
their current validation; an invalid older vector remains private and is not erased.
Unconfirmed/foreign/wrong-kind/stale/unknown requests fail closed; public reader
reuses the existing Focus wire and no-store behavior, with no owner metadata.

`tools/focus-direct-owner-reference/stage.sql` is one additive, private schema
candidate only (not auto-run). It creates no runtime/public grants or backfill.
The parameterized actual PostgreSQL adapter performs both compare-and-set writes
under the same transactional transport. A partial insert raises and must roll back.
Do not deploy the factory until Lead verifies the independently scoped credential
and same-user grant, the actual DB transport (no transparent retries after uncertain
commit), all current graph witness coverage/initialization and required route read.
No production migration, flags, runtime role grants, paths, or user data applied here.
Existing split draft, closure, Longdo and citizen behavior remain unchanged while
disabled. No old verification or new user confirmation screen is used.
