import type * as Leaflet from "leaflet";

export interface PublishedClosureOverlay {
  line: [number, number][];
  startLabel: string;
  endLabel: string;
}

export const PUBLISHED_CLOSURE_ORANGE = "#c2410c";
const iconHtml = '<span aria-hidden="true" style="position:absolute;inset:6px;display:grid;place-items:center;border:2px solid white;border-radius:9999px;background:#c2410c;color:white;box-shadow:0 1px 5px #0008"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 7h18v8H3zM6 15v5m12-5v5M5 14l6-6m3 6 6-6"/></svg></span>';

function validPoint(point: unknown): point is [number, number] {
  if (!Array.isArray(point) || point.length !== 2) return false;
  const [lon, lat] = point;
  return Number.isFinite(lon) && Number.isFinite(lat) && Math.abs(lon) <= 180 && Math.abs(lat) <= 90 &&
    !(lon === 0 && lat === 0);
}

export function mountPublishedClosureOverlay(
  L: typeof Leaflet, map: Leaflet.Map, closure: PublishedClosureOverlay,
): (() => void) | undefined {
  const { line, startLabel, endLabel } = closure;
  if (!Array.isArray(line) || line.length < 2 || !line.every(validPoint) || !startLabel.trim() || !endLabel.trim()) return;
  const group = L.layerGroup().addTo(map);
  const renderer = L.svg();
  const coordinates = line.map(([lon, lat]): Leaflet.LatLngTuple => [lat, lon]);
  L.polyline(coordinates, {
    renderer, className: "hdms-published-closure-outline", color: "#fff", weight: 8, opacity: 0.9, interactive: false,
  }).addTo(group);
  L.polyline(coordinates, {
    renderer, className: "hdms-published-closure-line", color: PUBLISHED_CLOSURE_ORANGE, weight: 5, opacity: 1, interactive: false,
  }).addTo(group);

  function addEndpoint(coordinate: Leaflet.LatLngTuple, label: string) {
    const popup = document.createElement("span");
    popup.textContent = label;
    const icon = L.divIcon({ className: "hdms-published-closure-endpoint", html: iconHtml, iconSize: [44, 44], iconAnchor: [22, 22] });
    const marker = L.marker(coordinate, { icon, title: label, alt: label, keyboard: true, draggable: false, zIndexOffset: 900 })
      .bindPopup(popup).addTo(group);
    marker.getElement()?.setAttribute("aria-label", label);
  }
  const a = coordinates[0], b = coordinates[coordinates.length - 1];
  // Coincident confirmed endpoints share one marker; never nudge operational geometry.
  if (a[0] === b[0] && a[1] === b[1]) {
    addEndpoint(a, `ต้นทาง ${startLabel} · ปลายทาง ${endLabel}`);
  } else {
    addEndpoint(a, `ต้นทาง ${startLabel}`);
    addEndpoint(b, `ปลายทาง ${endLabel}`);
  }
  return () => { group.remove(); renderer.remove(); };
}
