import type { Map as LeafletMap } from "leaflet";

const CHANNEL = "hdms-longdo-osm-v3";
const RENDERER_ORIGIN = "https://hdms-pattani-longdo-renderer.gentlesparrow16.chatgpt.site";
const COMBINED_RENDERER_PATH = "/hdms-v3/combined-b50db168/index.html";
const RENDERER_STARTUP_TIMEOUT_MS = 36_000;
const VECTOR_PAINT_TIMEOUT_MS = 24_000;
const WARM_WINDOW_MS = 45_000;
const CREDIT = '© <a href="https://map.longdo.com/" target="_blank" rel="noopener noreferrer">Longdo Map</a> · © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>';

export function longdoVectorKey() {
  return (process.env.NEXT_PUBLIC_LONGDO_MAP_KEY || process.env.NEXT_PUBLIC_HDMS_LONGDO_PLACES_KEY || "").trim();
}

export const LONGDO_VECTOR_PROFILES = ["osm", "political", "traffic"] as const;
export type LongdoVectorProfile = typeof LONGDO_VECTOR_PROFILES[number];
export type LongdoVectorFailurePhase = "handshake-timeout" | "paint-timeout" | "renderer-reported-failure";

type RendererReason = "profile-switch-unsupported" | "invalid-init" | "webgl2-unavailable" | "sdk-script-load" | "sdk-unavailable" | "sdk-init" | "paint-check-error" | "paint-unconfirmed" | "webgl-context-lost";
function boundedRendererReason(value: unknown): RendererReason | undefined {
  switch (value) {
    case "profile-switch-unsupported":
    case "invalid-init":
    case "webgl2-unavailable":
    case "sdk-script-load":
    case "sdk-unavailable":
    case "sdk-init":
    case "paint-check-error":
    case "paint-unconfirmed":
    case "webgl-context-lost":
      return value;
  }
}

export function readCombinedBasemapMode() {
  if (typeof window === "undefined" ||
    process.env.NEXT_PUBLIC_HDMS_LONGDO_OSM_PREVIEW === "0" || process.env.NEXT_PUBLIC_HDMS_OPEN_TOPO_MAP_ENABLED === "0" || !longdoVectorKey()) return false;
  const query = new URLSearchParams(window.location.search);
  if (query.size === 0) return process.env.NEXT_PUBLIC_HDMS_COMBINED_BASEMAP_NORMAL === "1";
  return process.env.NEXT_PUBLIC_HDMS_COMBINED_BASEMAP_PREVIEW === "1" &&
    query.size === 1 && query.get("preview") === "basemaps";
}

export function readLongdoVectorPreview() {
  if (typeof window === "undefined" || process.env.NEXT_PUBLIC_HDMS_LONGDO_OSM_PREVIEW === "0" || !longdoVectorKey()) return false;
  const values = new URLSearchParams(window.location.search).getAll("preview");
  return readCombinedBasemapMode() || (values.length === 1 && values[0] === "longdo-osm");
}

export function shouldPrewarmLongdoVector() {
  if (process.env.NEXT_PUBLIC_HDMS_LONGDO_RENDERER_STANDBY !== "1" || !readCombinedBasemapMode() ||
    document.visibilityState !== "visible" || typeof WebGL2RenderingContext === "undefined") return false;
  const network = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  return !network?.saveData && !["slow-2g", "2g", "3g"].includes(network?.effectiveType ?? "");
}

type ReadyCallback = () => void;
type FailureCallback = (phase: LongdoVectorFailurePhase) => void;
export type LongdoVectorStage = (() => void) & {
  switchProfile(profile: LongdoVectorProfile, onReady: ReadyCallback, onFailure: FailureCallback): boolean;
  activateWarm(profile: LongdoVectorProfile, onReady: ReadyCallback, onFailure: FailureCallback): boolean;
};

/** The SDK runs in one disposable frame, behind Leaflet's unchanged event panes. */
export function stageLongdoVector(map: LeafletMap, key: string, onReady: () => void, onFailure: (phase: LongdoVectorFailurePhase) => void, profile: LongdoVectorProfile = "osm", combined = false, warming = false): LongdoVectorStage {
  const container = map.getContainer();
  const oldIsolation = container.style.isolation;
  delete container.dataset.hdmsLongdoVectorFailurePhase;
  delete container.dataset.hdmsLongdoVectorFailureProfile;
  delete container.dataset.hdmsLongdoVectorFailureReason;
  const raster = map.getPane("tilePane");
  const oldVisibility = raster?.style.visibility ?? "";
  const iframe = document.createElement("iframe");
  iframe.title = "ตัวแสดงแผนที่ Longdo";
  iframe.dataset.hdmsLongdoProfile = profile;
  iframe.tabIndex = -1;
  // A distinct origin lets the SDK render without accessing the HDMS session or parent DOM.
  iframe.setAttribute("sandbox", "allow-scripts allow-same-origin");
  iframe.referrerPolicy = "origin";
  iframe.setAttribute("aria-hidden", "true");
  iframe.dataset.hdmsLongdoVector = warming ? "warming" : "pending";
  // Legacy individual OSM uses its original hidden staging. Combined mode
  // needs a renderable frame covered by an opaque, noninteractive shield.
  iframe.style.cssText = "position:absolute;inset:0;width:100%;height:100%;border:0;z-index:-1;pointer-events:none;";
  iframe.style.visibility = combined ? "visible" : "hidden";
  const entry = new URL(combined ? COMBINED_RENDERER_PATH : "/", RENDERER_ORIGIN);
  // Keep the approved legacy endpoint exactly at /. Only the combined mode
  // may use the additive versioned asset, including its OSM profile.
  if (combined) entry.searchParams.set("profile", profile);
  iframe.src = entry.href;
  const shield = combined ? document.createElement("div") : null;
  if (shield) {
    shield.setAttribute("aria-hidden", "true");
    shield.dataset.hdmsLongdoVectorShield = "";
    const mapBackground = getComputedStyle(container).backgroundColor;
    // An alpha or invalid color must not flash the provider through empty tiles.
    shield.style.cssText = "position:absolute;inset:0;z-index:0;pointer-events:none;background:inherit;";
    shield.style.backgroundColor = /^rgb\(\d+, \d+, \d+\)$/.test(mapBackground) ? mapBackground : "#0b1426";
  }
  let closed = false;
  let failed = false;
  let ready = false;
  let connected = false;
  let pendingActivation = false;
  const initialProfile = profile;
  let active = false;
  let credited = false;
  let switchable = false;
  let generation = 0;
  let raf = 0;
  // Keep the two network stages independent: renderer startup must not consume the SDK budget.
  // A cold renderer document can arrive just after 24s. Give its handshake a
  // bounded grace period without extending the higher-cost SDK/paint stage.
  let timeout = setTimeout(() => fail("handshake-timeout"), RENDERER_STARTUP_TIMEOUT_MS);

  function fail(phase: LongdoVectorFailurePhase, reason?: RendererReason) {
    if (closed || failed) return;
    failed = true;
    clearTimeout(timeout);
    if (warming) {
      onFailure(phase);
      return;
    }
    // Keep only the bounded phase and chosen profile for post-fallback inspection.
    // Do not copy message payloads or infer a particular provider/WebGL cause.
    container.dataset.hdmsLongdoVectorFailurePhase = phase;
    container.dataset.hdmsLongdoVectorFailureProfile = profile;
    if (reason) container.dataset.hdmsLongdoVectorFailureReason = reason;
    onFailure(phase);
  }

  function sync(type: "init" | "view" | "activate") {
    if (closed || failed || !iframe.contentWindow) return;
    const {lat, lng} = map.getCenter();
    iframe.contentWindow.postMessage({
      channel: CHANNEL, type, lat, lon: lng, zoom: map.getZoom(),
      ...(type === "init" ? { key, profile } : {}),
      ...(type === "activate" ? { key, profile } : {}),
      ...(generation ? { generation, profile } : {}),
    }, RENDERER_ORIGIN);
  }
  function schedule() {
    if (warming || !connected || closed || failed) return;
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => sync("view"));
  }
  function receive(event: MessageEvent) {
    if (closed || failed || event.origin !== RENDERER_ORIGIN || event.source !== iframe.contentWindow || event.data?.channel !== CHANNEL) return;
    const firstListen = event.data.type === "listen" && !connected;
    if (combined && event.data.profile !== (firstListen ? initialProfile : profile)) return;
    if (generation && event.data.generation !== generation) return;
    if (firstListen) {
      connected = true;
      clearTimeout(timeout);
      if ((warming || pendingActivation) && event.data.rendererStandby !== 1) return fail("renderer-reported-failure");
      if (warming) {
        iframe.dataset.hdmsLongdoVector = "standby";
        timeout = setTimeout(() => fail("handshake-timeout"), WARM_WINDOW_MS);
        return; // no message, key, or viewport before explicit layer selection
      }
      timeout = setTimeout(() => fail("paint-timeout"), VECTOR_PAINT_TIMEOUT_MS);
      sync(pendingActivation ? "activate" : "init");
      pendingActivation = false;
    }
    if (event.data.type === "failed" && connected) return fail("renderer-reported-failure", boundedRendererReason(event.data.reason));
    if (warming) return;
    if (event.data.type !== "painted" || !connected || ready) return;
    ready = true;
    if (!active) switchable = combined && event.data.profileSwitch === 1;
    active = true;
    clearTimeout(timeout);
    if (raster) raster.style.visibility = "hidden";
    if (shield) shield.remove();
    else iframe.style.visibility = "visible";
    iframe.dataset.hdmsLongdoVector = "active";
    if (!credited) {
      credited = true;
      map.attributionControl?.addAttribution(CREDIT);
    }
    onReady();
  }

  window.addEventListener("message", receive);
  map.on("move zoom moveend zoomend resize", schedule);
  // Keep the provider background (including its traffic graphics) under
  // Leaflet, but above this container's own fallback background.
  container.style.isolation = "isolate";
  if (shield) container.prepend(iframe, shield);
  else container.prepend(iframe);

  const stop = () => {
    if (closed) return;
    closed = true;
    clearTimeout(timeout);
    cancelAnimationFrame(raf);
    window.removeEventListener("message", receive);
    map.off("move zoom moveend zoomend resize", schedule);
    if (active && raster) raster.style.visibility = oldVisibility;
    if (credited) map.attributionControl?.removeAttribution(CREDIT);
    iframe.remove();
    shield?.remove();
    container.style.isolation = oldIsolation;
  };

  return Object.assign(stop, {
    activateWarm(next: LongdoVectorProfile, nextReady: ReadyCallback, nextFailure: FailureCallback) {
      if (!warming || closed || failed || !iframe.contentWindow || !LONGDO_VECTOR_PROFILES.includes(next)) return false;
      onReady = nextReady;
      onFailure = nextFailure;
      warming = false;
      profile = next;
      iframe.dataset.hdmsLongdoVector = "pending";
      iframe.dataset.hdmsLongdoProfile = next;
      if (!connected) {
        pendingActivation = true;
        return true; // Keep the original handshake deadline; wait before sending the SDK key.
      }
      clearTimeout(timeout);
      timeout = setTimeout(() => fail("paint-timeout"), VECTOR_PAINT_TIMEOUT_MS);
      sync("activate");
      return true;
    },
    switchProfile(next: LongdoVectorProfile, nextReady: ReadyCallback, nextFailure: FailureCallback) {
      if (!switchable || closed || failed || !iframe.contentWindow || !LONGDO_VECTOR_PROFILES.includes(next)) return false;
      onReady = nextReady;
      onFailure = nextFailure;
      if (next === profile) {
        if (ready) onReady();
        return true;
      }
      profile = next;
      generation++;
      ready = false;
      iframe.dataset.hdmsLongdoVector = "pending";
      iframe.dataset.hdmsLongdoProfile = next;
      // An in-place switch may clear the old canvas. Reveal the already loaded raster
      // beneath the untouched Leaflet overlays until this generation verifies paint.
      if (raster) raster.style.visibility = oldVisibility;
      if (shield) container.prepend(shield);
      clearTimeout(timeout);
      timeout = setTimeout(() => fail("paint-timeout"), VECTOR_PAINT_TIMEOUT_MS);
      const { lat, lng } = map.getCenter();
      iframe.contentWindow.postMessage({ channel: CHANNEL, type: "switch", profile, generation, lat, lon: lng, zoom: map.getZoom() }, RENDERER_ORIGIN);
      return true;
    },
  });
}
