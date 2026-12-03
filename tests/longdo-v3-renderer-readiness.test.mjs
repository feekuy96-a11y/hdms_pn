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
  const native = new Map();
  const state = { layers: {}, colors: new Uint8ClampedArray(16), delta: 0, add: null, adds: 0,
    throwAdd: false, styleLoaded: false, source: false, sourceLoaded: false,
    rendererAvailable: false, rendererReads: 0 };
  let interval = 0, deadline;
  const parent = { postMessage(data, target) { assert.equal(target, origin); signals.push(data.type); } };
  const sdk = {
    EventName: { Ready: "ready", Idle: "idle" },
    Layers: { OSM: "base", POLITICAL: "political", TRAFFIC: preset },
    Map: function () {
      const nativeRenderer = {
        on(name, cb) { native.set(name, cb); },
        off(name, cb) { assert.equal(native.get(name), cb); native.delete(name); },
        isStyleLoaded() { return state.styleLoaded; },
        getSource(id) { assert.equal(id, "traffic"); return state.source ? {} : undefined; },
        isSourceLoaded(id) { assert.equal(id, "traffic"); return state.sourceLoaded; },
        getLayer(id) { return state.layers[id]; },
      };
      Object.defineProperty(this, "Renderer", { get() {
        state.rendererReads++;
        return state.rendererAvailable && profile !== "incompatible" ? nativeRenderer : undefined;
      } });
      this.Event = { bind(name, cb) { callbacks[name] = cb; } };
      this.Layers = {
        add(value) {
          if (state.throwAdd) throw Error("add failed");
          assert.equal(native.has("sourcedata") && native.has("idle"), true, "listeners already bound before add");
          state.add = value;
          state.adds++;
        }, list() { return state.layers; },
      };
      this.resize = this.zoom = () => {};
      this.location = ({ x }) => ({ lon: Number.isFinite(x) ? (x - 100) * state.delta / 32 : 0 });
    },
  };
  const host = { clientWidth: 200, clientHeight: 160, querySelector: () => ({width:200,height:160}), addEventListener(name, cb) { callbacks[name] = cb; } };
  const window = { parent, longdo: sdk, addEventListener(name, cb) { callbacks[name] = cb; } };
  const activeProfile = profile === "incompatible" ? "traffic" : profile;
  const context = {
    window, location: { search: "?profile=" + activeProfile }, URL, URLSearchParams,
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
  callbacks.message({ origin, source: parent, data: { type: "init", channel: "hdms-longdo-osm-v3", profile: activeProfile, key: "TEST_FIXTURE_ONLY_000", lat: 6.85, lon: 101.25, zoom: 14 } });
  return { signals, state, callbacks, native, deadline: () => deadline(), tick: () => [...timers.values()].forEach(cb => cb()),
    view: (lon) => callbacks.message({ origin, source: parent, data: { type: "view", channel: "hdms-longdo-osm-v3", lon, lat: 6.85, zoom: 14 } }),
    emit: (name, data) => native.get(name)?.(data) };
}
const trafficLayers = () => Object.fromEntries(["traffic-forward", "traffic-reverse"].map(id => [id, { source: "traffic" }]));
const delta = 32 * 360 / (256 * 2 ** 14);
const runningSource = () => ({ dataType: "source", sourceId: "traffic", tile: { featureCount: 0 }, coord: {} });

test("traffic requires base style, traffic tile data, both correctly sourced IDs, loaded state and post-add renderer idle", () => {
  const check = renderer();
  check.state.colors = colorData;
  check.state.delta = delta;
  assert.equal(check.state.rendererReads, 0, "constructor must not read the early wrapper getter");
  check.callbacks.ready();
  check.callbacks.idle();
  check.tick();
  assert.deepEqual(check.signals, ["listen"], "missing native renderer at Ready remains pending");
  assert.equal(check.state.add, null);
  assert.equal(check.native.size, 0);
  check.state.rendererAvailable = true;
  check.tick();
  assert.equal(check.state.add, null, "SDK Ready/Idle and valid renderer alone cannot add traffic");
  check.state.styleLoaded = true;
  check.tick();
  check.tick();
  assert.equal(check.state.add, preset);
  assert.equal(check.state.adds, 1);
  check.state.layers = trafficLayers();
  check.state.source = true;
  check.state.sourceLoaded = true;
  check.emit("sourcedata", { sourceId: "traffic", sourceDataType: "metadata", tile: {} });
  check.emit("sourcedata", { sourceId: "base", tile: {}, coord: {} });
  check.emit("sourcedata", { sourceId: "traffic", sourceDataType: "content" }); // no successfully returned tile
  check.emit("idle");
  assert.deepEqual(check.signals, ["listen"], "style, IDs, metadata and base-only paint cannot pass");

  check.emit("sourcedata", runningSource()); // a decoded but genuinely empty traffic tile is valid
  check.tick();
  assert.deepEqual(check.signals, ["listen"], "a content event without post-add idle is not paint");
  check.state.styleLoaded = false;
  check.emit("idle");
  assert.deepEqual(check.signals, ["listen"]);
  check.state.styleLoaded = true;
  check.state.sourceLoaded = false;
  check.emit("idle");
  assert.deepEqual(check.signals, ["listen"]);
  check.state.sourceLoaded = true;
  check.state.layers["traffic-reverse"] = { source: "other" };
  check.emit("idle");
  assert.deepEqual(check.signals, ["listen"]);
  check.state.layers = trafficLayers();
  check.state.colors = new Uint8ClampedArray(16);
  check.emit("idle");
  assert.deepEqual(check.signals, ["listen"]);
  check.state.colors = colorData;
  check.state.delta = delta * 2;
  check.emit("idle");
  assert.deepEqual(check.signals, ["listen"]);

  check.view(101.26); // a moved viewport needs fresh native Idle
  check.state.delta = delta;
  check.tick();
  assert.deepEqual(check.signals, ["listen"]);
  check.emit("idle");
  check.deadline();
  assert.deepEqual(check.signals, ["listen", "painted"]);
  assert.equal(check.native.size, 0);
  check.callbacks.webglcontextlost();
  assert.deepEqual(check.signals, ["listen", "painted", "failed"]);
});

test("no verified traffic tile times out once; late data and lost context cannot promote the cancelled preview", () => {
  const check = renderer();
  check.state.styleLoaded = true;
  check.state.rendererAvailable = true;
  check.callbacks.ready();
  check.tick();
  check.state.colors = colorData;
  check.state.delta = delta;
  check.state.layers = trafficLayers();
  check.state.source = true;
  check.state.sourceLoaded = true;
  check.emit("idle");
  check.deadline();
  assert.equal(check.native.size, 0);
  check.emit("sourcedata", runningSource());
  check.emit("idle");
  check.callbacks.webglcontextlost();
  assert.deepEqual(check.signals, ["listen", "failed"]);
});

test("provider add failure and incompatible MapLibre SDK retain fallback; OSM does not need traffic APIs", () => {
  const failure = renderer();
  failure.state.throwAdd = true;
  failure.state.styleLoaded = true;
  failure.state.rendererAvailable = true;
  failure.callbacks.ready();
  failure.tick();
  assert.deepEqual(failure.signals, ["listen", "failed"]);
  assert.equal(failure.native.size, 0);
  const unsupported = renderer("incompatible");
  unsupported.state.rendererAvailable = true;
  unsupported.callbacks.ready();
  unsupported.tick();
  assert.deepEqual(unsupported.signals, ["listen"]);
  unsupported.deadline();
  assert.deepEqual(unsupported.signals, ["listen", "failed"]);
  const osm = renderer("osm");
  osm.callbacks.ready();
  osm.state.colors = colorData;
  osm.state.delta = delta;
  osm.callbacks.idle();
  assert.equal(osm.state.add, null);
  assert.equal(osm.state.rendererReads, 0);
  assert.deepEqual(osm.signals, ["listen", "painted"]);
});
