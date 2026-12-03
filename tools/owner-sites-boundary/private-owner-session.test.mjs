import assert from "node:assert/strict";
import { test } from "node:test";
import { createPrivateOwnerSession, createGoTrueOwnerAuth } from "./private-owner-session.mjs";

const local = "http://127.0.0.1:54321";
const expectedHost = "https://127.0.0.1:54391";
const localDb = process.env.HDMS_TEST_OPAQUE_GOTRUE === "1";
const ownerEmail = "opaque-owner@example.test";
const otherEmail = "opaque-other@example.test";
const cookieKey = new Uint8Array(32).fill(7); // Disposable test key only.
const endpoint = (action, origin = expectedHost) => origin + "/api/owner/session/" + action;

function request(action, { origin = expectedHost, cookie, body, headers = {} } = {}) {
  return new Request(endpoint(action, origin), {
    method: body ? "POST" : "GET",
    headers: { ...(body ? { Origin: expectedHost, "Sec-Fetch-Site": "same-origin", "Content-Type": "application/json" } : {}),
      ...(cookie ? { Cookie: cookie } : {}), ...headers },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
}

function memoryStore(now, records) {
  const challenges = new Map();
  let nextSend = 0;
  return {
    reserveSend(_subject, time) {
      if (time < nextSend) return false;
      nextSend = time + 60; return true;
    },
    issueChallenge: (hash, expires) => challenges.set(hash, expires),
    consumeChallenge(hash, time) {
      const expires = challenges.get(hash);
      challenges.delete(hash);
      return expires > time;
    },
    readSession: hash => records.get(hash),
    issueSession: (hash, data) => records.set(hash, data),
    deleteSession: hash => records.delete(hash),
    now,
  };
}
function extract(r, name) {
  const value = r.headers.getSetCookie().find(c => c.startsWith(name + "="));
  assert.match(value, /Path=\/; Max-Age=\d+; Secure; HttpOnly; SameSite=Strict$/);
  assert.doesNotMatch(value, /Domain=/i);
  return value.split(";", 1)[0];
}
const prove = async ({ ownerSubject, auth, readCode, revoke, wrongOwnerCode, records, now, jumpClock, realTTL }) => {
  const context = createPrivateOwnerSession({ origin: expectedHost, ownerSubject, ownerEmail, cookieKey, store: memoryStore(now, records), auth, now });
  const { handleOwnerSession: handle, verifyOwnerSession: verify } = context;
  assert.equal(await verify(request("status", { headers: { "oai-authenticated-user-id": ownerSubject } })), null);
  assert.deepEqual(await (await handle(request("status"))).json(), { authenticated: false });
  assert.equal((await handle(request("request"))).status, 401);
  assert.equal((await handle(request("request", { body: { send: true }, headers: { Origin: "https://other.example" } }))).status, 401);
  assert.equal(readCode(), undefined);
  const send = await handle(request("request", { body: { send: true } }));
  assert.equal(send.status, 202);
  assert.deepEqual(await send.json(), { accepted: true });
  let challenge = extract(send, "__Host-hdms-owner-challenge");
  assert.equal((await handle(request("request", { body: { send: true } }))).status, 401);
  const code = readCode();
  const verified = await handle(request("verify", { body: { code }, cookie: challenge }));
  assert.equal(verified.status, 200);
  assert.deepEqual(await verified.json(), { authenticated: true });
  const sid = extract(verified, "__Host-hdms-owner-session");
  assert.match(sid, /=.{43}\..{43}$/);
  assert.equal(records.size, 1);
  assert.equal([...records.keys()][0].length, 43);
  assert.ok(!sid.includes([...records.values()][0].accessToken));
  assert.deepEqual(await verify(request("status", { cookie: sid })), { subject: ownerSubject });
  assert.equal(await verify(request("status", { origin: "https://sibling.example", cookie: sid })), null);
  assert.equal(await verify(request("status", { cookie: sid + "; " + sid })), null);
  assert.equal(await verify(request("status", { cookie: sid.replace(/=./, "=!") })), null);
  assert.equal((await handle(request("verify", { body: { code }, cookie: challenge }))).status, 401);

  jumpClock(61);
  const sendAgain = await handle(request("request", { body: { send: true } }));
  assert.equal(sendAgain.status, 202);
  challenge = extract(sendAgain, "__Host-hdms-owner-challenge");
  const wrongCode = await wrongOwnerCode();
  assert.equal((await handle(request("verify", { body: { code: wrongCode }, cookie: challenge }))).status, 401);
  assert.equal(records.size, 1);
  jumpClock(61);
  const sendThird = await handle(request("request", { body: { send: true } }));
  assert.equal(sendThird.status, 202);
  const second = await handle(request("verify", { body: { code: readCode() }, cookie: extract(sendThird, "__Host-hdms-owner-challenge") }));
  assert.equal(second.status, 200);
  const another = extract(second, "__Host-hdms-owner-session");
  assert.notEqual(sid, another);
  assert.deepEqual(await verify(request("status", { cookie: another, headers: { "user-agent": "synthetic-mobile" } })), { subject: ownerSubject });
  assert.equal((await handle(request("logout", { body: { confirm: true }, cookie: sid }))).status, 200);
  assert.equal(await verify(request("status", { cookie: sid })), null);
  if (realTTL) assert.ok([...records.values()][0].expiresAt <= now() + 300);
  await revoke();
  assert.equal(await verify(request("status", { cookie: another })), null);
};

test("shared opaque session handles deliberate OTP action and denies missing, forged, duplicate, wrong-owner, replay and revoked sessions", async () => {
  let code, clock = Math.floor(Date.now() / 1000), revoked = false;
  const now = () => clock;
  const records = new Map();
  const auth = {
    requestOtp: email => { assert.equal(email, ownerEmail); code = "654321"; },
    verifyOtp: (email, value) => ({ user: { id: email === ownerEmail && value === code ? "owner-id" : "other-id" },
      expires_at: now() + 600, access_token: "synthetic-provider-token" }),
    getUser: token => { assert.equal(token, "synthetic-provider-token"); return revoked ? null : { id: "owner-id" }; },
  };
  await prove({ ownerSubject: "owner-id", auth, records, now, readCode: () => code, wrongOwnerCode: async () => "123456",
    revoke: async () => { revoked = true; }, jumpClock: seconds => { clock += seconds; } });
});

test("pinned local GoTrue verifies numeric OTP and revalidates current owner without sending mail", { skip: !localDb }, async () => {
  const service = process.env.QA_LOCAL_SERVICE_ROLE_KEY, key = process.env.QA_LOCAL_ANON_KEY;
  assert.ok(service && key && service !== key, "disposable loopback keys required");
  async function admin(path, body, method = "POST") {
    const r = await fetch(local + "/auth/v1/admin/" + path, { method, redirect: "error",
      headers: { apikey: service, authorization: "Bearer " + service, "content-type": "application/json" },
      body: JSON.stringify(body) });
    assert.ok(r.ok, "disposable admin operation succeeded"); return r.json();
  }
  const owner = await admin("users", { email: ownerEmail, email_confirm: true });
  await admin("users", { email: otherEmail, email_confirm: true });
  const noSend = async email => (await admin("generate_link", { type: "magiclink", email })).email_otp;
  let code;
  const transport = createGoTrueOwnerAuth({ origin: local, key, allowDisposableLoopback: true });
  assert.throws(() => transport.requestOtp(ownerEmail), /mail_disabled/);
  let shift = 0;
  const auth = { ...transport, requestOtp: async email => { code = await noSend(email); } };
  await prove({ ownerSubject: owner.id, auth, records: new Map(), now: () => Math.floor(Date.now() / 1000) + shift,
    readCode: () => code, wrongOwnerCode: () => noSend(otherEmail), jumpClock: seconds => { shift += seconds; }, realTTL: true,
    revoke: async () => { await admin("users/" + owner.id, { ban_duration: "24h" }, "PUT"); } });
});
