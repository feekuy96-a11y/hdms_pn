# Verified owner authorization (draft; not wired)

The guard is server-only and disabled unless a future feature explicitly enables it and configures one canonical owner UID on the server. No device or IP restriction.

1. Use a server-configured, pinned Supabase project client. Pass the current request access token to [`auth.getUser(token)`](https://supabase.com/docs/reference/javascript/auth-getuser); never accept unverified token claims, browser session objects, metadata, or request-supplied project/role identifiers.
2. Run the guard before any service RPC, write, upload, or paid provider request, including on retries. Deny on missing, malformed, wrong-project, expired, anonymous, other-user, or unverifiable credentials. Do not log tokens; do not reuse the legacy unauthenticated gateway or fall back to its machine credential. Separate existing loopback-only development paths.
3. Consider the guard necessary, not sufficient: preserve per-action policy, SQL grants and ownership/RLS; verify the production adapter with the owner on two devices and with a separate valid user and invalid/expired credentials. Do not enable until auth, RBAC and role-bound backend tests pass. Routing additionally requires entitlement, quotas, and map-display permission.

Local contract: `node --test tests/local/verified-owner.test.mts`. The verifier is mocked; no real account or routing access is demonstrated.
