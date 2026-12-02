import type { Map as LeafletMap } from "leaflet";

const CHANNEL = "hdms-longdo-osm-v3";
const RENDERER_ORIGIN = "https://hdms-pattani-longdo-renderer.gentlesparrow16.chatgpt.site";
const CREDIT = '© <a href="https://map.longdo.com/" target="_blank" rel="noopener noreferrer">Longdo Map</a> · © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>';

export function longdoVectorKey() {
  return (process.env.NEXT_PUBLIC_LONGDO_MAP_KEY || process.env.NEXT_PUBLIC_HDMS_LONGDO_PLACES_KEY || "").trim();
}

export const LONGDO_VECTOR_PROFILES = ["osm", "political", "traffic"] as const;
export type LongdoVectorProfile = typeof LONGDO_VECTOR_PROFILES[number];

export function readCombinedBasemapPreview() {
  if (typeof window === "undefined" || process.env.NEXT_PUBLIC_HDMS_COMBINED_BASEMAP_PREVIEW === "0" ||
    process.env.NEXT_PUBLIC_HDMS_LONGDO_OSM_PREVIEW === "0" || process.env.NEXT_PUBLIC_HDMS_OPEN_TOPO_MAP_ENABLED === "0" || !longdoVectorKey()) return false;
  const values = new URLSearchParams(window.location.search).getAll("preview");
  return values.length === 1 && values[0] === "basemaps";
}

export function readLongdoVectorPreview() {
  if (typeof window === "undefined" || process.env.NEXT_PUBLIC_HDMS_LONGDO_OSM_PREVIEW === "0" || !longdoVectorKey()) return false;
  const values = new URLSearchParams(window.location.search).getAll("preview");
  return values.length === 1 && (values[0] === "longdo-osm" || readCombinedBasemapPreview());
}

/** The SDK runs in one disposable frame, behind Leaflet's unchanged event panes. */
export function stageLongdoVector(map: LeafletMap, key: string, onReady: () => void, onFailure: () => void, profile: LongdoVectorProfile = "osm") {
  const container = map.getContainer();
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
  iframe.dataset.hdmsLongdoVector = "pending";
  iframe.style.cssText = "position:absolute;inset:0;width:100%;height:100%;border:0;pointer-events:none;visibility:hidden;";
  iframe.src = profile === "osm" ? RENDERER_ORIGIN + "/" : `${RENDERER_ORIGIN}/?profile=${profile}`;
  let closed = false;
  let ready = false;
  let connected = false;
  let raf = 0;
  // Keep the two network stages independent: renderer startup must not consume the SDK budget.
  let timeout = setTimeout(onFailure, 24_000);

  function sync(type: "init" | "view") {
    if (closed || !iframe.contentWindow) return;
    const {lat, lng} = map.getCenter();
    iframe.contentWindow.postMessage({
      channel: CHANNEL, type, lat, lon: lng, zoom: map.getZoom(),
      ...(type === "init" ? { key, profile } : {}),
    }, RENDERER_ORIGIN);
  }
  function schedule() {
    if (!connected || closed) return;
    cancelAnimationFrame(raf);
    raf = requestAnimationFrame(() => sync("view"));
  }
  function receive(event: MessageEvent) {
    if (closed || event.origin !== RENDERER_ORIGIN || event.source !== iframe.contentWindow || event.data?.channel !== CHANNEL) return;
    if (event.data.type === "listen" && !connected) {
      connected = true;
      clearTimeout(timeout);
      timeout = setTimeout(onFailure, 24_000);
      sync("init");
    }
    if (profile !== "osm" && event.data.profile !== profile) return;
    if (event.data.type === "failed" && connected) onFailure();
    if (event.data.type !== "painted" || !connected || ready) return;
    ready = true;
    clearTimeout(timeout);
    if (raster) raster.style.visibility = "hidden";
    iframe.style.visibility = "visible";
    iframe.dataset.hdmsLongdoVector = "active";
    map.attributionControl?.addAttribution(CREDIT);
    onReady();
  }

  window.addEventListener("message", receive);
  map.on("move zoom moveend zoomend resize", schedule);
  container.prepend(iframe);

  return () => {
    if (closed) return;
    closed = true;
    clearTimeout(timeout);
    cancelAnimationFrame(raf);
    window.removeEventListener("message", receive);
    map.off("move zoom moveend zoomend resize", schedule);
    if (ready) {
      if (raster) raster.style.visibility = oldVisibility;
      map.attributionControl?.removeAttribution(CREDIT);
    }
    iframe.remove();
  };
}
