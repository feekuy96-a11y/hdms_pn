import { test } from "node:test";
import assert from "node:assert/strict";
import { handleOwnerBoundary } from "./worker.mjs";
import { signIsolatedBrokerAssertion, verifyIsolatedBrokerAssertion } from "./assertion-reference.mjs";

const origin = "https://owner-test.invalid";
const identity = "synthetic-owner-only";
const env = { HDMS_OWNER_SITE_ORIGIN: origin, HDMS_OWNER_SITE_USER_ID: identity, HDMS_OWNER_SITES_PLATFORM_VERIFIED: "1" };
const write = { "origin": origin, "sec-fetch-site": "same-origin", "x-hdms-owner-request":"1", "content-type":"application/json" };
const owner = { "oai-authenticated-user-id": identity };
const body = JSON.stringify({ action: "saveDraftDirection", detourId:"D2-aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", direction:"ab" });
const req = (path, method, headers = {}, raw) => new Request(origin+path,{ method, headers, body: raw });
const session = "/api/owner/split-session", drafts = "/api/owner/split-drafts";

test("owner status is no-store and reveals no identity; no service or anonymous identity shortcut", async () => {
  assert.equal((await handleOwnerBoundary(req(session,"GET",owner),{})).status,503);
  for (const token of [ {}, { "OAI-Sites-Authorization":"Bearer synthetic" },
    { ...owner, "OAI-Sites-Authorization":"Bearer synthetic" }, { ...owner, "x-hdms-staff-code":"synthetic" } ]) {
    assert.equal((await handleOwnerBoundary(req(session,"GET",token),env)).status,401);
  }
  assert.equal((await handleOwnerBoundary(req(session,"GET",{ "oai-authenticated-user-id":"different" }),env)).status,403);
  assert.equal((await handleOwnerBoundary(req(session,"POST",owner),env)).status,405);
  const response = await handleOwnerBoundary(req(session,"GET",owner),env);
  assert.equal(response.status,200);
  assert.equal(response.headers.get("cache-control"),"private, no-store");
  assert.deepEqual(await response.json(),{ authenticated:true, canWrite:false });
});

test("owner requests must be same-origin with exact action/resource/direction scope, and writer always paused", async () => {
  assert.equal((await handleOwnerBoundary(req(drafts,"POST",{...write,...owner},body),env)).status,503);
  for (const bad of [
    { ...write, origin:"https://sibling-test.invalid" }, { ...write, "sec-fetch-site":"same-site" },
    { ...write, "x-hdms-owner-request":"0" }, { ...write, "content-type":"text/plain" },
  ]) assert.equal((await handleOwnerBoundary(req(drafts,"POST",{...bad,...owner},body),env)).status,403);
  assert.equal((await handleOwnerBoundary(req(drafts,"OPTIONS",owner),env)).status,405);
  for (const bad of ["invalid", body.replace('"ab"','"left"'), body.replace("saveDraftDirection","genericWrite"), body.replace(/D2-/,"public-")]) {
    assert.equal((await handleOwnerBoundary(req(drafts,"POST",{...write,...owner},bad),env)).status,400);
  }
});

test("separate broker reference validates exact bytes and scope; foreign/stale/wrong key and repeated nonce fail", async () => {
  const k = await crypto.subtle.generateKey("Ed25519", false, ["sign","verify"]);
  const other = await crypto.subtle.generateKey("Ed25519", false, ["sign","verify"]);
  const now = 1234567000;
  const issuer = "isolated-test-sites-worker", audience = "isolated-test-split-gateway";
  const assertion = await signIsolatedBrokerAssertion({issuer,audience,subject:identity,now,nonce:crypto.randomUUID(), key:k.privateKey,rawBody:body});
  const seen = new Set(); // Fixture only. Never a valid production nonce store.
  const reserveNonce = async ({issuer,nonce}) => {
    const key = issuer+":"+nonce;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  };
  const check = args => verifyIsolatedBrokerAssertion({ assertion,rawBody:body,issuer,audience,expectedSubject:identity,now,publicKey:k.publicKey,
    reserveNonce,authorizeResource:async ({subject,direction,action,resource}) => subject===identity &&
      action==="saveDraftDirection" && direction==="ab" && resource===JSON.parse(body).detourId, ...args });
  for (const mismatch of [{ now:now+30 }, { now:now-1 }, { issuer:"test-foreign" }, { audience:"test-foreign" },
    { expectedSubject:"another" }, { publicKey:other.publicKey }, { rawBody:body+" " }, { rawBody:body.replace('"ab"','"ba"') } ]) {
    assert.equal(await check(mismatch),false);
  }
  assert.equal(seen.size,0);
  assert.deepEqual((await Promise.all([check({}),check({})])).sort(),[false,true]);
  assert.equal(await check({}),false);
  const fresh = await signIsolatedBrokerAssertion({issuer,audience,subject:identity,now,nonce:crypto.randomUUID(),key:k.privateKey,rawBody:body});
  assert.equal(await check({assertion:fresh,authorizeResource:async()=>false}),false);
  const failedStore = await signIsolatedBrokerAssertion({issuer,audience,subject:identity,now,nonce:crypto.randomUUID(),key:k.privateKey,rawBody:body});
  assert.equal(await check({assertion:failedStore,reserveNonce:async()=>{throw new Error("store down")}}),false);
});
