# HDMS-PN: staged single-owner write guard

This draft adds a server-only default-off guard to the existing admin write handler.
It does not alter production, accounts, roles, RLS, the current `/admin` startup, or
public reads. It neither activates a policy nor sends a sign-in link.

In an isolated HDMS project only, `HDMS_SITE_OWNER_ROUTE_STAGE=1` gates the
existing route upsert/delete/restore, incident or detour status, timeline,
event–detour link changes, mitigation projects, highway layers, map styles,
offices, and system settings using the existing browser session and `HDMS_SITE_OWNER_USER_ID`.
Missing/invalid config fails closed for these actions when the flag is set.
Do not set this flag in production until the same-site smoke is ready. A separate
opt-in build flag, `NEXT_PUBLIC_HDMS_SITE_OWNER_STAGE=1`, mounts an account panel on
the existing `/admin/` URL, asks for an email link without creating an account,
and checks verified status using the read-only action. Ordinary builds do not
mount it, and the server status action returns 404 with its staging flag off. This is not whole-site protection: media, reporting/queue writers and private reads still need separate caller
mapping and rehearsal. The usual public reads are not gated by this flag.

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

Run the isolated tests with `node --test tests/hdms-site-owner-*.test.mjs`.
