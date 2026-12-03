# Private road-closure compatibility review (#133)

**Documentation and disposable fixtures only. No migration or deployment.** The examples use `.sql.example` and stay outside `supabase/migrations`. Do not run them in a hosted SQL console or against operational records. The original #133 PR mixed UI and old database changes; do not replay it. The public closure reader (#144) is independent and unchanged.

## Exact production-form candidate (not executable by deployment)

- Candidate: [guard-review.sql.example](fixtures/guard-review.sql.example), still unversioned outside migration discovery. Byte SHA-256 `cb9081d975298e438defb07a6c527dcd9e664b0a6774cefe3ac03574b59f0089`, pinned source `5b9c13418e9f5af8977999169fcdb592a52c7bb1`.
- [Exact native run](https://github.com/feekuy96-a11y/hdms_pn/actions/runs/47054198530/job/144073392169): stock PostgreSQL 17.11, 10/10 groups in network-disabled container. Actual bytes were logged; no timed assumptions or managed connection.
- Transaction-local lock/statement budget (2s/15s) and a nonblocking cooperative advisory lease. Checks for known volatile, parallel-unsafe PL/pgSQL invoker, search path and exact prior/guarded SHA; private RLS, validated RESTRICT event FK and enabled revision trigger; exactly one expected enabled row-level AFTER INSERT or direction/deleted UPDATE binding, no predicate or arguments. After replacement the full binding rows and all non-body function fields must be identical, including owner and ACL; any mismatch aborts the transaction. Covered additional disabled/duplicate binding, RLS drift and lease refusal cases.
- Only the demonstrated trigger-body replacement is eligible for a future separate release. Assign a fresh migration version after catalog and ledger review only when authorized; never replay old schema. Use a single migration lane without other DDL (the advisory lease only excludes cooperating copies). Capture exact hosted pre/post function/binding/ACL fingerprints and check restrictive access/read-only public surface after any separately authorized release. A known already-guarded body means no duplicate apply; unknown drift means stop. Preserve the guard if records have references. This is not authorization to run SQL in production.

## Plan and gate

During final soft-delete cleanup, a concurrent private closure import can reference the event parent. The proposed guard serializes on that parent and retains it when private history exists. It does not alter hard-delete, grant permission, create tables, or activate an import feature. The hardened review sample uses only this exact prior body and accepts just the known guarded body as already applied:

| Body | SHA-256 |
| --- | --- |
| Exact known prior | `42e142d0eca4a3b9eb420093e4aae0b0ac6aa49b4d9133c5be966f1a934cddc1` |
| Exact expected after | `07033600563eed93c3c28e9864861065df417b46be0398f8f6dd5eab8cf93be0` |

It requires the existing private table, PL/pgSQL trigger signature, SECURITY INVOKER, and known search path. It rejects unknown fingerprints, changes only the matching body, and rejects a replacement if the post-change hash or any other catalog field changes (including owner and ACL). The enclosing transaction rolls back eagerly on failure. Inspect new, authorized catalog evidence for drift; never substitute a hash. Only a separately approved and newly sequenced migration may be considered after disposable validation and confirming the target/ledger. Do not reapply the earlier private schema. If the guard is eventually used and private references exist, rollback the dependent import feature rather than blindly removing protection.

## Reproduce without production access

From this directory, on a non-root Linux system with official PostgreSQL 17 and TCP loopback:

```sh
python3 run.py /usr/lib/postgresql/17/bin ./fixtures --historical
python3 run.py /usr/lib/postgresql/17/bin ./fixtures
```

The runner has no DB URL option, strips inherited PG settings, boots a fresh randomly authenticated localhost-only cluster, uses real independent connections (plus a lock observer), and shuts it down after the run. Both commands seed synthetic records only.

The historical SQL was verified in **three clean native PostgreSQL 17.12 runs, 8/8 each**: exact baseline/after and repeat, original FK contention, import-first retention, cleanup-first stale import rejection, cleanup rollback, concurrent update and stale revision, lock timeout rollback/retry, unrelated sentinel and anonymous visibility. The default run adds unknown body, missing table, unexpected SECURITY DEFINER, post-replace rollback, and catalog-preservation checks. The earlier hardened fixture revision `08c471dbdc2c0fcc424b36f7edee356a2636c526` separately passed **9/9 groups on native PostgreSQL 16.16** at READ COMMITTED, including two distinct concurrent backend sessions observed waiting, all negative tests, unchanged catalog/ACL, and retry. [One-off test job and logs](https://github.com/feekuy96-a11y/hdms_pn/actions/runs/47028193225/job/143986252803). The temporary workflow was removed from the draft's final diff. Standard CI does not execute this acceptance matrix; its stock target-minor replay is documented below and does not replace separate hosted release authorization.

That earlier unchanged fixture also passed **9/9 on official PostgreSQL 17.11**, the stock PostgreSQL minor corresponding to the hosted catalog: [native CI job](https://github.com/feekuy96-a11y/hdms_pn/actions/runs/47053748186/job/144071862961). Base image digest `sha256:665dc7b37ac52a17e298511414c21d23ffa4e6a6ef6225b3e5d59c7afb35e994`; temporary container network disabled, fixture read-only, independent loopback sessions and observer used. No Supabase connection. The separate [private import/public notice rehearsal](https://github.com/feekuy96-a11y/hdms_pn/pull/264) also passed exact stock 17.11. No workflow remains in the final diff.

## Integration sequence from main f63449f

1. **Keep the changes separable.** Main `f63449fbaee72ff29218a2271b6c85b98c5672d0` still has a browser-local draft in `components/closure/AdminLocalClosureForm.tsx`; both old private migration filenames are absent on that source branch. Missing from Git does not mean missing from the hosted catalog. Do not cherry-pick #133's shared map, Admin form replacement, or removed public preview. Preserve the existing local draft shape, save/reopen and photos, and the independent redacted #144 public design.
2. **Authorize the database gate separately.** The owner/operator first confirms the intended project, server major and actual migration ledger using authorized read-only catalog checks; confirm private table/RLS, FK `ON DELETE RESTRICT`, current trigger binding, exact expected prior or already-guarded body, invoker/search path, owner/ACL, and required operator privileges. No record contents are needed. If the exact guard is already present, do not apply it again just to populate the historical timestamp. If prerequisites or provenance are unclear, stop. Previous read-only observations are not substitutes for that fresh check.
3. **Release only a qualified guard.** After permission and isolated matching-major evidence, prepare one newly sequenced migration in a separate PR with the same fail-closed checks and unchanged permissions. Authorized operator application, fresh read-only body/metadata and binding checks, and existing public/admin read-only smoke are distinct checkpoints. Do not execute a synthetic fixture, use broad grant/role changes, or reapply the earlier private schema.
4. **Keep the first UI candidate no-write.** Port only private SQL preview/export to a verified operator-only entrypoint or supported trusted loopback tool with explicit local draft disclosure and no network mutations. Production's static `/admin/` and legacy API are not an authorization boundary; do not ship private import/export there, add keys, or reuse the legacy mutation path. If there is no approved operator boundary, keep this portion private QA only and leave current production local draft unchanged. On fixtures, test local draft save/reopen, invalid input refusal, desktop/mobile keyboard/touch, preview content scope, no remote writes, and unchanged published public closure notices. A future real import requires explicit separate approval and a trusted operator action, not an automatic app action.
5. **Rollback:** withdraw the UI and disable any approved import entry point if needed. Keep the guard if private references already exist; restoring the old cleanup at that point can reintroduce the foreign-key failure. Do not delete records, relax RLS, or change #144. Escalate unexpected catalog drift to the operator instead of forcing an install.

[Production deployment rules](../../../PRODUCTION.md) · [Historical PR #133](https://github.com/feekuy96-a11y/hdms_pn/pull/133) · [Public closure PR #144](https://github.com/feekuy96-a11y/hdms_pn/pull/144)
