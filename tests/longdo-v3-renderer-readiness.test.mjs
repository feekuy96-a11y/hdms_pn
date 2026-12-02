import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const source = readFileSync(new URL("../docs/map-modules/assets/longdo-v3-renderer/renderer.js", import.meta.url), "utf8");
const origin = "https://feekuy96-a11y.github.io";
const preset = Object.freeze({ name: "traffic composite preset" });
const colorData = Uint8ClampedArray.from([0, 0, 0, 255, 32, 0, 0, 255, 0, 64, 0, 255, 0, 0, 128, 255]);
function renderer(profile = "traffic") {
  const callbacks = {}, signals = [], timers = new Map();
  const state = { layers: [], colors: new Uint8ClampedArray(16), delta: 0, add: null, throwAdd: false };
  let interval = 0, deadline;
  const parent = { postMessage(data, target) { assert.equal(target, origin); signals.push(data.type); } };
  const sdk = {
    EventName: { Ready: "ready", Idle: "idle" },
    Layers: { OSM: "base", POLITICAL: "political", TRAFFIC: preset },
    Map: function () {
      this.Event = { bind(name, cb) { callbacks[name] = cb; } };
      this.Layers = {
        add(value) {
          if (state.throwAdd) throw Error("add failed");
          state.add = value;
        }, list() { return state.layers; },
      };
      this.resize = this.zoom = () => {};
      this.location = ({ x }) => ({ lon: Number.isFinite(x) ? (x - 100) * state.delta / 32 : 0 });
    },
  };
  const host = { clientWidth: 200, clientHeight: 160, querySelector: () => ({width:200,height:160}), addEventListener(name, cb) { callbacks[name] = cb; } };
  const window = { parent, longdo: sdk, addEventListener(name, cb) { callbacks[name] = cb; } };
  const context = {
    window, location: { search: "?profile=" + profile }, URL, URLSearchParams,
    setInterval(cb) { timers.set(++interval, cb); return interval; },
    clearInterval(id) { timers.delete(id); },
    setTimeout(cb, ms) { assert.equal(ms, 20_000); deadline = cb; },
    document: {
      body: { dataset: {} }, getElementById: () => host,
      head: { append(script) { script.onload(); } },
      createElement(name) {
        if (name === "script") return {};
        return { getContext(type) {
          if (type === "webgl2") return { getExtension: () => null };
          return { drawImage() {}, getImageData: () => ({ data: state.colors }) };
        } };
      },
    },
  };
  vm.runInNewContext(source, context);
  callbacks.message({ origin, source: parent, data: { type: "init", channel: "hdms-longdo-osm-v3", profile, key: "TEST_FIXTURE_ONLY_000", lat: 6.85, lon: 101.25, zoom: 14 } });
  return { signals, state, callbacks, deadline: () => deadline(), tick: () => [...timers.values()].forEach(cb => cb()) };
}
const ids = (...ids) => ids.map(id => ({ id }));
const delta = 32 * 360 / (256 * 2 ** 14);
test("traffic waits for both asynchronous exact IDs, a base paint and calibrated projection", () => {
  const check = renderer();
  check.callbacks.ready();
  assert.equal(check.state.add, preset);
  assert.deepEqual(check.signals, ["listen"]);
  check.state.layers = [preset, ...ids("traffic-forward","traffic-reverse-unrelated")];
  check.state.colors = colorData;
  check.state.delta = delta;
  check.tick();
  assert.deepEqual(check.signals, ["listen"]);
  check.state.layers = ids("traffic-forward","traffic-reverse");
  check.state.colors = new Uint8ClampedArray(16);
  check.tick();
  assert.deepEqual(check.signals, ["listen"]);
  check.state.colors = colorData;
  check.state.delta = delta * 2;
  check.callbacks.idle();
  assert.deepEqual(check.signals, ["listen"]);
  check.state.delta = delta;
  check.state.layers = ids("traffic-forward");
  check.tick();
  assert.deepEqual(check.signals, ["listen"]);
  check.state.layers = ids("traffic-forward","traffic-reverse");
  check.tick();
  check.callbacks.idle();
  check.deadline();
  assert.deepEqual(check.signals, ["listen","painted"]);
  check.callbacks.webglcontextlost();
  assert.deepEqual(check.signals, ["listen","painted","failed"]);
});

test("unregistered traffic times out once, and late registration cannot mark it painted", () => {
  const check = renderer();
  check.callbacks.ready();
  check.state.colors = colorData;
  check.state.delta = delta;
  check.state.layers = ids("traffic-forward");
  check.tick();
  check.deadline();
  check.state.layers = ids("traffic-forward","traffic-reverse");
  check.callbacks.idle();
  check.callbacks.webglcontextlost();
  assert.deepEqual(check.signals, ["listen","failed"]);
});

test("provider add failure keeps fallback; non-traffic still paints without traffic IDs", () => {
  const failure = renderer();
  failure.state.throwAdd = true;
  failure.callbacks.ready();
  assert.deepEqual(failure.signals, ["listen","failed"]);
  const osm = renderer("osm");
  osm.callbacks.ready();
  osm.state.colors = colorData;
  osm.state.delta = delta;
  osm.callbacks.idle();
  assert.equal(osm.state.add, null);
  assert.deepEqual(osm.signals, ["listen","painted"]);
});
