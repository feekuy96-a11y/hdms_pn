# Capability-only Sites build overlay
Provision only on the exact existing owner-private Worker Site after accepting the normal Sites hosting terms. The OpenAI Sites build contract uses the string `"d1":"DB"` in the source manifest and packages the source `drizzle/` directory into `dist/.openai/drizzle/`. No Cloudflare account signup, old Supabase login, or separate public endpoint is needed for this storage shape. Use the confirmed private Site ID and preserve its existing audience. The starter/packager supports an owner-private Worker; a static Pages build is not eligible.

From an already-built owner-private Site source with no prior migrations, make the staged build:

```sh
node tools/owner-sites-boundary/native-capability-site/stage-native-owner-capability.mjs "$OWNER_SITE_INPUT" "$NEW_STAGING_DIR" "$VERIFIED_SITE_ID"
node "$OFFICIAL_SITES_PLUGIN/scripts/package-site.mjs" "$NEW_STAGING_DIR" "$ARCHIVE"
tar -tzf "$ARCHIVE"
```

Expected paths include `dist/.openai/hosting.json`, `dist/.openai/drizzle/0000_owner_native_capability.sql`, `dist/.openai/drizzle/meta/_journal.json`, `dist/server/index.js`, and `dist/server/owner-native-capability.mjs`. Never publish fixture IDs/archives. For an existing DB/migration history, add to the existing Drizzle journal instead of using this empty-database overlay. The exact staged source must be pushed to the Site's linked source repository before any hosted save; the local packaging command does not push or publish.

The build keeps the existing Worker entry/data byte-for-byte, so it doesn't change legacy root responses or its native access policy. The verified-owner routing entry must import `./owner-native-capability.mjs` or bundle the same module and inject `createInitialLongdoReservation(env,configuredOwner)`; only pass a subject after the established private-owner verifier. The module does not derive identity from headers or expose any new HTTP route itself. Retain existing feature/provider gates. Rollout/off code should leave the consumed row intact, so extending an approval deadline cannot create a second provider call. Status/read-only traffic never consumes a row.

Keep the one-use flag off by default. When explicitly approved for this one fixed Longdo sample, the flag is `HDMS_OWNER_LONGDO_ONE_USE_ENABLED=1` and exact approved deadline is `HDMS_OWNER_LONGDO_ONE_USE_ENDS_AT` Unix seconds (up to seven days from use). Fresh D1 schema has three values only: a fixed capability SHA-256 hash, an irreversible count of 1, and expiry/deadline. It stores no user identifiers, session IDs, OTPs, provider credentials, route coordinates, documents, cameras or government records. No session table, ciphertext, token or SMTP binding is staged; leave #277 auth storage disabled until separately reviewed.

[OpenAI Sites hosting](https://help.openai.com/en/articles/20001339-creating-and-using-chatgpt-sites) is included on eligible current plans subject to Sites storage/use limits. This package does not assert a Thai storage jurisdiction. One scope writes at most one technical counter row; the D1 check goes to the primary and fails closed on any missing binding, malformed config or service error. Do not activate if plan/location policy disallows even this technical-only storage.
