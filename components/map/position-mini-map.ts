import type * as Leaflet from "leaflet";

export type MiniMapPoint = [lon: number, lat: number];

export function isMiniMapPoint(point: unknown): point is MiniMapPoint {
  return Array.isArray(point) && typeof point[0] === "number" && typeof point[1] === "number"
    && Math.abs(point[0]) <= 180 && Math.abs(point[1]) <= 85
    && (point[0] !== 0 || point[1] !== 0);
}

interface PositionMiniMapOptions {
  line: readonly MiniMapPoint[];
  pins: readonly { point: MiniMapPoint; label: string; color: string }[];
  lineColor: string;
  onTilesReady: () => void;
  onTilesUnavailable?: () => void;
}

/** One small read-only map, mounted only while its details surface is open. */
export function mountPositionMiniMap(
  L: typeof Leaflet, node: HTMLElement, options: PositionMiniMapOptions,
): () => void {
  const asLatLng = ([lon, lat]: MiniMapPoint): Leaflet.LatLngTuple => [lat, lon];
  const line = options.line.map(asLatLng);
  const bounds = L.latLngBounds([...line, ...options.pins.map(({ point }) => asLatLng(point))]);
  if (!bounds.isValid()) throw new Error("No position for mini-map");
  const map = L.map(node, {
    zoomControl: false, dragging: false, scrollWheelZoom: false,
    doubleClickZoom: false, boxZoom: false, keyboard: false,
    touchZoom: false, tapHold: false, fadeAnimation: false,
  });
  let observer: ResizeObserver | undefined;
  const cleanup = () => {
    observer?.disconnect();
    map.remove();
  };
  try {
    map.attributionControl.setPrefix(false);
    let previousSize = `${node.clientWidth}x${node.clientHeight}`;
    const refit = () => {
      const size = `${node.clientWidth}x${node.clientHeight}`;
      if (!node.clientWidth || !node.clientHeight || size === previousSize) return;
      previousSize = size;
      map.invalidateSize({ pan: false, animate: false });
      map.fitBounds(bounds, { paddingTopLeft: [25, 25], paddingBottomRight: [25, 30], maxZoom: 16, animate: false });
    };
    map.fitBounds(bounds, { paddingTopLeft: [25, 25], paddingBottomRight: [25, 30], maxZoom: 16, animate: false });

    const key = process.env.NEXT_PUBLIC_LONGDO_MAP_KEY;
    const url = key
      ? `https://ms.longdo.com/mmmap/tile.php?zoom={z}&x={x}&y={y}&key=${key}&proj=epsg3857&mode=icons`
      : "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
    const attribution = key
      ? '<a href="https://www.longdo.com/" target="_blank" rel="noopener noreferrer">Longdo Map</a>'
      : '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener noreferrer">OpenStreetMap</a>';
    let loaded = false;
    const tiles = L.tileLayer(url, { maxZoom: 18, attribution });
    tiles.once("tileload", () => {
      loaded = true;
      options.onTilesReady();
    });
    tiles.on("tileerror load", () => {
      if (!loaded) options.onTilesUnavailable?.();
    });
    tiles.addTo(map);

    if (line.length > 1) {
      L.polyline(line, { color: "#172554", weight: 7, opacity: 0.9, interactive: false }).addTo(map);
      L.polyline(line, { color: options.lineColor, weight: 4, opacity: 1, interactive: false }).addTo(map);
    }
    for (const { point, label, color } of options.pins) {
      const pin = document.createElement("span");
      pin.textContent = label;
      pin.className = "flex size-5 items-center justify-center rounded-full border-2 border-white text-[11px] font-bold shadow-md";
      pin.style.backgroundColor = color;
      pin.style.color = "#fff";
      L.marker(asLatLng(point), {
        icon: L.divIcon({ html: pin, className: "doh-position-minimap-pin", iconSize: [20, 20], iconAnchor: [10, 10] }),
        interactive: false,
        keyboard: false,
      }).addTo(map);
    }
    observer = new ResizeObserver(refit);
    observer.observe(node);
    return cleanup;
  } catch (error) {
    cleanup();
    throw error;
  }
}
