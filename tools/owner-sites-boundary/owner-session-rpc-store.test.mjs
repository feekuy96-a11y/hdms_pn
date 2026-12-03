import assert from "node:assert/strict";
import { createHash, createHmac } from "node:crypto";
import { execFileSync } from "node:child_process";
import { test } from "node:test";
import { createOwnerSessionRpcStore } from "./owner-session-rpc-store.mjs";

const owner = "fixture-owner";
const origin = "http://127.0.0.1:45821";
const issued = "disposable-synthetic-gotrue-credential-for-encryption-proof";
const storageKey = new Uint8Array(32).fill(4);
const fixedHash = input => createHash("sha256").update(input).digest("base64url");
const actual = process.env.HDMS_OWNER_SESSION_PG_QA === "1";
const epoch = () => Math.floor(Date.now() / 1000);

test("encryption before wire, server credential only, fixed gateway and tamper-denial", async () => {
  assert.throws(() => createOwnerSessionRpcStore({ gatewayOrigin: origin, getServiceAssertion: () => "x",
    encryptionKey: storageKey, expectedNonceIssuer: "owner" }), /invalid_owner_store_configuration/);
  const expiresAt = epoch() + 200, key = fixedHash("test"), different = fixedHash("different");
  let captured;
  const store = createOwnerSessionRpcStore({ gatewayOrigin: "https://disposable.invalid",
    getServiceAssertion: async () => "fixture-server-only", encryptionKey: storageKey,
    expectedNonceIssuer: "owner", fetchImpl: async (url, data) => {
      assert.equal(url, "https://disposable.invalid/rpc/hdms_owner_session_store");
      assert.equal(data.redirect, "error");
      assert.equal(data.headers.authorization, "Bearer fixture-server-only");
      const body = JSON.parse(data.body);
      assert.ok(!data.body.includes(issued));
      if (body.p_op === "issue_session") { captured = body.p_sealed; return Response.json(true); }
      return Response.json({ expiresAt, sealed: captured });
    } });
  await store.issueSession(key, { accessToken: issued, expiresAt });
  assert.match(captured, /^[\w-]+$/);
  assert.deepEqual(await store.readSession(key), { accessToken: issued, expiresAt });
  await assert.rejects(store.readSession(different), /owner_store_invalid_record/);
  const signature = captured[50] === "A" ? "B" : "A";
  captured = captured.slice(0,50) + signature + captured.slice(51);
  await assert.rejects(store.readSession(key), /owner_store_invalid_record/);
});

test("real isolated PostgREST/Postgres: roles, atomic single-use claims, encrypted rows, expiry and exact revocation", { skip: !actual }, async () => {
  const tokenKey = process.env.HDMS_PGRST_FIXTURE_KEY;
  assert.ok(tokenKey?.startsWith("hdms-qa-"));
  const token = role => {
    const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
    const payload = Buffer.from(JSON.stringify({ role, aud: "hdms-owner-storage-qa", exp: epoch() + 120 })).toString("base64url");
    const body = header + "." + payload;
    return body + "." + createHmac("sha256", tokenKey).update(body).digest("base64url");
  };
  const base = { gatewayOrigin: origin, allowDisposableLoopback: true, encryptionKey: storageKey, expectedNonceIssuer: "fixed-issuer" };
  const store = createOwnerSessionRpcStore({ ...base, getServiceAssertion: () => token("hdms_owner_session_executor") });
  const worker2 = createOwnerSessionRpcStore({ ...base, getServiceAssertion: () => token("hdms_owner_session_executor") });
  const wrong = createOwnerSessionRpcStore({ ...base, getServiceAssertion: () => token("hdms_fixture_anon") });
  const key = fixedHash("ready");
  await assert.rejects(wrong.readSession(key), /owner_store_unavailable/);
  const anonymous = await fetch(origin + "/rpc/hdms_owner_session_store", {
    method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ p_op: "read_session", p_key: key, p_exp: null, p_sealed: null }),
  });
  assert.ok([401,403,404].includes(anonymous.status));
  const wonOnce = results => assert.equal(results.filter(x => x === true).length, 1);
  wonOnce(await Promise.all([store.reserveSend(owner, epoch()), worker2.reserveSend(owner, epoch())]));
  await store.issueChallenge(key, epoch() + 120);
  wonOnce(await Promise.all([worker2.consumeChallenge(key), store.consumeChallenge(key), worker2.consumeChallenge(key)]));
  assert.equal(await store.consumeChallenge(key), false);
  const proposal = { issuer: "fixed-issuer", nonce: "00000000-0000-0000-0000-000000000001", expiresAt: epoch() + 20 };
  assert.equal(await store.reserveNonce({ ...proposal, issuer: "foreign" }), false);
  wonOnce(await Promise.all([store.reserveNonce(proposal), worker2.reserveNonce(proposal), store.reserveNonce(proposal)]));
  assert.equal(await worker2.reserveNonce(proposal), false);
  const expiryProbe = fixedHash("short-lived");
  await store.issueChallenge(expiryProbe, epoch()+2);
  await new Promise(resolve => setTimeout(resolve, 2300));
  assert.equal(await worker2.consumeChallenge(expiryProbe), false);
  await assert.rejects(store.reserveNonce({ ...proposal, nonce: "00000000-0000-0000-0000-000000000002", expiresAt: epoch() - 1 }),
    /owner_store_unavailable/);
  await assert.rejects(store.issueChallenge(fixedHash("overlong"), epoch() + 3600), /owner_store_unavailable/);
  const first = fixedHash("browser1"), second = fixedHash("browser2");
  const expiresAt = epoch() + 180;
  await store.issueSession(first, { accessToken: issued, expiresAt });
  await worker2.issueSession(second, { accessToken: issued, expiresAt });
  assert.deepEqual(await worker2.readSession(first), { accessToken: issued, expiresAt });
  assert.deepEqual(await store.readSession(second), { accessToken: issued, expiresAt });
  const rows = execFileSync("docker", ["exec", process.env.HDMS_QA_PG_CONTAINER, "psql", "-XAt", "-U", "postgres",
    "-d", "hdms_owner_qa", "-c", "select sealed from owner_session_private.entries where namespace='session' order by entry_key"],
  { encoding: "utf8" }).trim().split("\n");
  assert.equal(rows.length, 2);
  assert.notEqual(rows[0], rows[1]);
  assert.ok(rows.every(row => !row.includes(issued)));
  assert.equal(await worker2.deleteSession(first), true);
  assert.equal(await store.readSession(first), null);
  assert.deepEqual(await store.readSession(second), { accessToken: issued, expiresAt });
  const differentKey = createOwnerSessionRpcStore({ ...base, encryptionKey: new Uint8Array(32).fill(9),
    getServiceAssertion: () => token("hdms_owner_session_executor") });
  await assert.rejects(differentKey.readSession(second), /owner_store_invalid_record/);
});
