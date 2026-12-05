# Focus approval bound to monotonic history — unmounted candidate

This draft extends #301's exact current map read and #293's protected review/storage
adapter without introducing any runtime caller or changing exported public shape, UI, flags,
SQL migrations, role grants, existing private tables, or live data. #301 still requires a
strict positive geometry revision. That current-value scope is deliberately unchanged so
the public request and map contract remain identical.

The #293 storage adapter now requires `readEligibilityWitness({tx,key})`, a trusted,
server-only dependency under the **same** transaction as read/review of the exact resource
and direction. Return the lower-case SHA-256 of a complete authoritative monotonic history
witness, or null. Do not hash timestamps, current values alone, client data, or an inferred
legacy history. The digest must conservatively invalidate every qualifying mutation
and preserve association-membership tombstones, including absent→added→absent.
Keep the canonical eligibility check and the authoritative #232 staff validation.
An unconfigured binding, invalid witness or mismatched old review denies rendering/approval.

A domain-separated digest binds that witness to the already verified private staff
context fingerprint. Both the current public reader and the owner's preview/approve
comparison now use this bound fingerprint; a stale preview cannot approve after
the witness advances, even when the public revision is unchanged. Only the digest
uses the existing `staff_context_fingerprint` storage field; old receipts are not
backfilled or made visible. Authorized withdrawal remains possible if the route is
no longer eligible. The public projection never sends the witness, actor, draft
identifier, raw staff fingerprint, or history metadata.

PDCA verification:
- Focused Node tests exercise the unmounted routes and SQL adapter with a transaction mock:
  real projection, no-store, current approval #2, restored identical public scope/changed
  witness, stale preview denial, fresh review, legacy receipt and missing/invalid
  binding denial, authorized withdrawal, off flags. They are not an actual DB transport.
- Exact #305 fixture/test driver copied unchanged: standalone disposable PostgreSQL 16
  source graph and two-session ordering, by executing checked-in SQL definitions. It is
  reference-only, not runtime binding or a migration; never run it against Supabase.
  #304 separately proves receipt/absence-membership edge cases with synthetic tables.
- Isolated #301 static app verifies desktop and mobile/touch against a mocked HTTPS
  reader (current, stale, withdrawn, offline and exit). This remains a browser interface
  test, not a live authority or provider.

Release is blocked: a reviewed production server must implement verified owner scope,
a bounded canonical witness in the same transaction, join/epoch/membership coverage for
every qualifying write, transport retry/conflict policy and a real owner-approved
published point. No deploy/merge or production enablement is proposed by this draft.
