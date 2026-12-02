import test from "node:test";
import assert from "node:assert/strict";
import { Readable } from "node:stream";
import { createLocalSplitDetourProxy } from "./local-split-detour-proxy.mjs";

const settings = { port: 3400, projectUrl: "https://example-project.supabase.co", publishableKey: "public-fixture", serviceCode: "A".repeat(43) };
const correctHeaders = {
  host: "127.0.0.1:3400", origin: "http://127.0.0.1:3400",
  "sec-fetch-site": "same-origin", "x-hdms-local": "1", "content-type": "application/json",
};

async function call(proxy, { headers = {}, address = "127.0.0.1", method = "POST", body = '{"action":"read"}' } = {}) {
  const req = Object.assign(Readable.from([Buffer.from(body)]), { method, headers: { ...correctHeaders, ...headers }, socket: { remoteAddress: address } });
  const response = {};
  await proxy(req, {
    writeHead(status, savedHeaders) { Object.assign(response, { status, headers: savedHeaders }); },
    end(text) { response.data = JSON.parse(text); },
  });
  return response;
}

test("only the exact browser origin on the owner's loopback listener can invoke Supabase", async () => {
  const received = [];
  const proxy = createLocalSplitDetourProxy({ ...settings, fetcher: async (...args) => {
    received.push(args);
    return Response.json({ revision: 1, details: {} });
  } });
  assert.equal((await call(proxy, { headers: { host: "some-external.test:3400" } })).status, 403);
  assert.equal((await call(proxy, { headers: { origin: "https://hdms-public.test" } })).status, 403);
  assert.equal((await call(proxy, { headers: { "sec-fetch-site": "cross-site" } })).status, 403);
  assert.equal((await call(proxy, { headers: { "x-hdms-local": null } })).status, 403);
  assert.equal((await call(proxy, { address: "192.0.2.1" })).status, 403);
  assert.equal((await call(proxy, { method: "OPTIONS" })).status, 403);
  assert.equal((await call(proxy, { method: "GET" })).status, 403);
  assert.equal((await call(proxy, { body: '{"action":"other"}' })).status, 400);
  assert.equal((await call(proxy, { headers: { "content-length": "6291457" } })).status, 413);
  assert.equal(received.length, 0);
  const response = await call(proxy);
  assert.equal(response.status, 200);
  assert.equal(response.headers["Cache-Control"], "no-store");
  assert.equal(received.length, 1);
  assert.equal(received[0][0].href, "https://example-project.supabase.co/functions/v1/hdms-split-detour");
  assert.equal(received[0][1].headers["x-hdms-staff-code"], settings.serviceCode);
  assert.equal(received[0][1].redirect, "error");
  assert.ok(!JSON.stringify(response).includes(settings.serviceCode));
});

test("fails closed on invalid configuration and on upstream failure, without retry", async () => {
  assert.throws(() => createLocalSplitDetourProxy({ ...settings, serviceCode: "" }));
  assert.throws(() => createLocalSplitDetourProxy({ ...settings, projectUrl: "https://evil.test/" }));
  let calls = 0;
  const proxy = createLocalSplitDetourProxy({ ...settings, fetcher: async () => {
    calls++;
    throw new Error(settings.serviceCode);
  } });
  const response = await call(proxy, { body: '{"action":"save"}' });
  assert.equal(response.status, 502);
  assert.equal(calls, 1);
  assert.ok(!JSON.stringify(response).includes(settings.serviceCode));
});
