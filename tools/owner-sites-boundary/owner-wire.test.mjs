// Disposable transport proof; no Site manifest, database, provider or real credential.
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { createServer, request } from "node:https";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { signIsolatedBrokerAssertion, verifyIsolatedBrokerAssertion } from "./assertion-reference.mjs";
import { normalizeScope } from "./worker.mjs";

const ownerSubject = "synthetic-owner";
const otherSubject = "synthetic-other";
const issuer = "disposable-owner-host";
const fixtures = Object.freeze({
  split: {
    intent: "hdms_owner_split_draft", normalizeScope,
    payload: { action: "saveDraftDirection", detourId: "D2-00000000-0000-0000-0000-000000000001", direction: "ab" },
  },
  longdo: {
    intent: "hdms_owner_longdo_preview",
    // Transport scope only; the feature adapter still validates actual coordinates/entitlement.
    normalizeScope: value => value?.action === "previewRoute" && ["ab", "ba"].includes(value.direction)
      ? { action: value.action, resource: "route-preview", direction: value.direction } : null,
    payload: { action: "previewRoute", direction: "ba", start: [101.2, 6.8], end: [101.3, 6.9] },
  },
});

function certificate(dir, name, kind) {
  const key = join(dir, name + ".key"), cert = join(dir, name + ".pem");
  execFileSync("openssl", ["req", "-x509", "-newkey", "rsa:2048", "-nodes", "-days", "1",
    "-subj", "/CN=" + name, "-addext", "extendedKeyUsage=" + kind,
    "-addext", "subjectAltName=IP:127.0.0.1", "-keyout", key, "-out", cert], { stdio: "ignore" });
  return { key: readFileSync(key), cert: readFileSync(cert) };
}

function post(origin, path, ca, body, headers = {}, peer = {}) {
  return new Promise((resolve, reject) => {
    const outgoing = request(origin + path, { method: "POST", ca, ...peer, agent: false,
      headers: { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(body), ...headers } }, response => {
      response.resume();
      response.once("end", () => resolve(response.statusCode));
      response.once("error", reject);
    });
    outgoing.setTimeout(5000, () => outgoing.destroy(new Error("probe timed out")));
    outgoing.once("error", reject);
    outgoing.end(body);
  });
}

async function readBody(req, limit) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error("probe request too large");
    chunks.push(chunk);
  }
  return new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks));
}

function finish(res, status) {
  res.writeHead(status, { "Cache-Control": "private, no-store" });
  res.end();
}

async function listen(t, credentials, handler) {
  const server = createServer(credentials, (req, res) => {
    Promise.resolve(handler(req, res)).catch(() => finish(res, 403));
  });
  await new Promise((resolve, reject) => { server.once("error", reject); server.listen(0, "127.0.0.1", resolve); });
  t.after(() => new Promise(resolve => server.close(resolve)));
  return `https://127.0.0.1:${server.address().port}`;
}

test("a verified host, not request headers, can send a scoped one-use assertion to a distinct TLS receiver", async t => {
  const dir = mkdtempSync(join(tmpdir(), "hdms-owner-wire-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const server = certificate(dir, "fixture-server", "serverAuth");
  const owner = certificate(dir, "fixture-owner", "clientAuth");
  const other = certificate(dir, "fixture-other", "clientAuth");
  const fingerprints = new Map([[new X509Certificate(owner.cert).fingerprint256, ownerSubject],
    [new X509Certificate(other.cert).fingerprint256, otherSubject]]);
  // Fixture-only genuine TLS identity, substituted for the native host's private authority.
  // Production must NOT install this auth mechanism or interpret any request headers as identity.
  const verifiedIdentity = socket => socket.authorized
    ? fingerprints.get(socket.getPeerCertificate().fingerprint256) : undefined;

  const { publicKey, privateKey } = await crypto.subtle.generateKey("Ed25519", false, ["sign", "verify"]);
  const clock = () => Math.floor(Date.now() / 1000);
  const received = [], downstream = [], signedWire = new Map(), nonceLedger = new Set();
  let reservations = 0;
  let broker;
  broker = await listen(t, server, async (req, res) => {
    const name = req.url?.slice(1);
    if (req.method !== "POST" || !Object.hasOwn(fixtures, name)) return finish(res, 404);
    const contract = fixtures[name], wire = JSON.parse(await readBody(req, 16384));
    received.push(name);
    const audience = broker + "/" + name;
    const signature = Buffer.from(wire.signature ?? "", "base64url");
    if (signature.toString("base64url") !== wire.signature) return finish(res, 403);
    const valid = await verifyIsolatedBrokerAssertion({
      rawBody: wire.rawBody, assertion: { claims: wire.claims, signature },
      issuer, audience, expectedSubject: ownerSubject, contract, now: clock(), publicKey,
      reserveNonce: async ({ issuer: assertedIssuer, nonce }) => {
        // Single-process fixture only. #259 exercises an independent atomic database seam.
        const key = assertedIssuer + ":" + nonce;
        if (nonceLedger.has(key)) return false;
        nonceLedger.add(key); reservations++; return true;
      },
      authorizeResource: scoped => JSON.stringify(scoped) === JSON.stringify({
        subject: ownerSubject, ...contract.normalizeScope(contract.payload),
      }),
    });
    if (!valid) return finish(res, 403);
    downstream.push(name);
    return finish(res, 204);
  });

  let host;
  host = await listen(t, { ...server, requestCert: true, rejectUnauthorized: false, ca: [owner.cert, other.cert] },
    async (req, res) => {
      if (verifiedIdentity(req.socket) !== ownerSubject) return finish(res, 403);
      const name = req.url?.slice(1);
      if (req.method !== "POST" || !Object.hasOwn(fixtures, name) || req.headers.origin !== host ||
          req.headers["sec-fetch-site"] !== "same-origin" || req.headers["content-type"] !== "application/json")
        return finish(res, 403);
      const contract = fixtures[name], rawBody = await readBody(req, 4096);
      const { claims, signature } = await signIsolatedBrokerAssertion({
        issuer, audience: broker + "/" + name, subject: ownerSubject, nonce: crypto.randomUUID(),
        now: clock(), key: privateKey, rawBody, contract,
      });
      const envelope = JSON.stringify({ claims, rawBody, signature: Buffer.from(signature).toString("base64url") });
      signedWire.set(name, envelope); // Probe capture only; never in browser response.
      return finish(res, await post(broker, "/" + name, server.cert, envelope));
    });

  assert.notEqual(host, broker);
  const browser = { Origin: host, "Sec-Fetch-Site": "same-origin" };
  for (const name of Object.keys(fixtures)) {
    const path = "/" + name, raw = JSON.stringify(fixtures[name].payload);
    const before = [received.length, downstream.length, reservations];
    const spoofed = { ...browser, "oai-authenticated-user-id": ownerSubject };
    assert.equal(await post(host, path, server.cert, raw, spoofed), 403);
    assert.equal(await post(host, path, server.cert, raw, spoofed, other), 403);
    assert.equal(await post(host, path, server.cert, raw, { ...browser, Origin: broker }, owner), 403);
    assert.deepEqual([received.length, downstream.length, reservations], before);
    assert.equal(await post(broker, path, server.cert, JSON.stringify({ rawBody: raw }), spoofed), 403);
    assert.deepEqual([downstream.length, reservations], before.slice(1));
    assert.equal(await post(host, path, server.cert, raw, browser, owner), 204);
    const replay = signedWire.get(name);
    const tampered = JSON.parse(replay);
    tampered.rawBody += " ";
    assert.equal(await post(broker, path, server.cert, JSON.stringify(tampered)), 403);
    assert.equal(await post(broker, name === "split" ? "/longdo" : "/split", server.cert, replay), 403);
    assert.equal(await post(broker, path, server.cert, replay), 403);
    assert.deepEqual([downstream.length, reservations], before.slice(1).map(n => n + 1));
  }
  assert.deepEqual(downstream, ["split", "longdo"]);
});
