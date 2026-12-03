# Disposable real Storage QA

A branch-gated pull request workflow runs only on the standard Ubuntu runner in this public repository. It copies only the three exact staged migrations and a synthetic event table into a new local Docker project; no linked project, account token, hosted calls, production data, deployments, or uploaded artifacts. The exact UI draft is attached in the ephemeral checkout. Ordinary repository CI remains independent.

Chromium on desktop and touch uses the actual owner loopback and shipped Deno/Supabase SDK entrypoint (only its listen address/port are overridden in the disposable workspace), backed by isolated PostgREST and Supabase Storage. Test-only localhost TLS keeps production HTTPS checks in place. The legacy feed uses a synthetic fixture. The browser pulls actual locally signed file bytes, and a separate assertion verifies unsigned denials and short signature expiry. It cleans only the disposable local project on exit.

A successful result proves the local service integration, not hosted Edge installation, production access, authorization of publishing, or retention policy.
