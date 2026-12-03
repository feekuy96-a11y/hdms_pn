import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import test from "node:test";
import { fileURLToPath } from "node:url";

const script = fileURLToPath(new URL("../../scripts/resolve-normal-basemap-rollout.mjs", import.meta.url));
const profiles = [
  { event: "workflow_run", branch: "main", ref: "refs/heads/unrelated", main: true },
  { event: "workflow_run", branch: "topic", ref: "refs/heads/main", main: false },
  { event: "workflow_dispatch", branch: "topic", ref: "refs/heads/main", main: true },
  { event: "workflow_dispatch", branch: "main", ref: "refs/heads/topic", main: false },
  { event: "push", branch: "main", ref: "refs/heads/main", main: false },
];
for (const profile of profiles) {
  test(`${profile.event} ${profile.branch} ${profile.ref} uses exact setting, not Actions coercion`, () => {
    for (const [value, category] of [[undefined, "unset"], ["", "unset"], ["0", "rollback"], ["1", "enabled"], ["bogus", "invalid"]]) {
      const folder = mkdtempSync(join(tmpdir(), "basemap-rollout-"));
      try {
        const envFile = join(folder, "env");
        const env = {
          GITHUB_ENV: envFile, GITHUB_EVENT_NAME: profile.event, GITHUB_REF: profile.ref, HDMS_WORKFLOW_RUN_BRANCH: profile.branch,
          ...(value === undefined ? {} : { HDMS_BASEMAP_NORMAL_SETTING: value }),
        };
        const job = spawnSync(process.execPath, [script], { env, encoding: "utf8" });
        assert.equal(job.status, 0, job.stderr);
        const expected = profile.main && ["unset", "enabled"].includes(category) ? "1" : "0";
        assert.equal(readFileSync(envFile, "utf8"), `NEXT_PUBLIC_HDMS_COMBINED_BASEMAP_NORMAL=${expected}\n`);
        assert.equal(job.stdout.trim(), `Normal basemap rollout: branch=${profile.main ? "main" : "other"} setting=${category} enabled=${expected}`);
      } finally { rmSync(folder, { recursive: true, force: true }); }
    }
  });
}
