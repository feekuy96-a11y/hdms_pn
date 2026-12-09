# HDMS-PN one-time device pairing (staging only)

The existing `/admin/` URL holds a browser-generated, nonextractable P-256 signing key.
Only the public code is displayed for a separately verified owner to approve. Nothing
in the browser creates bindings in the ledger. An approved browser signs a fresh,
45-second challenge; successful exchange consumes it atomically and creates a ten-minute,
in-memory-only HDMS token. Admin requests send this token via their existing dispatcher
and never auto-retry failed mutations. Supabase policies and existing action bodies
are not modified. PN Weekly access, database and tokens are intentionally separate.

## Verify before considering release

- Run `node --test tools/hdms-device/device-auth.test.mjs`. Run the ledger
  test with `HDMS_TEST_PGLITE=/absolute/path/to/pglite/dist/index.js node --test
  tools/hdms-device/ledger.test.mjs` against a disposable local PGlite instance only.
- With Chromium available, run `node tools/hdms-device/browser-fixture.mjs`
  (optional `HDMS_TEST_CHROMIUM` path). This uses intercepted fake-origin HTTP and
  exercises the production browser and Edge helpers, not the full admin UI.
- The ledger script is staged outside migrations; do not apply it independently
  or use with an automatically deployed Edge version. Verify exact source, Edge environment,
  caller origins, and appropriate deployment/rollback order on an isolated DB and Edge.
- Require explicit verified owner approval of the browser public code. Verify P-256
  encoding and compute lowercase SHA-256 over its exact base64url text before inserting
  using parameterized SQL into the private device table. Never receive or copy a private
  key. Establish an authorized operator, approval record, revocation, and recovery plan
  before enabling. Revocation of a row blocks subsequent checks but cannot undo operations
  already accepted by the dispatcher.
- IndexedDB boundaries are web origins, not directory paths. Inventory all executable
  content hosted on the same GitHub Pages hostname before deployment; nonextractable does
  not mean same-origin scripts cannot sign. Verify the allowed HTTPS origin, CSP, script
  supply chain, and unrelated applications on the same origin.
- Inventory any direct Supabase admin grants and private draft reads as well as other Edge
  dispatchers. This patch protects only `hdms-api`; Focus/hosted test functions each retain
  their own independent, narrow scopes. Do not expand anonymous grants to make pairing
  work. Existing privileged read grants must be reviewed separately.
- Pair Chromium and WebKit on a staging origin; verify refresh, restart, no key export,
  first-time approval, expired/revoked session, and CRUD with one synthetic record and
  a public display regression. Exercise maps, routes, and geocoding on the public pages:
  the draft only allowlists the public display RPC, so any still-public routing proxy
  dependency must be explicitly classified before release.
- Make CI aware of the staging pairing fixture rather than restoring unauthenticated
  writes for tests. No test, SQL, or browser step here authorizes production changes.
