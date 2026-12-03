import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import ts from "typescript";

const compile = async path => ts.transpileModule(await readFile(new URL(path, import.meta.url), "utf8"), {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText;
const virtual = source => "data:text/javascript;base64," + Buffer.from(source).toString("base64");
const contract = virtual(await compile("../../lib/public-confirmed-turn-projection.ts"));
const { attachPublicFocusTurnLifecycle } = await import(virtual(
  (await compile("../../components/map/public-focus-turn-lifecycle.ts"))
    .replace("../../lib/public-confirmed-turn-projection", contract),
));

const current = { state: "PUBLISHED", routeId: "DT-example", direction: "FORWARD", revision: "a".repeat(64),
  guidance: [{ id: "pub-2", number: 2, maneuver: "LEFT", instruction: "เลี้ยวซ้าย" }] };
const payload = { version: 1, routeId: current.routeId, direction: current.direction, revision: current.revision,
  turns: [{ id: "pub-2", number: 2, coordinate: [101.23, 6.81] }] };

function instrument(overrides = {}) {
  const state = { calls: [], mounts: [], removals: 0, stopListening: 0, stopLease: 0 };
  state.cleanup = attachPublicFocusTurnLifecycle({
    enabled: true, current, online: () => true,
    readFresh: async (...args) => { state.calls.push(args); return payload; },
    mount: x => { state.mounts.push(x); return () => { state.removals++; }; },
    onInvalidate: cb => { state.offline = cb; return () => { state.stopListening++; }; },
    startLease: cb => { state.expire = cb; return () => { state.stopLease++; }; },
    ...overrides,
  });
  return state;
}
const tick = () => new Promise(resolve => setImmediate(resolve));
test("disabled/offline/ineligible scope has no network or marker work", async () => {
  for (const options of [{ enabled: false }, { online: () => false }, { current: { ...current, revision: "" } }]) {
    const s = instrument(options);
    await tick();
    assert.deepEqual(s.calls, []);
    assert.deepEqual(s.mounts, []);
    s.cleanup();
  }
});
test("mounts only verified wire data and clears existing markers on invalidation/expiry", async () => {
  for (const signal of ["offline", "expire", "cleanup"]) {
    const s = instrument();
    await tick();
    assert.deepEqual(s.mounts[0].turns.map(t => t.number), [2]);
    assert.deepEqual(s.calls[0][0], { routeId: current.routeId, direction: current.direction, revision: current.revision });
    s[signal]();
    s.cleanup();
    assert.equal(s.calls[0][1].aborted, true);
    assert.deepEqual([s.removals,s.stopListening,s.stopLease],[1,1,1]);
  }
});
test("stale/foreign/revoked/offline response rejected, no fallback", async () => {
  for (const value of [null, { ...payload, revision: "b".repeat(64) }, { ...payload, routeId: "DT-other" }, { ...payload, direction: "REVERSE" }]) {
    const s = instrument({ readFresh: async () => value });
    await tick();
    assert.deepEqual(s.mounts, []);
    s.cleanup();
  }
  const s = instrument({ readFresh: async () => { throw new Error("offline"); } });
  await tick();
  assert.equal(s.stopListening, 1);
  assert.deepEqual(s.mounts, []);
});
test("scope switch aborts warm in-flight read, never renders late response over new route", async () => {
  let finish;
  let previousSignal;
  const old = instrument({ readFresh: (_scope, signal) => {
    previousSignal = signal;
    return new Promise(resolve => { finish = resolve; });
  } });
  old.cleanup();
  const reverse = instrument({ current: { ...current, direction: "REVERSE", revision: "b".repeat(64) },
    readFresh: async () => ({ ...payload, direction: "REVERSE", revision: "b".repeat(64) }) });
  finish(payload);
  await tick();
  assert.equal(previousSignal.aborted, true);
  assert.deepEqual(old.mounts, []);
  assert.equal(reverse.mounts[0].direction, "REVERSE");
  reverse.cleanup();
});
