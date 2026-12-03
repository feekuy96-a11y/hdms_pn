# Private road-closure compatibility review (#133)

**Documentation and disposable fixtures only. No migration or deployment.** The examples use `.sql.example` and stay outside `supabase/migrations`. Do not run them in a hosted SQL console or against operational records. The original #133 PR mixed UI and old database changes; do not replay it. The public closure reader (#144) is independent and unchanged.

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

The historical SQL was verified in **three clean native PostgreSQL 17.12 runs, 8/8 each**: exact baseline/after and repeat, original FK contention, import-first retention, cleanup-first stale import rejection, cleanup rollback, concurrent update and stale revision, lock timeout rollback/retry, unrelated sentinel and anonymous visibility. The default run adds unknown body, missing table, unexpected SECURITY DEFINER, post-replace rollback, and catalog-preservation checks. The new wrapper is in review; the historical native evidence does not certify it. Standard repo CI does not run this acceptance matrix automatically.

[Production deployment rules](../../../PRODUCTION.md) · [Historical PR #133](https://github.com/feekuy96-a11y/hdms_pn/pull/133) · [Public closure PR #144](https://github.com/feekuy96-a11y/hdms_pn/pull/144)
