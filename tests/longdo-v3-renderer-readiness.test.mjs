import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import vm from "node:vm";

const source = readFileSync(new URL("../docs/map-modules/assets/longdo-v3-renderer/renderer.js", import.meta.url), "utf8");
const origin = "https://feekuy96-a11y.github.io";
const preset = Object.freeze({ name: "traffic composite preset" });
const colorData = Uint8ClampedArray.from([0, 0, 0, 255, 32, 0, 0, 255, 0, 64, 0, 255, 0, 0, 128, 255]);
function renderer(profile = "traffic", reuse = false, useWarmup = false) {
  const callbacks = {}, signals = [], messages = [], timers = new Map();
  const native = new Map();
  const state = { layers: {}, colors: new Uint8ClampedArray(16), delta: 0, add: null, adds: 0,
    throwAdd: false, styleLoaded: false, source: false, sourceLoaded: false,
    rendererAvailable: false, rendererReads: 0, baseRequests: [], removeCount: 0, mapCount: 0, sdkLoads: 0 };
  let interval = 0, deadline;
  const parent = { postMessage(data, target) { assert.equal(target, origin); signals.push(data.type); messages.push(data); } };
  const sdk = {
    EventName: { Ready: "ready", Idle: "idle", ...(reuse ? { LayerChange: "layerChange" } : {}) },
    Layers: { OSM: "base", POLITICAL: "political", TRAFFIC: preset },
    Map: function (options) {
      state.initialBase = options.layer;
      state.mapCount++;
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
      if (reuse) {
        this.Layers.setBase = (base) => { state.baseRequests.push(base); };
        this.Layers.remove = (overlay) => {
          assert.equal(overlay, preset);
          state.removeCount++;
          state.source = false;
          state.layers = {};
        };
        this.repaint = () => {};
      }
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
      head: { append(script) { state.sdkLoads++; script.onload(); } },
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
  callbacks.message({ origin, source: parent, data: { type: useWarmup ? "prewarm" : "init", channel: "hdms-longdo-osm-v3", profile: activeProfile, key: "TEST_FIXTURE_ONLY_000", ...(useWarmup ? {} : {lat:6.85, lon:101.25, zoom:14}) } });
  return { signals, messages, state, callbacks, native, deadline: () => deadline(), tick: () => [...timers.values()].forEach(cb => cb()),
    view: (lon) => callbacks.message({ origin, source: parent, data: { type: "view", channel: "hdms-longdo-osm-v3", lon, lat: 6.85, zoom: 14 } }),
    activate: (profile) => callbacks.message({origin,source:parent,data:{type:"activate",channel:"hdms-longdo-osm-v3",profile,lat:6.85,lon:101.25,zoom:14}}),
    switchProfile: (profile, generation, sender = parent) => callbacks.message({ origin, source: sender,
      data: { type:"switch",channel:"hdms-longdo-osm-v3",profile,generation,lon:101.25,lat:6.85,zoom:14 } }),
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

test("one renderer accepts latest switch only, proves the new base and verifies independent traffic", () => {
  const x = renderer("osm", true);
  Object.assign(x.state, {rendererAvailable:true, styleLoaded:true, colors:colorData, delta});
  x.callbacks.ready();
  x.callbacks.idle();
  assert.equal(x.messages.at(-1).profileSwitch, 1);
  x.switchProfile("political", 1, {});
  x.switchProfile("unknown", 1);
  assert.deepEqual(x.state.baseRequests, []);
  x.switchProfile("political", 1);
  x.emit("idle");
  assert.equal(x.signals.length, 2, "old paint is not evidence for the next profile");
  x.switchProfile("osm", 2);
  x.callbacks.layerChange("political");
  x.emit("styledata");
  x.emit("idle");
  assert.equal(x.signals.length, 2, "stale layer signal is not enough");
  x.callbacks.layerChange("base");
  x.emit("idle");
  assert.equal(x.messages.at(-1).profile, "osm");
  assert.equal(x.messages.at(-1).generation, 2);
  assert.deepEqual(x.state.baseRequests, ["political", "base"]);
  assert.equal(x.native.size, 0, "finished generation detaches listeners");

  x.switchProfile("traffic", 3);
  assert.equal(x.state.adds, 1);
  Object.assign(x.state,{source:true, sourceLoaded:true, layers:trafficLayers()});
  x.emit("idle");
  assert.equal(x.messages.at(-1).generation, 2, "traffic identifiers without tile content cannot pass");
  x.emit("sourcedata", runningSource());
  x.emit("idle");
  assert.equal(x.messages.at(-1).profile, "traffic");
  assert.equal(x.messages.at(-1).generation, 3);

  x.switchProfile("political", 4);
  assert.equal(x.state.removeCount, 1);
  x.callbacks.layerChange("political");
  x.emit("styledata");
  x.emit("idle");
  assert.equal(x.messages.at(-1).profile, "political");
  assert.equal(x.messages.at(-1).generation, 4);
  assert.equal(x.state.mapCount, 1);
  assert.equal(x.state.sdkLoads, 1);
  x.switchProfile("osm", 4);
  assert.equal(x.messages.at(-1).profile, "political", "replayed generations cannot switch");
});

test("warmup downloads one SDK but constructs no map before a valid selection", () => {
  const x=renderer("osm",true,true);
  assert.deepEqual(x.signals,["listen","warm"]);
  assert.equal(x.messages[0].sdkWarmup,1);
  assert.equal(x.state.sdkLoads,1);
  assert.equal(x.state.mapCount,0);
  assert.equal(x.state.adds,0);
  x.activate("unknown");
  assert.equal(x.state.mapCount,0);
  x.activate("political");
  x.activate("osm");
  assert.equal(x.state.mapCount,1);
  assert.equal(x.state.initialBase,"political");
  assert.equal(x.state.sdkLoads,1);
  Object.assign(x.state,{rendererAvailable:true,styleLoaded:true,colors:colorData,delta});
  x.callbacks.ready();
  x.callbacks.idle();
  assert.equal(x.messages.at(-1).type,"painted");
  assert.equal(x.messages.at(-1).profile,"political");
});
