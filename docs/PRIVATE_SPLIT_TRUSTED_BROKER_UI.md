# Trusted private split detour frontend (dormant prototype)

Do not connect this prototype to the existing Admin or public site. Production rollout and the ordinary link from existing `/admin/` belong to a separate review. The dedicated editor must be top-level on its own trusted origin. No device/IP requirements, shared-origin browser storage, raw bearer credentials, service keys, or direct Supabase fallback are part of this frontend.

## Binding

- Bind the dedicated shell to `OwnerSplitBrokerGate`. It reads only same-origin `GET /api/owner/split-session`: `{ authenticated:true, canWrite:false }` currently keeps the writable editor **unmounted**. On denial/unavailability no private record is fetched. A client flag or JSON read is not authorization; the broker must enforce permission on each action.
- The existing #244 editor can be bound after the owner broker is independently qualified, through the already-tested #252 `requestDraft` injection, not its ordinary loopback default. The dedicated adapter sends only the existing typed action in JSON to same-origin `POST /api/owner/split-drafts`, under the platform cookie and exact Origin/Fetch Metadata/marker checks. It does not read or write/browser-store credentials, and never calls the old public API for private records. A 401/403 revokes the UI capability.
- A future authenticated media endpoint must return bytes from a broker-controlled, owner-guarded opaque same-origin path (proposed `/api/owner/split-media/<opaque>`). The adapter rejects any direct provider URL or query-bearing media reference. Thumbnails/read responses are private/no-store; no provider signature is delivered to the browser. This is a required follow-on contract, not a currently available route.
- Sign-out, if bound, is supplied by the official platform adapter as a constrained top-level link. No custom credential route/POST or automatic cross-origin navigation.

## Controls to preserve before mounting an editor

| Control | Actual dependency / readiness |
| --- | --- |
| Left A→B and right B→A | `AggregateDividedDetourDraft` with separate directional records/stable IDs, same shared heading/event and scope. Keep explicit save, revision, idempotency, and no public write. A side may be separately missing. |
| Pins, pick/copy photo coordinates, free & routed vertex drag | `DividedDraftMapContext` and authorized shared map overlay; preserve actual positions, undo/redo and native touch guard from #244. Synthetic preview has SVG only, no map renderer. |
| GeoJSON/KML/GPX/SHP import | Existing `RouteImportControl/readRouteFile` uses selected local files, validates supported geometry and directional endpoints; must not auto-upload. |
| Road-following calculation and advice | `calculateRoadSnappedRoute` and `generateAutoDetourAdvice` currently call external routing/provider/HDMS paths in existing app. Wire to separately authorized broker dependencies or clearly disable; don't silently run legacy/public requests or invent route output. |
| Four photos and metadata | `DetourPointPhotoInput` and directional endpoint roles provide four independent slots, captions, optional photo coordinate, local previews and clear behavior. Wire upload/private replay and media serving through broker, not a provider-signed browser URL. |
| Manual advice, time, road surface, approved Google URL | Existing directional validation and explicit user intent stay; no instruction generation when source is unverified. |

## Fixture and evidence

`tests/fixtures/owner-split-trusted/prototype.html` is a self-contained **read-only** Thai walk-through with synthetic GeoJSON and four inline illustrations. It never logs in, requests outside services, stores data or pretends to save. The fixture is not included in the Pages static app, does not mutate a Site, and must not replace the user's prior prototype. The actual #253 disposable Auth/Storage proof remains valid only for its pinned prior client/Edge; it does not establish the new broker's identity binding, storage, save, email delivery or production readiness.
