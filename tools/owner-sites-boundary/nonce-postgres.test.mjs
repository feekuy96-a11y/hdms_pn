import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { test } from "node:test";
import { signIsolatedBrokerAssertion, verifyIsolatedBrokerAssertion } from "./assertion-reference.mjs";

const container = process.env.HDMS_QA_PG_CONTAINER;
const run = promisify(execFile);
const issuer = "qa-sites-broker", audience = "qa-private-split-receiver", subject = "qa-approved-editor";
const detourId = "D2-12345678-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
const body = JSON.stringify({ action: "saveDraftDirection", detourId, direction: "ab", expectedRevision: 2,
  operationId: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", details: { guidance: "สมมุติ" } });
const now = () => Math.floor(Date.now() / 1000);
if (process.env.HDMS_QA_DISPOSABLE !== "1" || !/^[a-f0-9]{64}$/.test(container ?? "")) {
  throw new Error("Run only against dedicated disposable local PostgreSQL");
}

const psql = async sql => (await run("docker", ["exec", container, "psql", "-X", "-Atq",
  "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", "hdms_owner_qa", "-c", sql], { timeout: 20_000 })).stdout.trim();

test("real Postgres atomic nonce fixture, signed exact transport, and independent sessions", async () => {
  const keys = await crypto.subtle.generateKey("Ed25519", false, ["sign","verify"]);
  const foreign = await crypto.subtle.generateKey("Ed25519", false, ["sign","verify"]);
  let claimsAttempted = 0, scopedWork = 0;
  const sign = (overrides = {}) => signIsolatedBrokerAssertion({issuer,audience,subject,nonce:crypto.randomUUID(),now:now(),
    key:keys.privateKey,rawBody:body,...overrides});
  const claim = async ({issuer: claimIssuer, nonce, expiresAt}) => {
    // Defense for this CLI driver only. Production SQL access must use bound parameters.
    assert.equal(claimIssuer,issuer);
    assert.match(nonce,/^[a-f0-9-]{36}$/i);
    assert.ok(Number.isSafeInteger(expiresAt));
    claimsAttempted++;
    return await psql(`set role hdms_fixture_verified_receiver; select owner_nonce_qa.consume('qa-sites-broker','${nonce}',${expiresAt});`) === "t";
  };
  const expectedScope = ctx => ctx.subject === subject && ctx.action === "saveDraftDirection" &&
    ctx.resource === detourId && ctx.direction === "ab";
  const receive = async ({ assertion, rawBody = body, browserOrigin, authorizer = expectedScope, claimNonce = claim }) => {
    // Dedicated server-to-server adapter never serves browser requests or trusts Origin as identity.
    if (browserOrigin !== undefined) return false;
    const exp = assertion?.claims?.exp;
    const accepted = await verifyIsolatedBrokerAssertion({ assertion, rawBody, issuer, audience, expectedSubject:subject,
      now:now(), publicKey:keys.publicKey, reserveNonce:claimNonce, authorizeResource:ctx => exp > now() && authorizer(ctx) });
    if (!accepted || exp <= now()) return false;
    scopedWork++;
    return true;
  };

  const signed = await sign();
  for (const case_ of [
    { assertion:signed, browserOrigin:"https://preview-fixture.invalid" },
    { assertion:signed, rawBody:body+" " },
    { assertion:signed, rawBody:body.replace('"ab"','"ba"') },
    { assertion:await sign({key:foreign.privateKey}) },
    { assertion:await sign({audience:"wrong-receiver"}) },
    { assertion:await sign({issuer:"wrong-site"}) },
    { assertion:await sign({subject:"foreign-actor"}) },
    { assertion:await sign({now:now()-60}) },
  ]) assert.equal(await receive(case_), false);
  assert.equal(claimsAttempted,0,"invalid/stale/foreign requests stop before the nonce database");
  assert.equal(scopedWork,0);

  const results = await Promise.all(Array.from({ length:8 },()=>receive({assertion:signed})));
  assert.equal(results.filter(Boolean).length,1,"one winner across eight distinct PostgreSQL connections");
  assert.equal(scopedWork,1);
  assert.equal(await psql("select count(*) from owner_nonce_qa.claims;"),"1");
  assert.equal(await receive({assertion:signed}),false,"subsequent process remains denied");
  assert.equal(scopedWork,1);

  const signedForOtherResource = await sign({rawBody:body.replace("12345678","87654321")});
  assert.equal(await receive({assertion:signedForOtherResource,rawBody:body.replace("12345678","87654321")}),false);
  assert.equal(scopedWork,1,"a valid signature alone gives no resource permission");
  const signedForUnavailableStore = await sign();
  assert.equal(await receive({assertion:signedForUnavailableStore,claimNonce:async()=>{throw new Error("fixture no store")}}),false);
  assert.equal(scopedWork,1);

  const nonce = crypto.randomUUID();
  await assert.rejects(psql(`set role hdms_fixture_public; select owner_nonce_qa.consume('qa-sites-broker','${nonce}',${now()+20});`),/permission denied/);
  await assert.rejects(psql("set role hdms_fixture_verified_receiver; delete from owner_nonce_qa.claims;"),/permission denied/);
  assert.equal(await psql(`set role hdms_fixture_verified_receiver; select owner_nonce_qa.consume('qa-sites-broker','${nonce}',${now()-1});`),"f");
  assert.equal(await psql(`set role hdms_fixture_verified_receiver; select owner_nonce_qa.consume('qa-sites-broker','${nonce}',${now()+60});`),"f");
});
