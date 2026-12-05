import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

function sql(statement) {
  return execFileSync("docker", ["exec", "-i", "hdms-split-browser", "psql", "-XAtq", "-h", "127.0.0.1", "-U", "postgres", "-v", "ON_ERROR_STOP=1"], {
    input: statement, encoding: "utf8",
  }).trim();
}

export async function protectedFixture(origin, title) {
  assert.ok(process.env.SPLIT_PROOF_FIXTURE, "exact #331 assembly is required");
  const load = path => import(pathToFileURL(resolve(process.env.SPLIT_PROOF_FIXTURE, path)).href);
  const { createManagedOwnerSigner, opaqueOwnerActor } = await load("supabase/functions/_shared/hdms-private-owner-proof.mjs");
  const { createProtectedSplitReceiver, actorRpc, splitPath, splitIssuer, splitAudience } = await load("supabase/functions/hdms-owner-split-drafts/receiver.ts");
  const ownerId = "synthetic-owner-" + crypto.randomUUID(), edgeOrigin = "https://split-edge-fixture.invalid";
  const identity = { ownerId, siteOrigin: origin, issuer: splitIssuer };
  const keys = await crypto.subtle.generateKey("Ed25519", false, ["sign", "verify"]);
  const actor = await opaqueOwnerActor(identity);
  const actorHash = Buffer.from(actor, "base64url").toString("hex");
  const signer = createManagedOwnerSigner({
    ...identity, enabled: true, nativeDispatchVerified: true, audience: splitAudience,
    path: splitPath, getChatGPTUser: async () => ({ userId: ownerId }), privateKey: keys.privateKey,
  });
  const nonces = new Set(), images = new Map();
  const receiver = createProtectedSplitReceiver({
    enabled: true, edgeOrigin, siteOrigin: origin, publicKey: keys.publicKey, expectedActor: actor,
    async consumeNonce({ nonce }) { if (nonces.has(nonce)) return false; nonces.add(nonce); return true; },
    async serverRpc(name, args) {
      assert.equal(name, actorRpc);
      assert.equal(args.p_actor_hash, actorHash);
      const encoded = Buffer.from(JSON.stringify(args)).toString("base64");
      const output = sql(`set role service_role;
with x as (select convert_from(decode('${encoded}','base64'),'UTF8')::jsonb as p)
select public.doh_staff_actor_split_detour_draft(p->>'p_actor_hash',p->>'p_action',p->>'p_id',
(p->>'p_expected')::integer,(p->>'p_operation')::uuid,p->>'p_fingerprint',p->'p_payload',
p->>'p_direction',coalesce((p->>'p_limit')::integer,25))::text from x;`);
      return { data: JSON.parse(output) };
    },
    createStorage: () => ({
      async upload(path, bytes, type) { images.set(path, { bytes: Buffer.from(bytes), type }); },
      async remove(paths) { for (const path of paths) images.delete(path); },
      async sign() { throw Error("must not expose a provider URL"); },
      async download() { throw Error("media transport is a fixture"); },
    }),
  });
  const signed = async raw => {
    const req = new Request(origin + "/api/owner/split-drafts", { method: "POST",
      headers: { Origin: origin, "Sec-Fetch-Site": "same-origin" }, body: raw });
    const assertion = await signer(req, raw);
    assert.ok(assertion);
    const response = await receiver(new Request(edgeOrigin + splitPath, { method: "POST",
      headers: { "Content-Type": "application/json", "X-HDMS-Owner-Assertion": assertion }, body: raw }));
    const text = await response.text();
    assert.equal(response.status, 200, text);
    assert.doesNotMatch(text, /photoPath|X-HDMS-Owner-Assertion|https:/);
    return JSON.parse(text);
  };
  const initial = await signed(JSON.stringify({ action: "createDraft", operationId: crypto.randomUUID(), shared: { name: title, mode: "TWO_WAY" } }));
  assert.deepEqual(initial.directionRevisions, { ab: 0, ba: 0 });
  const detourId = initial.detourId;
  // Browser media URLs are synthetic. The protected receiver writes the bytes
  // into the test adapter and only reports whether the stored slot has a photo.
  const media = new Map();
  const request = async raw => {
    const result = await signed(raw);
    if (result.details) {
      assert.equal(result.detourId, detourId);
      for (const direction of ["ab", "ba"]) {
        for (const slot of ["start", "end"]) {
          const endpoint = result.details[direction]?.[slot];
          if (!endpoint?.hasPhoto) continue;
          const files = [...images].filter(([path]) => path.startsWith(detourId + "/") && path.endsWith("/" + direction + "/" + slot));
          assert.equal(files.length, 1, "fixture only writes each photo slot once");
          const url = "/api/owner/split-media/fixture-" + direction + "-" + slot;
          media.set(url, files[0][1]);
          endpoint.url = url;
        }
      }
    }
    return result;
  };
  function verifySaved() {
    const records = sql("select count(*) from hdms_private.split_detour_operations where actor_hash = '" + actorHash + "' and operation_action='saveDraftDirection';");
    assert.equal(records, "2");
    assert.equal(images.size, 4);
  }
  return { initial, request, media, verifySaved };
}
