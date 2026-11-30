# Production deployment

> **อัปเดตล่าสุด (2026-11-19):** ปรับให้ตรงกับโค้ดจริงในรีโป สถาปัตยกรรมเต็มดู `docs/ARCHITECTURE.md` และแผนปรับโครงสร้างหน้าแอดมินดู `docs/ADMIN_ROADMAP.md`

The production web site is deployed as a static export on GitHub Pages (`npm run build:pages` → `out/`). Node.js 24/Docker remains available only as a secondary local/LAN option. Operational calls go through `lib/hdms-api.ts` → Supabase Edge Function `hdms-api`; the citizen closure notice list uses the read-only Supabase projection described below; no privileged server credentials are embedded in the web build.

1. Configure `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` for the web build (`.github/hdms-public.json` holds public deployment config only, never service-role secrets).
2. Verify Supabase tables, RPCs, grants, and RLS against `docs/ARCHITECTURE.md` before release. Public reads use `doh_get_public_system_data_display_rpc` (excluding inactive/Draft rows).
3. Run `npm ci`, `npm run check:deploy` (`eslint --max-warnings=0`, `tsc --noEmit`, `build:pages`), and `PLAYWRIGHT_STATIC=1 BASE_PATH=/hdms_pn npm run test:e2e` (install Chromium with `npx playwright install chromium` first).
4. GitHub Actions CI (`.github/workflows/ci.yml`) runs lint, typecheck, `build:pages`, and Playwright static E2E on PRs and `main`; `.github/workflows/deploy.yml` triggers only after `CI` succeeds on `main` via `workflow_run` (with `workflow_dispatch` kept for emergency manual deploys).

## Edge Function (`supabase/functions/hdms-api/index.ts`) and Current Auth Posture (`B-001`)

- Deploy `supabase/functions/hdms-api/index.ts` with `supabase/config.toml` (`verify_jwt = false`).
- Read-only actions (`READ_ONLY_EDGE_ACTIONS`) use the anon/publishable client under RLS (or server-side Google Maps proxy keys).
- **Important (`B-001` — Accepted Risk by System Owner on 2026-11-16):** The `/admin/` route currently opens directly without a login screen as requested, and mutation actions in `hdms-api` currently execute with `SUPABASE_SERVICE_ROLE_KEY` **without** JWT or `app_metadata.role` verification. Input validation (`traffic`, `detourDir`, coordinates, etc.) enforces data shape only; CORS is **not** an authorization control.
- Mitigations & future opt-in Supabase Auth (`app_metadata.role = admin/doh_admin` + DB Audit Trail + Rate Limit) are tracked in `docs/BACKLOG.md` (`B-001`) and `docs/ADMIN_ROADMAP.md` (Phase 1 & Phase 4.3).

## Citizen road-closure notices

The public feed is a separate, redacted table, `doh_public_road_closure_notices`. It never reads or copies internal closure records, Admin previews, private notes, photos, or internal event IDs. Anonymous and signed-in browser roles can read only named fields of currently active, explicitly published records. No app, browser role, or public endpoint may write or publish these notices.

- **Deploy order:** validate the migration and fixtures in an isolated database, apply the new notice schema to the intended project, verify anonymous read-only access returns an honest empty list before deploying the web reader. Do not add fake production notices. The private closure workflow and tables are independent. No Edge Function changes are required.
- **Stage:** the authorized HDMS project operator enters the *public* route and endpoint labels, travel direction, public notice, approved GeoJSON coordinate-array line in `[lon, lat]` order, and a confirmed expiry in the trusted Supabase SQL Editor. Insert only named public fields, omit `published_at`, and retain the returned `id` for review. Do not paste the private closure import SQL here or copy records in bulk.
- **Publish:** after reviewing the specific staged row (including endpoint order and expiry), set `published_at = statement_timestamp()` by its exact `id` only if publication is unset, not revoked, and expiry is still in the future. Return and verify `id, published_at, expires_at`. This is a deliberate operator action, not a side effect of the website or private import.
- **Withdraw:** set `revoked_at = statement_timestamp()` for the exact published `id`, leaving the record for reference. Expiry also hides a notice without deleting anything. The open citizen panel refreshes periodically; it does not persist notices or fall back to drafts when offline.
- **Rollback:** revert the web reader and retain the notice table and records. If all public reads must be paused, disable the read policy through the authorized operator instead of deleting records or changing the private table.

## Rollback & Static Export Notes

- GitHub Pages does not run Next.js Server Actions or middleware. Client API adapters live in `app/actions/doh-actions.ts`.
- Service-role credentials and upstream API keys (`GOOGLE_MAPS_API_KEY`, `APPS_SCRIPT_WEB_APP_URL`) must remain in Supabase Edge Secrets only.
- Rollback order: revert web commit (`git revert <sha>`) or re-deploy previous Edge Function version together if the API contract changed. Preserve additive database migrations (`deleted_at`, `event_detour_links`, etc.) during application rollback.
