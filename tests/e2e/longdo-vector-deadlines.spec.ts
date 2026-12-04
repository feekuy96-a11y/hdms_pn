import { expect, test } from "@playwright/test";
import { mock } from "node:test";
import { stageLongdoVector } from "../../components/map/stage-longdo-v3";

test("renderer startup and vector paint each have their own fallback timeout", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  const session = new EventTarget();
  const renderer = "https://hdms-pattani-longdo-renderer.gentlesparrow16.chatgpt.site";
  const send = mock.fn();
  const frame = { style: {}, dataset: {}, setAttribute() {}, remove: mock.fn(), contentWindow: { postMessage: send } };
  const shield = { style: {}, dataset: {}, setAttribute() {}, remove: mock.fn() };
  const raster = { style: {visibility: ""} };
  const prepend = mock.fn();
  const container = { style: { isolation: "auto" }, dataset: {} as DOMStringMap, prepend };
  const map = { getContainer: () => container, getPane: () => raster,
    getCenter: () => ({lat: 6, lng: 101}), getZoom: () => 11, on() {}, off() {} } as unknown as Parameters<typeof stageLongdoVector>[0];
  const ready = mock.fn();
  const fallback = mock.fn();
  const globals = {getComputedStyle: Object.getOwnPropertyDescriptor(globalThis,"getComputedStyle"), window: Object.getOwnPropertyDescriptor(globalThis,"window"), document: Object.getOwnPropertyDescriptor(globalThis,"document"), cancelAnimationFrame: Object.getOwnPropertyDescriptor(globalThis,"cancelAnimationFrame")};
  Object.defineProperty(globalThis,"window",{configurable:true,value:session});
  Object.defineProperty(globalThis,"document",{configurable:true,value:{createElement: (name: string) => name === "iframe" ? frame : shield}});
  Object.defineProperty(globalThis,"cancelAnimationFrame",{configurable:true,value:() => {}});
  let backgroundColor = "rgb(220, 232, 225)";
  Object.defineProperty(globalThis,"getComputedStyle",{configurable:true,value:() => ({backgroundColor})});
  let stop: ReturnType<typeof stageLongdoVector> | undefined;
  function emit(type: string, changes: {origin?: string; source?: object; profile?: string; reason?: unknown; generation?: number; profileSwitch?: number} = {}) {
    const e = new Event("message");
    Object.assign(e,{origin:changes.origin ?? renderer,source:changes.source ?? frame.contentWindow,
      data:{channel:"hdms-longdo-osm-v3",type,reason:changes.reason,profile:changes.profile ?? "traffic",
        generation:changes.generation,profileSwitch:changes.profileSwitch,ignored:"fixture_not_a_diagnostic"}});
    session.dispatchEvent(e);
  }
  try {
    stop=stageLongdoVector(map,"hdms_fixture_browser_key",ready,fallback,"traffic",true);
    expect(container.style.isolation).toBe("isolate");
    expect(prepend.mock.calls[0]?.arguments).toEqual([frame, shield]);
    expect(frame.style).toHaveProperty("visibility","visible");
    expect(shield.style).toHaveProperty("cssText", expect.stringContaining("z-index:0;pointer-events:none"));
    expect(shield.style).toHaveProperty("backgroundColor","rgb(220, 232, 225)");
    expect(shield.remove.mock.callCount()).toBe(0);
    expect(frame.style).toHaveProperty("cssText", expect.stringContaining("z-index:-1;pointer-events:none"));
    // A cold document can miss the former 24-second handshake deadline.
    mock.timers.tick(30_000);
    expect(fallback.mock.callCount()).toBe(0);
    expect(raster.style.visibility).toBe("");
    emit("listen");
    expect(send.mock.callCount()).toBe(1);
    mock.timers.tick(21_000);
    expect(fallback.mock.callCount()).toBe(0);
    emit("painted");
    expect(ready.mock.callCount()).toBe(1);
    expect(raster.style.visibility).toBe("hidden");
    expect(shield.remove.mock.callCount()).toBe(1);
    mock.timers.tick(24_001);
    expect(fallback.mock.callCount()).toBe(0);
    stop();
    expect(raster.style.visibility).toBe("");
    expect(container.style.isolation).toBe("auto");
    expect(shield.remove.mock.callCount()).toBe(2);
    backgroundColor = "rgba(0, 0, 0, 0)";
    stop=stageLongdoVector(map,"hdms_fixture_browser_key",ready,fallback,"traffic",true);
    expect(shield.style).toHaveProperty("backgroundColor","#0b1426");
    mock.timers.tick(35_999);
    expect(fallback.mock.callCount()).toBe(0);
    mock.timers.tick(1);
    expect(fallback.mock.callCount()).toBe(1);
    expect(fallback.mock.calls[0]?.arguments).toEqual(["handshake-timeout"]);
    expect(container.dataset.hdmsLongdoVectorFailurePhase).toBe("handshake-timeout");
    expect(container.dataset.hdmsLongdoVectorFailureProfile).toBe("traffic");
    stop();
    stop=stageLongdoVector(map,"hdms_fixture_browser_key",ready,fallback,"traffic",true);
    expect(container.dataset.hdmsLongdoVectorFailurePhase).toBeUndefined();
    emit("listen");
    mock.timers.tick(23_999);
    expect(fallback.mock.callCount()).toBe(1);
    expect(raster.style.visibility).toBe("");
    mock.timers.tick(1);
    expect(fallback.mock.callCount()).toBe(2);
    expect(fallback.mock.calls[1]?.arguments).toEqual(["paint-timeout"]);
    expect(container.dataset.hdmsLongdoVectorFailurePhase).toBe("paint-timeout");
    emit("painted");
    expect(ready.mock.callCount()).toBe(1);
    stop();
    stop=stageLongdoVector(map,"hdms_fixture_browser_key",ready,fallback,"traffic",true);
    emit("failed");
    emit("listen",{origin:"https://fixture.invalid"});
    emit("listen");
    emit("failed",{source:{}});
    emit("failed",{profile:"osm"});
    emit("failed",{origin:"https://fixture.invalid"});
    expect(fallback.mock.callCount()).toBe(2);
    emit("failed");
    expect(fallback.mock.calls[2]?.arguments).toEqual(["renderer-reported-failure"]);
    expect(container.dataset).toEqual({hdmsLongdoVectorFailurePhase:"renderer-reported-failure",hdmsLongdoVectorFailureProfile:"traffic"});
    mock.timers.tick(36_001);
    emit("painted");
    expect(fallback.mock.callCount()).toBe(3);
    expect(ready.mock.callCount()).toBe(1);
    expect(raster.style.visibility).toBe("");
    for (const [payload, accepted] of [["webgl2-unavailable", "webgl2-unavailable"], ["sdk-script-load", "sdk-script-load"], ["sdk-init", "sdk-init"], ["paint-unconfirmed", "paint-unconfirmed"], ["fixture_secret_not_a_reason", undefined], [{ secret: "fixture" }, undefined]] as const) {
      stop();
      stop=stageLongdoVector(map,"hdms_fixture_browser_key",ready,fallback,"traffic",true);
      expect(container.dataset.hdmsLongdoVectorFailureReason).toBeUndefined();
      emit("listen");
      emit("failed",{reason:payload});
      expect(container.dataset.hdmsLongdoVectorFailurePhase).toBe("renderer-reported-failure");
      expect(container.dataset.hdmsLongdoVectorFailureReason).toBe(accepted);
    }
    stop();
    stop=stageLongdoVector(map,"hdms_fixture_browser_key",ready,fallback,"osm",true);
    emit("listen",{profile:"osm"});
    emit("painted",{profile:"osm",profileSwitch:1});
    const nextReady = mock.fn();
    const nextFallback = mock.fn();
    expect(stop.switchProfile("political",nextReady,nextFallback)).toBe(true);
    expect(stop.switchProfile("osm",nextReady,nextFallback)).toBe(true);
    expect(raster.style.visibility).toBe("");
    emit("painted",{profile:"political",generation:1});
    emit("painted",{profile:"osm",generation:1});
    expect(nextReady.mock.callCount()).toBe(0);
    emit("painted",{profile:"osm",generation:2});
    expect(nextReady.mock.callCount()).toBe(1);
    expect(raster.style.visibility).toBe("hidden");
    expect(stop.switchProfile("traffic",nextReady,nextFallback)).toBe(true);
    expect(raster.style.visibility).toBe("");
    mock.timers.tick(24_000);
    expect(nextFallback.mock.calls[0]?.arguments).toEqual(["paint-timeout"]);
    emit("painted",{profile:"traffic",generation:3});
    expect(nextReady.mock.callCount()).toBe(1);
    expect(raster.style.visibility).toBe("");
  } finally {
    stop?.();
    mock.reset();
    for(const [key, descriptor] of Object.entries(globals)){
      if(descriptor)Object.defineProperty(globalThis,key,descriptor);
      else Reflect.deleteProperty(globalThis,key);
    }
  }
});
