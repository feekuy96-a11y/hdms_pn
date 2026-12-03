import assert from "node:assert/strict";
import { test } from "node:test";
import worker, { createOwnerPrivateHost } from "./private-owner-host-worker.mjs";
import { b64, utf8 } from "./owner-private-web-crypto.mjs";

const hostname = "https://127.0.0.1:54391";
const authOrigin = "http://127.0.0.1:54321";
const gatewayOrigin = "http://127.0.0.1:45821";
const enabled = process.env.HDMS_TEST_COMPOSED_OWNER === "1";
const syntheticEmail = "composed-owner@example.test";
const request = (action, body, cookie, host = hostname) => new Request(host + "/api/owner/session/" + action, {
  method: body ? "POST" : "GET",
  headers: { ...(body ? { Origin:hostname, "Sec-Fetch-Site":"same-origin", "Content-Type":"application/json" } : {}), ...(cookie ? { Cookie:cookie } : {}) },
  ...(body ? { body: JSON.stringify(body) } : {}),
});
function cookie(response, key) {
  const value = response.headers.getSetCookie().find(x => x.startsWith(key + "="));
  assert.match(value, /Path=\/; Max-Age=\d+; Secure; HttpOnly; SameSite=Strict$/);
  assert.doesNotMatch(value, /Domain=/i);
  return value.split(";",1)[0];
}

test("unconfigured Worker cannot serve the session path or enable send, and mounts no other operation", async () => {
  for (const action of ["request","verify","status","logout"]) {
    assert.equal((await worker.fetch(request(action), {})).status, 503);
    assert.equal((await worker.fetch(request(action), { HDMS_OWNER_PRIVATE_SITE_ORIGIN:hostname })).status, 503);
  }
  assert.equal((await worker.fetch(new Request(hostname + "/api/owner/split-drafts"), {})).status, 404);
  assert.throws(() => createOwnerPrivateHost({ HDMS_OWNER_PRIVATE_SESSION_ENABLED:"1" }), /Invalid URL/);
  assert.throws(() => createOwnerPrivateHost({ HDMS_OWNER_PRIVATE_SESSION_ENABLED:"1" }, { testNoSendOtp() {} }), /private_session_disabled/);
});

test("composed private Worker: disposable GoTrue + scoped PostgREST, one owner across two independent client sessions", { skip: !enabled }, async () => {
  const service = process.env.QA_LOCAL_SERVICE_ROLE_KEY, authKey = process.env.QA_LOCAL_ANON_KEY;
  assert.ok(service && authKey && service !== authKey);
  async function admin(path, body, method = "POST") {
    const r = await fetch(authOrigin + "/auth/v1/admin/" + path, { method, redirect:"error",
      headers:{ apikey:service, authorization:"Bearer " + service, "content-type":"application/json" },
      body:JSON.stringify(body) });
    assert.ok(r.ok, "synthetic auth action"); return r.json();
  }
  const owner = await admin("users", { email:syntheticEmail, email_confirm:true });
  const env = {
    HDMS_OWNER_PRIVATE_SESSION_ENABLED:"1",
    HDMS_OWNER_PRIVATE_SITE_ORIGIN:hostname, HDMS_OWNER_AUTH_ORIGIN:authOrigin, HDMS_OWNER_STORE_ORIGIN:gatewayOrigin,
    HDMS_OWNER_AUTH_UID:owner.id, HDMS_OWNER_AUTH_EMAIL:syntheticEmail, HDMS_OWNER_AUTH_PUBLIC_KEY:authKey,
    HDMS_OWNER_STORE_ISSUER:"owner-composition-fixture", HDMS_OWNER_STORE_AUDIENCE:"hdms-owner-storage-qa",
    HDMS_OWNER_STORE_ROLE:"hdms_owner_session_executor",
    HDMS_OWNER_SESSION_COOKIE_KEY:b64(new Uint8Array(32).fill(7)),
    HDMS_OWNER_STORE_ENCRYPTION_KEY:b64(new Uint8Array(32).fill(9)),
    HDMS_OWNER_STORE_ASSERTION_KEY:b64(utf8(process.env.HDMS_PGRST_FIXTURE_KEY)),
  };
  let code, sends = 0;
  const opts = { disposable:true, testNoSendOtp:async email => {
    assert.equal(email, syntheticEmail);
    code = (await admin("generate_link", { type:"magiclink", email })).email_otp;
    sends++;
  } };
  const a = createOwnerPrivateHost(env, opts);
  const b = createOwnerPrivateHost(env, opts); // Separate Worker instances; share only the SQL gateway.
  const status = async (instance, value) => (await instance.handleOwnerSession(request("status", null, value))).json();
  assert.deepEqual(await status(a), { authenticated:false });
  assert.equal((await a.handleOwnerSession(request("request"))).status, 401);
  assert.equal(sends, 0);
  async function signIn(instance) {
    const start = await instance.handleOwnerSession(request("request", { send:true }));
    assert.equal(start.status, 202);
    const challenge = cookie(start, "__Host-hdms-owner-challenge");
    const response = await instance.handleOwnerSession(request("verify", { code }, challenge));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { authenticated:true });
    assert.equal((await instance.handleOwnerSession(request("verify", { code }, challenge))).status, 401);
    return cookie(response, "__Host-hdms-owner-session");
  }
  const first = await signIn(a);
  assert.deepEqual(await status(b, first), { authenticated:true });
  assert.equal((await b.handleOwnerSession(request("request", { send:true }))).status, 401);
  await new Promise(resolve => setTimeout(resolve, 61000)); // Real SQL owner cooldown, never bypassed.
  const second = await signIn(b);
  assert.equal(sends, 2);
  assert.notEqual(first, second);
  assert.deepEqual(await a.verifyOwnerSession(request("status", null, second)), { subject:owner.id });
  assert.equal(await b.verifyOwnerSession(request("status", null, first, "https://sibling.example")), null);
  const ended = await b.handleOwnerSession(request("logout", { confirm:true }, first));
  assert.equal(ended.status, 200);
  assert.match(ended.headers.getSetCookie()[0], /Max-Age=0/);
  assert.deepEqual(await status(a, first), { authenticated:false });
  assert.deepEqual(await status(a, second), { authenticated:true });
  await admin("users/" + owner.id, { ban_duration:"24h" }, "PUT");
  assert.deepEqual(await status(b, second), { authenticated:false });
});
