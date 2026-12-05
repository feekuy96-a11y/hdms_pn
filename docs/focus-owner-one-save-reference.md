# Focus: one explicit owner Save for a verified point

This review-only draft is stacked on #310 and is not mounted. A protected owner host
would supply the exact current reviewed scope and explicit coordinate (picked by the
owner or entered in the two fields), with the direction and maneuver shown. The single
Save action is explicit confirmation and publishes that point after an acknowledged
atomic commit. No other publish button, automatic draft promotion, inferred point,
geometry snap, arbitrary vertex or lookup is included. Citizen still uses the ordinary
#309 no-store projection from the already-defined release path.

The server command uses exact current public/private direction, selected step identity,
kind and guidance, canonical public revision, bound witnessed staff fingerprint, receipt
and private CAS versions, verified owner and scoped association in one serializable
transaction. Uses the existing #232 corridor/order validator without substituting a
computed coordinate. Scope/authority/witness/CAS failures deny before write; both the
private confirmed point and public receipt must commit or roll back together. Previously
published points remain published only if current; other confirmed-but-unreviewed points
remain private. Other direction and legacy data are not touched. If the prior private
batch is stale/unverifiable, the command refuses rather than overwriting other points.
If save outcome is uncertain, reopen the latest draft before trying again.

Evidence is synthetic only: exact Node selector/parser/validator/projector tests with a
transaction fixture, plus independent disposable PostgreSQL proof of paired CAS and
rollback. This does not prove delivery through a real runtime transaction connector;
no owner coordinates were requested or used. Before rollout, require the protected
owner host, audited #309/#310 history coverage, authenticated association and a real
atomic production transport with both CAS mutations under one transaction. No hosted
schema, roles, flags, or configuration are changed by this draft.
