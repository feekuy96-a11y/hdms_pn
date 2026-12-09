# HDMS-PN: staged single-owner write guard

This change adds and tests the guard only. It is not imported by a request handler.
It does not alter production, accounts, roles, RLS, the current `/admin` startup, or
public read paths. It neither enables any writer nor sends a login link.

## Activation contract for the next slice

- Bind the server-side guard to the **HDMS-PN project's** native Supabase Auth
  client and one exact project-local Auth user UUID, supplied by server config.
  Do not share the separate PN Weekly project's UUID, issuer, or session. Do
  not derive the owner from an email, user metadata, URL, or browser storage.
- The guard uses [Supabase Auth getUser(jwt)](https://supabase.com/docs/reference/javascript/auth-getuser)
  to verify each caller's bearer access token. A false result must never authorize
  a mutation; keep handlers unavailable on the staged path until configured.
- Keep existing reads public as appropriate. For each protected writer, put
  the authorization check before service-role work and preserve the existing
  validation, payload, selected row, confirmation, and read-back. Before
  calling the rollout complete, audit other Edge functions, database RPCs,
  Storage operations, and direct-table paths that could bypass the guarded writer.
- Keep `/admin` readable on the current URL. Integrate the native owner session
  into the existing write path; don't gate page startup or public reads.
- Verify staging on desktop/mobile with isolated sample data: unauthenticated
  and wrong-account writes denied; owner add → edit → save/read back →
  cancel delete → confirm delete removes only the sample. Production deployment,
  account setup, and writer cutover are separate steps; don't turn off a guard
  by silently routing protected writes to an unguarded handler.

Run the isolated test with `node --test tests/hdms-site-owner-guard.test.mjs`.
