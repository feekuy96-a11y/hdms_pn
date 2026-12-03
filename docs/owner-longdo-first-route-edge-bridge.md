# First owner-approved Longdo routing sample: private Edge alternative

No deploy, production records, provider calls, key, grant or billing changes are made here. This
separate server route is default-off, not a new normal /admin route or public CORS API. It reuses
the exact #255 bounded/validated Longdo GeoJSON consumer. #283 cannot be reused via config alone:
its signer path and action scope are hardcoded to split drafts and its nonce RPC has another
purpose. Keep that signer and state unchanged. This lane has a distinct keypair, issuer, audience,
action, endpoint and durable approval/nonce scope. #283's proven envelope and defensive time,
origin, canonical-byte, actor and cryptography requirements are applied here independently.

## Wire and data

The verified private Site shares no secret with a browser. After actual owner login plus
one-use approval, its server may sign the exact UTF-8 JSON body:
`{action:"previewLongdoPattaniFirst",operationId:<UUID>,approvalId:<UUID>,coordinateVersion:<hex SHA-256>}`.
Use `POST /functions/v1/hdms-owner-longdo-first-route`, exact Content-Type application/json, no
browser Origin/Fetch-Site. `X-HDMS-Owner-Assertion` is the distinct Ed25519 proof. Its JWT-style
header is exactly `{"alg":"EdDSA","typ":"HDMS-OWNER-LONGDO-PROOF","v":1}`; payload field names
are `iss, origin, aud, path, action, actor, operationId, bodyHash, nonce, iat, exp`. Timestamp is UTC
epoch seconds; bodyHash is base64url SHA-256 of the exact transmitted body; audience is
`hdms.owner.longdo.first-route.v1`; expiry at most 20 seconds. This is a scoped service assertion,
not an account token. Both browser headers and split proofs are rejected before any provider call.

Only the independent operator-attested source/destination directions and evidence refs in
`HDMS_OWNER_LONGDO_VERIFIED_PINS` are accepted. Required order is **Pattani Highway District
(6 Nong Chik Road) → Pattani Hospital (2 Nong Chik Road)**. [DOH directory](https://www.doh.go.th/storage/web-main/pdf/2026/11/0XqjoeO59iwqk5ASMiierggcopTqIyjtBg6pMAvq_20261109170344.pdf#page=198)
and [Department of Mental Health directory](https://omhc.dmh.go.th/structure/%E0%B8%A3%E0%B8%B2%E0%B8%A2%E0%B8%8A%E0%B8%B7%E0%B9%88%E0%B8%AD%E0%B8%AA%E0%B8%96%E0%B8%B2%E0%B8%99%E0%B8%9A%E0%B8%B3%E0%B8%9A%E0%B8%B1%E0%B8%94%E0%B8%95%E0%B8%B2%E0%B8%A1%20%E0%B8%9E%E0%B8%A3%E0%B8%9A.%E0%B8%AA%E0%B8%B8%E0%B8%82%E0%B8%A0%E0%B8%B2%E0%B8%9E%E0%B8%88%E0%B8%B4%E0%B8%95.pdf#page=13)
corroborate site identity/address, **not entrance coordinates**. Bind independently confirmed
Longdo imagery POIs/entrances, with exact provenance and correct travel lane; do not paste
synthetic coords or use place name similarity. Pin version binds A, B and both evidence refs;
a change invalidates an old approval. No browser coordinates, reverse or arbitrary route.

`tools/owner-longdo-first-route/approval-state.reference.sql` is not a deployable migration.
It stages one exclusive rollout approval plus a distinct nonce store, no public grants or
provisioned role. A later reviewed implementation must supply exact owner approval issuance,
dedicated least-privilege `hdms_longdo_gate_login` through transaction pooler TLS/6543 with
private schema function-only access and independent ACL verification; never use default
project credentials. Claim binds approval ID, issuer, actor, audience, operation,
coordinate version and age; concurrent attempts get at most one upstream call. Failures
do not restore entitlement automatically; no automatic retry. Store only consent/replay
state, never search results, coordinates returned by the provider, recommendations, URL or key.

## Provisioning after independent review, not now

1. Verify official private native owner ingress and exact renderer with correct Longdo imagery
   and attribution; separately confirm Longdo Routing/GeoJSON entitlement, allowed use and
   enough existing no-extra-cost quota for this one call. The [Longdo terms](https://map.longdo.com/api/terms/)
   constrain routing output to authorized map imagery and limit storage/redistribution.
   [Official longdo-skills REST guidance](https://github.com/MetamediaTechnology/longdo-skills/tree/main/plugins/longdo-map-rest/skills/longdo-map-rest)
   documents the fixed GeoJSON route endpoint. Native sign-in/imagery cannot be proved by passing this fixture.
2. After actual approved source/pins and independent policy gates, an authorized operator opens
   **Supabase Dashboard → HDMS project → Edge Functions → Secrets** and enters the existing
   Routing key as **HDMS_LONGDO_FIRST_ROUTE_KEY**. No value in chat, repo, site config seen by
   clients, URLs delivered to users or logs. [Supabase production secrets](https://supabase.com/docs/guides/functions/secrets).
   The key is not interchangeable with existing Longdo Maps/Places or another project's key.
   Restricted database URL, pins, public key and exact issuer/origin/actor are separate reviewed
   server bindings; Sites holds only its dedicated private signer, no Longdo key. Secret alone does
   not supply owner approval or enable a request.
3. Keep `HDMS_OWNER_LONGDO_FIRST_ENABLED` off until verified native browser/session, restricted
   receipt/status, exact pins and entitlement+imagery attestations plus affirmative one-use
   consent. Approve/deploy this isolated function only, never shared hdms-api; if custom Ed25519
   is selected route ingress must be explicitly reviewed before changing only that function's
   JWT mode. Verify the exact status first. Then one route read, no persist/publish. If blocked or
   unsuccessful, leave normal calculation intact and turn off only this isolated flag.

Tests use a simulated provider and real disposable Postgres for concurrent one-use state; Deno
checks the standalone Edge entry. They do not contact Longdo or establish actual coordinates,
billing entitlement, imagery rights, deployed owner access or Supavisor ACL.
