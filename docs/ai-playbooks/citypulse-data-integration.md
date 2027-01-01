# CityPulse ↔ HDMS-PN: data integration and migration contract
**Approved 2027-01-01.** Make the usable CityPulse-style Admin the primary delivery; work on existing open PRs/drafts in parallel. Reuse proven fixes after independent QA. Do not create a separate data store or a replacement workflow.
## Source authority
- Visual public authority: existing CityPulse Pattani Flood Status deployed from `feekuy96-a11y/city-pulse-noona-netlify` at `17955b26146c93448909be895e595f669a09755a`. Preserve the deployed public appearance, no redesign or production change without release approval. Its `src/app/api/hdms-public/route.ts` already reads HDMS public Edge `getPublicSystemDataAction` with public-only RPC fallback; `src/lib/hdms-public-preview.ts` projects public read data. Do not import its Netlify server proxy into HDMS static Pages runtime or duplicate the API.
- Functional/data authority: HDMS-PN repo `feekuy96-a11y/hdms_pn`, existing `SystemDataPayload` in `db/default-data.ts`, original public/admin APIs in `app/actions/doh-actions.ts` and `supabase/functions/hdms-api/index.ts`. Existing production data stays authoritative; no schema change, no new privileged client key, no raw private data in public output.
## Data flow
```
     Existing HDMS-PN source (Supabase / Edge API)
               |                         |
       public read projection         admin read + existing writes
       CityPulse public page          CityPulse-style HDMS admin
               |                         |
        read-only adapter         derived registry/form view model
                \                       /
           shared map/data contract, stable IDs, status and geometry
```
In HDMS the existing `SharedOperationalMap` and Longdo map rendering remain one instance per page. CityPulse existing public implementation stays visually intact; align compatible public/admin layer semantics and adapter contracts, not by blindly replacing either provider. Only adopt a runtime module when verified against equivalent fixtures.
## Field mapping
| Canonical domain | View / link contract |
| --- | --- |
| `highwayLayers` | route number and section as text (leading zeros); actual GeoJSON longitude/latitude; static GIS tier; no preview geometry treated as authoritative |
| `floodRoutes` and `eventSegments`/`floodEvents` | one incident by canonical event ID; one or many segment IDs, km strings and road side/direction; map card/table row retain raw stable ID; prefixed DOM IDs are UI-only |
| `detourRoutes` + `eventDetourLinks` | authoritative links via `lib/event-detour-links.ts`; direction-specific stored coordinates, rank/status; no synthetic reverse line or proximity/title matching |
| `timelineUpdates` | link by flood segment ID; deduplicate update ID, sort ISO report time, approved public fields only |
| `offices`, `systemSettings`, `mapStyles` | existing static source and shared semantic tokens, no copy of unrelated private fields |
| water & traffic | unknown/null is distinct from observed zero; `lib/traffic-presentation.ts` and flood schema preserve traffic details; green/yellow/red visual badges with text, never infer passable based on colour |
## Cache & write behavior
- HDMS public `usePublicDashboardData` / `getPublicSystemDataAction`, query `["dohSystemData"]`, existing public cache/poll/error and offline rules; no fallback to admin. CityPulse existing public proxy has no-store and its read-only refresh. Incomplete/stale response must remain labelled, not presented as confirmed empty; missing link data is not authoritative [].
- Admin `app/admin/page.tsx` initial `getSystemDataAction` seeds `["dohAdminStaticGis"]` and `["dohAdminOperational"]`; keep existing refresh scopes, cache and offline workflow. Explicit save via existing actions e.g. `upsertRouteAction`, `setIncidentStatusAction`, `toggleDetourStatusAction`, `saveTimelineUpdateAction`, `replaceEventDetourLinksAction` with current version/idempotency. No write for layout/filter, no double save. Preserve draft on 409/error.
- `lib/admin-registry-map-filter.ts` + authoritative linked IDs provide one-hop companion projection. Filter count represents matched records only; map companion overlays are not extra matches. Shared Smart Filter transforms existing data locally with OR within category/AND across category; no new DB query.
## Delivery tracks
1. **Admin priority:** adaptive 3/4-pane shell, 50:50 edit/details, two columns when width permits, persistent registry below, hide map, sidebar rail toggle, merged disaster menu, separate detour workspace, full existing workflow including dirty guards.
2. **Parallel backlog:** independent source fixes/PRs (file ownership and dependency graph), local QA then Central QA and exact-head CI; incorporate only verified approved patches into Admin candidate. No blanket merge of stale drafts.
3. **Read contract parity:** compare actual CityPulse public vs HDMS projected fixtures; preserve public design and existing endpoint. Shared map/status/filter/registry adapters remain one logical source.
4. **Release gate:** exact candidate tests/build, 320–1440 + short viewport, create/edit/details/geometry/cancel/save/readback, one request/zero implicit writes, regression, public privacy and active/withdrawn links, stale/empty/unknown. Synthetic controlled live QA only after authorized release and precise cleanup. Production rollout separately approved; revert scope-limited UI commits/previous verified Pages SHA if needed, no DB migration rollback.
