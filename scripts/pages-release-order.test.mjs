import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";

const yaml = readFileSync(new URL("../.github/workflows/deploy.yml", import.meta.url), "utf8");
const run = yaml.match(/^        id: release\n[\s\S]*?^        run: \|\n((?:^ {10}[^\n]*\n)+)/m)?.[1];
assert.ok(run, "extract the real release guard");
assert.doesNotMatch(yaml, /^(concurrency:| +cancel-in-progress: true$)/m);
assert.match(yaml, /^  deploy:\n[\s\S]*?^    concurrency:\n      group: github-pages\n      queue: max$/m);
assert.match(yaml, /^      - id: deployment\n        if: steps\.release\.outputs\.approved == 'true'$/m);
assert.match(yaml, /github\.event_name == 'workflow_dispatch' && github\.ref == 'refs\/heads\/main'/);
assert.match(yaml, /github\.event\.workflow_run\.conclusion == 'success' &&\s+github\.event\.workflow_run\.event == 'push' && github\.event\.workflow_run\.head_branch == 'main' &&\s+github\.event\.workflow_run\.head_repository\.full_name == github\.repository/);
const [ref, release] = ["ref", "RELEASE_SHA"].map(key => yaml.match(new RegExp(`^ +${key}: (.+)$`, "m"))?.[1]);
assert.ok(ref);
assert.equal(release, ref, "build and release must use the same revision");

const a = "a".repeat(40), b = "b".repeat(40), c = "c".repeat(40);
const stub = [
  "gh() {",
  '  [[ "$1" == api && "$3" == --jq ]] || return 96',
  '  case "$2:$4" in',
  '    "repos/test/fixture/git/ref/heads/main:.object.sha") [[ "$BROKEN" != ref ]] || return 97; echo "$MAIN";;',
  '    "repos/test/fixture/actions/workflows/ci.yml/runs?branch=main&event=push&status=success&head_sha=$RELEASE_SHA&per_page=1:.total_count") [[ "$BROKEN" != ci ]] || return 98; echo "$CI";;',
  '    *) return 99;;',
  "  esac",
  "}",
].join("\n");

const temp = mkdtempSync(join(tmpdir(), "hdms-pages-order-"));
const output = join(temp, "output");
after(() => rmSync(temp, { recursive: true, force: true }));

function approval(main, sha, { event = "workflow_run", ci = "", broken = "" } = {}) {
  writeFileSync(output, "");
  const p = spawnSync("bash", ["-e", "-o", "pipefail"], {
    input: `${stub}\n${run}`, encoding: "utf8",
    env: { ...process.env, GITHUB_REPOSITORY: "test/fixture", GITHUB_EVENT_NAME: event,
      GITHUB_OUTPUT: output, RELEASE_SHA: sha, MAIN: main, CI: ci, BROKEN: broken },
  });
  assert.ifError(p.error);
  return [p.status, /^approved=true$/m.test(readFileSync(output, "utf8"))];
}
test("any order of completed CI runs still releases only current main", () => {
  for (const order of [[a,b,c],[a,c,b],[b,a,c],[b,c,a],[c,a,b],[c,b,a]]) {
    assert.deepEqual(order.map(sha => approval(c, sha)), order.map(sha => [0,sha === c]));
  }
  assert.deepEqual([approval(a, a), approval(b, b), approval(b, a)], [[0,true],[0,true],[0,false]]);
});
test("manual and API failures cannot release an unapproved SHA", () => {
  const manual = { event: "workflow_dispatch", ci: "1" };
  assert.deepEqual(approval(b, a, manual), [0,false]);
  assert.deepEqual(approval(b, b, manual), [0,true]);
  for (const ci of ["0", "garbled"]) assert.deepEqual(approval(b, b, { ...manual, ci }), [1,false]);
  assert.deepEqual(approval("null", b), [1,false]);
  assert.deepEqual(approval(b, b, { broken: "ref" }), [97,false]);
  assert.deepEqual(approval(b, b, { ...manual, broken: "ci" }), [98,false]);
});
