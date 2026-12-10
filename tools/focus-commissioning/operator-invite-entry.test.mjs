import assert from "node:assert/strict";
import test from "node:test";
import { buildOperatorInviteEdge } from "./operator-invite-edge.candidate.ts";

const origin = "https://fixture.example";
const projectRef = "a".repeat(20);
const values = {
  SUPABASE_URL: `https://${projectRef}.supabase.co`,
  HDMS_FOCUS_WEB_ORIGIN: origin,
};
const approvedDsn = `postgresql://hdms_focus_operator_invite_runtime:fixture@db.${projectRef}.supabase.co:5432/postgres`;
const request = (token, from = origin, method = "POST") => new Request("https://fixture.invalid", {
  method,
  body: method === "POST" ? "{}" : undefined,
  headers: { Origin: from, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
});

test("operator mount stays dark or unavailable without its exact opt-in and dedicated database URL", async () => {
  for (const settings of [
    { ...values, HDMS_FOCUS_OPERATOR_INVITE_DATABASE_URL: approvedDsn },
    { ...values, HDMS_FOCUS_OPERATOR_INVITE_ENABLED: "1" },
    { ...values, HDMS_FOCUS_OPERATOR_INVITE_ENABLED: "1", HDMS_FOCUS_OPERATOR_INVITE_DATABASE_URL: approvedDsn.replace("hdms_focus_operator_invite_runtime", "postgres") },
  ]) {
    const handler = buildOperatorInviteEdge(
      { get: (name) => settings[name] },
      () => assert.fail("must not construct a connection"),
    );
    const reply = await handler(request("invalid"));
    assert.equal(reply.status, 503);
    assert.equal(reply.headers.get("Cache-Control"), "private, no-store");
    assert.deepEqual(await reply.json(), { status: "unavailable" });
  }
});

test("configured operator mount uses verify-full and does not accept pilot tokens or wrong origins", async () => {
  const settings = { ...values, HDMS_FOCUS_OPERATOR_INVITE_ENABLED: "1", HDMS_FOCUS_OPERATOR_INVITE_DATABASE_URL: approvedDsn };
  const handler = buildOperatorInviteEdge({ get: (name) => settings[name] }, (opts) => {
    assert.equal(opts.user, "hdms_focus_operator_invite_runtime");
    assert.equal(opts.ssl, "verify-full");
    return { begin: () => assert.fail("a denied request must not open a transaction") };
  });
  assert.equal((await handler(request("hfi1_" + "A".repeat(43)))).status, 403);
  const wrongOrigin = await handler(request("hfo1_" + "A".repeat(43), "https://other.example"));
  assert.equal(wrongOrigin.status, 403);
  assert.equal(wrongOrigin.headers.get("Access-Control-Allow-Origin"), null);
  const preflight = await handler(request("", origin, "OPTIONS"));
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get("Access-Control-Allow-Origin"), origin);
  assert.equal(preflight.headers.get("Cache-Control"), "private, no-store");
});
