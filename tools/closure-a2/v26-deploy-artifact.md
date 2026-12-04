# A2 release artifact from the exact deployed v26 source

This source helper is separate from #322 and contains no private runtime source, credentials, or deploy command. With the approved production operator's exact (not truncated or redacted) v26 entrypoint bytes saved outside the repository, run:

```sh
node tools/closure-a2/build-v26-closure-only.mjs /approved/backup/v26-index.ts > /approved/release/hdms-api/index.ts
sha256sum /approved/release/hdms-api/index.ts
```

The v26 raw UTF-8 source must be 60,048 bytes, SHA-256 `028350da6af52d9c6ea8d12a5d13692c205886d450cf780125e50bfa4c69e290`. This is not the platform's bundle checksum. The closure-only raw source is 70,772 bytes, SHA-256 `2c580fa48f01d66765b2fafbb3c73dc63f5761c9bdd98d13595e9fbae7b3920c`. The fixture runner verified fresh linked-detour and closure contracts (9/9) on these assembled exact bytes, with synthetic/mock providers. No production functional smoke, actual provider or database calls were made.

Bundle only that assembled index plus the two unchanged `closure-import-draft.ts` and `closure-photo-jpeg.ts` files from #313 `2bb24fb` or #322 `c24acf3`. Keep the existing gateway setting and do not configure any flags before approved readiness. Rollback to the saved v26 artifact. Abort if current deployment or source digest changes. This overlay deliberately excludes unrelated main's Longdo and Admin read changes; it is not a substitute for rebasing future full gateway releases.
