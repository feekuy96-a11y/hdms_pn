import test from "node:test";
import assert from "node:assert/strict";
import { createApprovedDetourLongdoCaller } from "../../supabase/functions/_shared/approved-detour-longdo-caller.mjs";

const a = [101.4, 6.85], b = [101.45, 6.78];
const operationId = "2eabf311-e740-41bf-9147-c243b5608092";
const request = new Request("https://preview.invalid", { method: "POST", body: '{"routeId":"must-be-ignored"}' });
const route = { routeId: "test-record", geometryRevision: 3, directionMode: "TWO_WAY", layout: "SHARED", forwardPins: [a,b] };

function scenario(override = {}) {
  const calls = [], consumed = [], seen = new Set();
  const caller = createApprovedDetourLongdoCaller({
    enabled: "1", entitlementConfirmed: true, display: "authorized-longdo",
    verifyOwner: async () => ({ ownerUid: "synthetic-owner" }),
    loadApprovedRoute: async () => route, getServerCredential: () => "mock-longdo-fixed-pilot",
    consumeApproval: async (scope) => {
      consumed.push(scope);
      if (seen.has(scope.direction)) return false;
      seen.add(scope.direction);
      return true;
    },
    fetchProvider: async (url) => {
      assert.equal(url.origin + url.pathname, "https://api.longdo.com/RouteService/geojson/route");
      const fields = ["flon","flat","tlon","tlat"].map((name) => Number(url.searchParams.get(name)));
      calls.push(fields);
      return Response.json([{ type: "FeatureCollection", features: [{
        type: "Feature", geometry: { type: "LineString", coordinates: [fields.slice(0,2), fields.slice(2)] },
      }] }]);
    }, ...override,
  });
  return { invoke: () => caller({ request, operationId }), calls, consumed };
}

test("actual server transport produces separate provider requests in each approved direction", async () => {
  const s = scenario();
  const result = await s.invoke();
  assert.deepEqual(s.calls, [[...a,...b],[...b,...a]]);
  assert.deepEqual(result.map(x => [x.source,x.routeId,x.geometryRevision,x.direction]), [
    ["LONGDO","test-record",3,"FORWARD"], ["LONGDO","test-record",3,"REVERSE"],
  ]);
  assert.deepEqual(s.consumed.map(x => [x.operationId,x.ownerUid]), [[operationId,"synthetic-owner"],[operationId,"synthetic-owner"]]);
  assert.deepEqual(await s.invoke(), []);
  assert.equal(s.calls.length, 2);
});

test("disabled, unverified, missing key and invalid approved input do not spend approvals", async () => {
  for (const opts of [{enabled:"0"},{entitlementConfirmed:false},{verifyOwner:async()=>null},
    {getServerCredential:()=>undefined},{loadApprovedRoute:async()=>null}]) {
    const s = scenario(opts);
    assert.deepEqual(await s.invoke(), []);
    assert.deepEqual(s.consumed, []);
    assert.deepEqual(s.calls, []);
  }
});

test("an unapproved reverse direction cannot call or borrow from the provider", async () => {
  const s = scenario({consumeApproval:async ({direction})=>direction==="FORWARD"});
  assert.deepEqual((await s.invoke()).map(x=>x.direction),["FORWARD"]);
  assert.deepEqual(s.calls,[[...a,...b]]);
});
