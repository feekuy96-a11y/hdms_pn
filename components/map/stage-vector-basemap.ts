import type { LeafletEvent, Map as LeafletMap, ZoomAnimEvent } from "leaflet";
import type { Map as MapLibreMap } from "maplibre-gl";
import { LONGDO_VECTOR_PROFILES, type LongdoVectorBase } from "./longdo-vector-base-profiles";

export function stageVectorBasemap(host: HTMLElement, leaflet: LeafletMap, key: LongdoVectorBase,
  onPainted: () => void, onFailure: () => void) {
  const profile = LONGDO_VECTOR_PROFILES[key];
  let rendered = false;
  let disposed = false;
  let frame = 0;
  let renderer: MapLibreMap | undefined;
  let canvas: HTMLCanvasElement | undefined;
  const fail = () => queueMicrotask(() => { if (!disposed) onFailure(); });

  function sync(event?: LeafletEvent) {
    if (!renderer || disposed) return;
    cancelAnimationFrame(frame);
    const animation = event?.type === "zoomanim" ? event as ZoomAnimEvent : undefined;
    frame = requestAnimationFrame(() => {
      const { lng, lat } = animation?.center ?? leaflet.getCenter();
      renderer?.jumpTo({ center: [lng, lat], zoom: (animation?.zoom ?? leaflet.getZoom()) - 1 });
    });
  }
  function resize() { renderer?.resize(); sync(); }

  void import("maplibre-gl").then(({ Map, setWorkerUrl }) => {
    if (disposed) return;
    setWorkerUrl(`${process.env.NEXT_PUBLIC_BASE_PATH || ""}/_generated/maplibre-basemap/maplibre-gl-worker.js`);
    const { lng, lat } = leaflet.getCenter();
    renderer = new Map({ container: host, style: profile.style, center: [lng, lat], zoom: leaflet.getZoom() - 1,
      interactive: false, attributionControl: false, minZoom: -1, bearing: 0, pitch: 0,
      canvasContextAttributes: { failIfMajorPerformanceCaveat: true } });
    renderer.on("error", fail);
    canvas = renderer.getCanvas();
    canvas.addEventListener("webglcontextlost", fail);
    leaflet.on("move zoom moveend zoomend zoomanim", sync);
    leaflet.on("resize", resize);
    renderer.on("idle", () => {
      if (disposed || rendered || !renderer?.getSource(profile.source)) return;
      if (!profile.layers.some(sourceLayer => renderer!.querySourceFeatures(profile.source, { sourceLayer }).length)) return;
      rendered = true;
      onPainted();
    });
  }).catch(fail);

  return () => {
    if (disposed) return;
    disposed = true;
    cancelAnimationFrame(frame);
    leaflet.off("move zoom moveend zoomend zoomanim", sync);
    leaflet.off("resize", resize);
    canvas?.removeEventListener("webglcontextlost", fail);
    try { renderer?.remove(); }
    catch { /* Ensure raster fallback even if the GL context is gone. */ }
    finally { renderer = undefined; host.replaceChildren(); }
  };
}
