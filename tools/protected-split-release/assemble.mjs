import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { createHash } from "node:crypto";

const revisions = {
  receiver: "9ce40c757f35d9807c6ded2818003543e6ac5dda",
  sideRevisions: "470dbb6a5e77373ab0cb6e68cc98968b2f28f07e",
  hostedGateway: "c8eeee3c1d251386c0a820a17e46c476dfab42e3",
  mediaProof: "c0ab6b320e78b824bedc7a2312f5e7341128424c",
};
const [destination, ...checkouts] = process.argv.slice(2);
assert.ok(destination && checkouts.length === 4, "usage: assemble.mjs new-output receiver side-revisions host media");
const output = resolve(destination);
const [receiver, side, host, media] = checkouts.map(p => resolve(p));
for (const [index, pinned] of Object.values(revisions).entries()) {
  const actual = execFileSync("git", ["-C", checkouts[index], "rev-parse", "HEAD"], { encoding: "utf8" }).trim();
  assert.equal(actual, pinned, "requires the exact reviewed inputs");
  assert.equal(execFileSync("git", ["-C", checkouts[index], "status", "--porcelain"], { encoding: "utf8" }).trim(), "", "expected clean staging checkouts");
}
mkdirSync(output);
execFileSync(process.execPath, [join(side, "tools/protected-split-side-persistence/stage-source.mjs"), receiver], { stdio: "inherit" });

const files = {};
function include(source, path, target = path) {
  const result = join(output, target);
  mkdirSync(dirname(result), { recursive: true });
  copyFileSync(join(source, path), result);
  files[target] = createHash("sha256").update(readFileSync(result)).digest("hex");
}
const root = "supabase/functions/";
for (const p of [
  "_shared/google-maps-ordered-anchors.ts", "_shared/hdms-private-owner-proof.mjs",
  "hdms-owner-split-drafts/index.ts", "hdms-owner-split-drafts/receiver.ts", "hdms-owner-split-drafts/runtime.ts",
  "hdms-owner-split-media/index.ts", "hdms-split-detour-drafts/contract.ts",
  "hdms-split-detour-drafts/handler.ts", "hdms-split-detour-drafts/route-fields.ts",
]) include(receiver, root + p);
include(media, root + "_shared/hdms-private-owner-media.mjs");
for (const name of ["worker.mjs", "split-host-gateway.mjs"])
  include(host, "tools/owner-sites-boundary/" + name, "host/" + name);

const gateway = "host/split-host-gateway.mjs";
const gatewayPath = join(output, gateway);
const before = "      const record = summary(result.data);";
const outputShape = "      return reply(200,{...record,details});";
const original = readFileSync(gatewayPath, "utf8");
for (const match of [before, outputShape])
  assert.equal(original.split(match).length, 2, "drift in #275 response allowlist");
const changed = original.replace(before, `${before}
      const {ab,ba} = result.data.directionRevisions ?? {};
      if (![ab,ba].every(value => Number.isInteger(value) && value >= 0 && value < 2147483647))
        throw new Error("invalid direction revisions");`)
  .replace(outputShape, "      return reply(200,{...record,directionRevisions:{ab,ba},details});");
writeFileSync(gatewayPath, changed);
files[gateway] = createHash("sha256").update(changed).digest("hex");

for (const [file, target] of [
  ["tools/owner-edge-request-proof/owner-nonce.sql", "nonce"],
  ["supabase/migrations/20261202142600_private_split_detour_rpc.sql", "staged-stage2"],
  ["tools/private-split-actor-attribution/stage3-actor-rpc.sql", "stage3"],
]) include(receiver, file, "schema-reference/" + target + ".review.txt");

writeFileSync(join(output, "MANIFEST.json"), JSON.stringify({
  purpose: "Review only. Not a hosted bundle or production migration. No admin link or deployed flags.",
  upstream: revisions, runtimeFlagsDefaultOff: ["HDMS_OWNER_SPLIT_EDGE_ENABLED", "HDMS_OWNER_SPLIT_MEDIA_EDGE_ENABLED"],
  files,
}, null, 2) + "\n");
