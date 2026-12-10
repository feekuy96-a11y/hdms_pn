import assert from "node:assert/strict";
import { test } from "node:test";
import { createLongdoStaffRouteContract } from "../../supabase/functions/_shared/longdo-staff-route-contract.mts";

const a = [101.24, 6.86], b = [101.25, 6.861], via = [101.245, 6.861];
const feature = (coordinates: number[][]) => ({ type: "Feature", geometry: { type: "LineString", coordinates } });
const collection = (...steps: number[][][]) => ({ type: "FeatureCollection", features: steps.map(feature) });
const req = (input: unknown = { a, b, direction: "ab" }, access = "Bearer signed-owner") =>
  new Request("https://qa.example.test/route", { method: "POST", headers: {
    Authorization: access, "Content-Type": "application/json",
  }, body: JSON.stringify(input) });
const allow = { ok: true as const, ownerUid: "fixture-only-owner" };
const config = {
  enabled: "1", entitlementConfirmed: true, display: "authorized-longdo" as const,
  getServerCredential: () => "dummy-key-only-not-real",
  verifyOwner: async (headers: Headers) => headers.get("authorization") === "Bearer signed-owner" ? allow : { ok: false as const },
};

test("off, missing permission/imagery and unauthorized cannot read key or call provider", async () => {
  let provider = 0, key = 0;
  const counted = {
    ...config, getServerCredential: () => { key++; return config.getServerCredential(); },
    fetchProvider: async () => { provider++; return Response.json(collection([a, b])); },
  };
  for (const changes of [{ enabled: undefined }, { entitlementConfirmed: false }, { display: undefined }]) {
    const response = await createLongdoStaffRouteContract({ ...counted, ...changes })(req());
    assert.equal(response.status, 404);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
  }
  const call = createLongdoStaffRouteContract(counted);
  for (const auth of ["", "Bearer another-user", "Bearer forged"]) assert.equal((await call(req(undefined, auth))).status, 401);
  assert.equal((await createLongdoStaffRouteContract({ ...counted, verifyOwner: async () => { throw Error("down"); } })(req())).status, 401);
  assert.deepEqual([provider, key], [0, 0]);
});

test("same fixed native provider request independently asks AB and BA in order", async () => {
  let calls = 0;
  const call = createLongdoStaffRouteContract({ ...config, fetchProvider: async (input, init) => {
    calls++;
    const url = new URL(String(input));
    assert.equal(url.origin + url.pathname, "https://api.longdo.com/RouteService/geojson/route");
    assert.deepEqual([url.searchParams.get("mode"), url.searchParams.get("type"), url.searchParams.get("locale"), url.searchParams.get("maxresult")], ["t", "1", "th", "3"]);
    assert.equal(init?.cache, "no-store");
    assert.equal(init?.redirect, "error");
    assert.equal(init?.credentials, "omit");
    const points = [["flon", "flat"], ["tlon", "tlat"]].map(keys => keys.map(k => Number(url.searchParams.get(k))));
    assert.deepEqual(points, calls === 1 ? [a, b] : [b, a]);
    return Response.json(collection([points[0], via], [via, points[1]]));
  } });
  for (const direction of ["ab", "ba"]) {
    const reply = await call(req({ a, b, direction }));
    assert.equal(reply.status, 200);
    const result = await reply.json();
    const points = direction === "ab" ? [a, b] : [b, a];
    assert.deepEqual(result, { direction, alternatives: [{ id: 1, steps: [[points[0], via], [via, points[1]]] }] });
    assert.equal(reply.headers.get("cache-control"), "private, no-store");
  }
  assert.equal(calls, 2);
});

test("validates client WGS84 positions and direction before reading server key", async () => {
  const call = createLongdoStaffRouteContract({ ...config, getServerCredential: () => { throw Error("must not reach credential"); } });
  for (const input of [{ a, b, direction: "both" }, { a: [101, 91], b, direction: "ab" },
    { a, b: a, direction: "ba" }, { a, b, direction: "ab", key: "no" }, { a: [101, "6.86"], b, direction: "ab" }])
    assert.equal((await call(req(input))).status, 400);
});

test("rejects incorrect direction even for similar endpoints, gaps and arbitrary metadata; deduplicates and caps alternatives", async () => {
  const wrong = collection([b, a]);
  const gap = collection([a, via], [[101.2455, 6.86], b]);
  const good = collection([a, via], [via, b]);
  const get = (data: unknown) => createLongdoStaffRouteContract({ ...config, fetchProvider: async () => Response.json(data) });
  assert.equal((await get([wrong, gap, wrong])(req())).status, 502);
  assert.equal((await get(collection([[101.2401, 6.86], a]))(req({ a, b: [101.2401, 6.86], direction: "ab" }))).status, 502);
  const goodResponse = await get([{ ...good, private: "not copied" }, good, wrong, collection([a, b])])(req());
  assert.deepEqual(await goodResponse.json(), { direction: "ab", alternatives: [{ id: 1, steps: [[a, via], [via, b]] }] });
});

test("rejects excessive streamed body, missing credential, malformed JSON and transport error without leakage", async () => {
  const get = (fetchProvider: typeof fetch) => createLongdoStaffRouteContract({ ...config, fetchProvider });
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    pull(s) { s.enqueue(new Uint8Array(1_048_577)); },
    cancel() { cancelled = true; },
  });
  assert.equal((await get(async () => new Response(stream, { headers: { "Content-Type": "application/json" } }))(req())).status, 502);
  assert.equal(cancelled, true);
  const reply = await get(async () => { throw Error("mock contains credential/path that must not leak"); })(req());
  assert.deepEqual(await reply.json(), { error: "unavailable" });
  assert.equal((await get(async () => new Response("<html>"))(req())).status, 502);
  let called = false;
  assert.equal((await createLongdoStaffRouteContract({ ...config, getServerCredential: () => undefined, fetchProvider: async () => {
    called = true; return Response.json(null);
  } })(req())).status, 503);
  assert.equal(called, false);
});

test("uses bounded timeout even when fetch ignores abort", async () => {
  let signal: AbortSignal | null | undefined;
  const call = createLongdoStaffRouteContract({ ...config, timeoutMs: 20, fetchProvider: async (_input, init) => {
    signal = init?.signal;
    return new Promise<Response>(() => {});
  } });
  assert.equal((await call(req())).status, 502);
  assert.equal(signal?.aborted, true);
});
