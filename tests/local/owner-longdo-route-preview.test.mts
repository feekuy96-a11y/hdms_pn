import assert from "node:assert/strict";
import { test } from "node:test";
import { createLongdoStaffRouteContract } from "../../supabase/functions/_shared/longdo-staff-route-contract.mts";
import { createPrivateLongdoRouteAdapter } from "../../supabase/functions/_shared/longdo-private-routing-adapter.mts";
import { OWNER_LONGDO_PREVIEW_PATH, prepareSitesOwnerLongdoPreview } from "../../tools/owner-sites-boundary/longdo-route-preview.mts";

const origin = "https://isolated-owner.example.test";
const a = [101.186, 6.834], b = [101.192, 6.839];
const settings = { enabled: "1", platformVerified: "1", exactOrigin: origin, ownerSubject: "test-owner",
  routingEntitlementConfirmed: true, longdoImageryApproved: true };
const same = { origin, "sec-fetch-site": "same-origin", "content-type": "application/json", "x-hdms-owner-request": "1" };
const request = (direction: "ab" | "ba" = "ab", headers: HeadersInit = same, suffix = "") => new Request(
  origin + OWNER_LONGDO_PREVIEW_PATH + suffix, { method: "POST", headers, body: JSON.stringify({ a, b, direction }) });

function setup() {
  const metrics = { claims: 0, permits: 0, keys: 0, provider: [] as unknown[] };
  let identity: Awaited<ReturnType<Parameters<typeof prepareSitesOwnerLongdoPreview>[1]["verifyOwnerSession"]>> = null;
  let permit = true;
  const dependencies = {
    composePrivateRoute: createPrivateLongdoRouteAdapter, composeRouteContract: createLongdoStaffRouteContract,
    verifyOwnerSession: async () => { metrics.claims++; return identity; },
    takeUsagePermit: async (subject: string) => { assert.equal(subject, "test-owner"); metrics.permits++; return permit; },
    getServerCredential: () => { metrics.keys++; return "fixture-key-not-provider-credential"; },
    sendProviderRequest: async (target: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(target));
      assert.equal(init?.cache, "no-store");
      const from = ["flon", "flat"].map(k => Number(url.searchParams.get(k)));
      const to = ["tlon", "tlat"].map(k => Number(url.searchParams.get(k)));
      metrics.provider.push({ endpoint: url.origin + url.pathname, from, to });
      return Response.json([0.0001, 0.0002].map(offset => ({ type: "FeatureCollection", features: [{
        type: "Feature", geometry: { type: "LineString", coordinates: [
          from, [(from[0] + to[0]) / 2, (from[1] + to[1]) / 2 + offset], to,
        ] },
      }] })));
    },
  };
  return { dependencies, metrics, setOwner: (subject?: string) => {
    identity = subject ? { subject } : null;
  }, setPermit: (enabled: boolean) => { permit = enabled; } };
}

test("disabled or unverified host/configuration cannot read session, quota, credential or provider", async () => {
  const trial = setup();
  for (const extra of [{ enabled: undefined }, { platformVerified: undefined }, { routingEntitlementConfirmed: false },
    { longdoImageryApproved: false }, { ownerSubject: undefined }, { exactOrigin: origin + "/" },
    { exactOrigin: "http://127.0.0.1:3000" }]) {
    const response = await prepareSitesOwnerLongdoPreview({ ...settings, ...extra }, trial.dependencies)(request());
    assert.equal(response.status, 404);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
  }
  assert.deepEqual(trial.metrics, { claims: 0, permits: 0, keys: 0, provider: [] });
});

test("host session, literal path and transport must verify; identity headers do not confer access", async () => {
  const trial = setup();
  const handler = prepareSitesOwnerLongdoPreview(settings, trial.dependencies);
  for (const h of [{ ...same, "sec-fetch-site": "cross-site" }, { ...same, origin: "https://another.example.test" },
    { ...same, "content-type": "text/plain" }, { ...same, "x-hdms-staff-code": "fake" }]) {
    assert.equal((await handler(request("ab", h))).status, 403);
  }
  assert.equal((await handler(request("ab", same, "?action=another"))).status, 404);
  assert.equal((await handler(request("ab", { ...same, "oai-authenticated-user-id": "test-owner" }))).status, 401);
  trial.setOwner("another-verified-user");
  assert.equal((await handler(request())).status, 401);
  assert.deepEqual(trial.metrics, { claims: 2, permits: 0, keys: 0, provider: [] });
});

test("owner quota denial does not call provider, and an allowed read makes one bounded call per selected direction", async () => {
  const trial = setup();
  const handler = prepareSitesOwnerLongdoPreview(settings, trial.dependencies);
  trial.setOwner("test-owner");
  trial.setPermit(false);
  assert.equal((await handler(request())).status, 502);
  assert.deepEqual(trial.metrics.provider, []);
  trial.setPermit(true);
  for (const direction of ["ab", "ba"] as const) {
    const response = await handler(request(direction));
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    assert.equal(response.headers.get("access-control-allow-origin"), null);
    const data = await response.json();
    assert.equal(data.direction, direction);
    assert.equal(data.alternatives.length, 2);
  }
  assert.deepEqual(trial.metrics.provider, [
    { endpoint: "https://api.longdo.com/RouteService/geojson/route", from: a, to: b },
    { endpoint: "https://api.longdo.com/RouteService/geojson/route", from: b, to: a },
  ]);
});
