# Focus commissioning package (review before apply)

Focus starts disabled. Nothing here changes the existing
`hdms-api`, public write grants, existing sessions, legacy data, or an account's existing role.
No split draft link or historic point import. The existing Supabase session is reused; there is no separate login. The operator's Save
is limited to the validated point and selected direction.

## Qualification order

1. On a disposable PostgreSQL instance, run the catalog-only `tools/focus-commissioning/preflight.sql`
   and the existing isolated hosted Focus QA against the exact revision. A true `shape_ok`
   only confirms expected objects and no collisions. Verify the four graph dependencies,
   RLS and eight `ALWAYS` witness triggers. Measure lock hold time and concurrent graph writes
   in staging: `tools/focus-commissioning/install.sql` locks four shared relations, and a
   lock acquisition timeout does not cap how long acquired locks are held. Do not apply
   this installer or the #319 reference SQL to production as part of qualification.
2. Qualify the writer in staging first. The installer declares `hdms_focus_runtime` and
   `hdms_focus_reader` as NOLOGIN; they cannot be used as connection credentials as-is.
   A separately approved transport must prove its effective `current_user` matches the
   adapter's pinned runtime role, and verify the database, certificate and host. Compare
   effective grants, including PUBLIC. If it cannot satisfy the contract without an
   elevated credential or wider grants, stop. This document does not authorize a role
   change. Keep credentials in scoped secrets, never in Pages or logs.
3. Using the existing `/admin` Supabase session in staging, qualify one explicitly scoped
   route and direction. The operator must have the existing server-verified capability
   and matching scope, and the route must have saved geometry for that direction. The
   browser editing the route may not grant itself capability. Check that a valid Save
   affects only the selected point and direction, while an absent session, wrong or
   revoked scope, stale revision, missing reverse geometry or missing witness writes
   nothing. Keep network/database failures fail-closed; do not retry an unknown commit.
4. Any production owner rollout is separate from reader rollout. Review the exact SHA,
   measured locking impact, actual authorized session, scoped transport and rollback first.
   For owner-only release leave the public reader unmounted, the public server control off,
   `NEXT_PUBLIC_HDMS_CONFIRMED_FOCUS_TURNS=0` and the public read origin empty. Do not let an
   existing GitHub variable override those public-off values. Verify the production assets
   and read-only page without submitting real data on the operator's behalf.
5. Qualify the distinct public reader later, with a separate approved release and credentials.
   Confirm it cannot write; no point appears without an authorized saved receipt, and stale
   or invalid receipts don't appear. Shared Edge runtime secrets do not isolate a compromised
   runtime. Do not publish staged records or use the owner credential in the reader.

To contain an incident, disable the affected server control and roll back only the relevant
Pages feature. Keep private tables, stamps and receipts for diagnosis; do not drop or
reinitialize them. Withdrawal of an already visible receipt requires a separate review.

Private application reads use coherent REPEATABLE READ transactions, writes SERIALIZABLE;
the DB adapter never retries an unknown commit. Candidate SQL records detour, legacy/linked
flood status, event association membership, and all relevant old/new keys in the same
write transaction. In the digest, `0` is a baseline only after the unique coverage generation
and eight triggers have been checked. A joined event row itself is not a dependency in the
verified graph: rows join through links and segments. Caps: 32 links, 32 segments/event,
256 total; over-cap or missing references hide the affected receipt. Conservative graph
stamps intentionally expire approvals after changes in matching relations. It does not
expire the unrelated fixture route.
