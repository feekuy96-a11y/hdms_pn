# Private closure import rehearsal (synthetic only)

**No operational import, migration or UI.** `cases.sql.example` must only run in a fresh network-disabled PostgreSQL cluster with a private Unix socket, using synthetic data. Never paste it into a hosted SQL editor. It creates test roles, tables/records and historical guard fixtures, which are disposed with the cluster. The temporary GitHub runner was removed from the final diff.

## What this covers

Current main `9c19d2155db0535d94bab1f2b6404e6b7d914131` still has the legacy browser-local draft and a separate public notice reader. The fixture uses byte-equivalent current #144 migration (blob `8b0a2bc831f690f590b8495ba3463e028162f3e0`), #133 private constraints and trigger, and the hardened #241 cleanup guard. The historical import-core statement decodes one bound payload and uses the existing event primary key with `ON CONFLICT … DO NOTHING`; this example exercises it without building an export UI, never calling publication.

[Exact native run](https://github.com/feekuy96-a11y/hdms_pn/actions/runs/47053204050/job/144070023857), PostgreSQL 16.16, fixture revision `dd155345fb1012846110262d1f46a0b230ed2c16`:
- The valid trial inserts privately, adds no public notice, and disappears after explicit transaction rollback.
- An existing private record rejects overwrite as a no-op, including revision, payload and timestamp. An import referencing a nonexistent parent fails FK.
- A valid insert followed by reversed A/B in the same trial is rejected by the actual geometry trigger and rolls back the whole group.
- Complete public/private, event/link snapshots are unchanged. Anonymous sees only the active published notice, not draft/expired/revoked. Anonymous cannot read private data. A valid insert by the non-staff authenticated role reaches RLS and is rejected. Before-insert validation runs before that RLS check; malformed SQL is not a valid authorization regression test.

### Same minor as hosted: PostgreSQL 17.11

The unchanged fixture `dd155345fb1012846110262d1f46a0b230ed2c16` also passed [on stock PostgreSQL 17.11](https://github.com/feekuy96-a11y/hdms_pn/actions/runs/47053462383/job/144070907462) in the official Debian image resolved and run by digest `sha256:665dc7b37ac52a17e298511414c21d23ffa4e6a6ef6225b3e5d59c7afb35e994`, with no container network, fixture mount read-only, private socket only, and no production connection. This reproduces the import rehearsal, not #241's separate concurrent-session matrix.

## Required before any real release

Latest authorized catalog inspection (metadata only): hosted PostgreSQL 17.11 has both tables, their RLS, the restricted parent FK and private revision trigger, as well as the active cleanup trigger with original body MD5 `04086daf460bfae746a9aff3d61512c8`. Anonymous access matches the public/private boundary. The catalog migration ledger exists but lists none of the three historical timestamps `20261127143000`, `20261127150000`, `20261130150000`; that absence is not a reason to replay private or public schema. No notice or private row was read.

1. Owner/operator confirms intended hosted project, actual ledger/provenance, permissions and target PostgreSQL major, then reproduces the separate #241 hardened concurrency matrix on the isolated target major if needed. This trial already passed on stock 17.11; it is not a hosted Supabase rehearsal. Owner approval is separate for a new sequenced migration applying only the missing hardened guard; fail closed on drift and verify catalog read-only after any authorized application.
2. Keep the actual staff preview unmounted until there is a verified operator-only surface or trusted local tool. A static legacy Admin route or legacy mutation service is not a security boundary. Do not enable a public/private export, new grants or import on the production reader. Keep legacy drafts and public notices unchanged.
3. If future staff writing is independently approved, verify a trusted operator gate, separate no-write preview from explicit submission, retain insert-only conflict behavior and transaction contract, and prove no publication side effect. Any public publication remains a separate approved/reviewed action. In rollback, withdraw the import path first, preserve tables/notices, and retain the guard if private references exist.
