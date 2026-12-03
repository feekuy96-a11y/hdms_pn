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

## Managed-host composition and release ownership

`ManagedOwnerSplitEditor` is the unmounted host integration: pass the dedicated
host's form and scoped map inputs. It injects the verified same-origin requester and
does not expose the legacy loopback fallback. The managed host must provide an
explicitly authorized route dependency; absent that adapter, road calculation,
road-following editing and generated advice are disabled, while manual geometry and
guidance remain available. Do not mount this in the public Pages runtime.

| Lane | Exact reviewed pieces | Release dependency |
| --- | --- | --- |
| Visual form | #290 on #267 (four opaque media references), #258 (owner client gate), and #244 (native touch) | Mount once in the dedicated owner host; do not copy the inherited public `app/admin/page.tsx` / shared map or legacy loopback configuration. Host must supply scoped map state and event choices; unqualified routing stays off. |
| Business receiver | #285's distinct Edge handler, existing #210/#213 type/storage, the #283 proof + nonce version carried by #285, and #282 actor SQL | Check the hosted SQL ledger before applying stage 2; coordinate stage 3 removal of actorless RPC calls. Confirm the exact receiver ingress and native verified stable actor. |
| Image GET | #275 scoped host gateway and authoritative opaque bindings + #286 dedicated genuine browser GET signer + #285 distinct media receiver | Same actor and current revision/direction/slot at issue and read; no raw storage URLs. Do not turn on the editor while this chain is incomplete. |
| Public entry | #270 link separately, default-off | Only configure once the actual dedicated form is qualified; do not add HDMS sign-in or mount the form in public Pages. |

The current graph baseline for this inventory is `4c88ba90e2b6e8f4dd4b770be708c60137fba15b`.
Use one copy of the #283 proof and #282 SQL; do not merge those twice via separate
branches. A clean Git three-way does not prove safe deployment of the entire
#290 ancestor stack. Keep the native managed host and signed writer dormant until
qualified. Existing uncertain-send recovery retries the same operation ID and
payload; do not add a second lookup endpoint or make a new ID for an uncertain write.

### Split integration acceptance and rollback

The managed editor targets the #285 receiver with the #213 directional metadata
contract. It enables those controls explicitly once the protected editor is mounted,
independent of the loopback-only Next build flag. The current public `/admin`
route and prior loopback flag behavior are unchanged. Do not compose with an older
receiver that does not implement this contract.

| Order | Owner and exact requirement | Required observation |
| --- | --- | --- |
| 1 | Integration Owner: #290 + #295 and this adapter at exact head; accepted existing secure host path only | Ordinary /admin entry can reach the same split form, with no additional login UI or token on Pages; anonymous or suspended cannot mount. |
| 2 | Backend Owner: reviewed #283 nonce + #282 actor SQL, #285 draft/media receiver, #275 host boundary and #286 opaque GET relay | Real authorized receiver installed dormant; verified owner binding, same-origin capabilities, no access for anonymous/foreign owner; four media references cannot become direct Storage URLs. |
| 3 | Independent QA: existing authorized isolated PG and Storage, plus actual mounted form paths | Create one tagged synthetic DRAFT, save B→A then reload/reopen, save A→B and prove B→A bytes/metadata unchanged. Four owned JPG/PNG/WebP reference reads; results not public. Verify retry same operation once, and no manual production-or-live fallback. |
| 4 | Release Owner: approve exact source, allowlisted host binding and durable transport; production connection only by separate permission | First enable signed backend with authorized host still disabled. Fail-closed if signer, verifier, current revision binding, cleanup path or private Storage is unavailable. Enable private form only after QA, then the existing Admin entry last. |

Rollback: turn the Admin entry off first and pause the owner broker so new users
cannot enter or write. Switch the draft and media receiver flags off; verify generic
unavailable responses and unchanged existing citizen/admin paths. Keep private
records, audit receipts, media and nonce schema in place. Never regrant actorless
writes, broaden Storage, or roll DB data back as an application toggle. For any scoped
approved synthetic fixture cleanup, target only exact generated draft ID and four owned
objects, by the prequalified operator path. Pause and notify Release Owner on any
partial cleanup rather than searching/deleting more.
