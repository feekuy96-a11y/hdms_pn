"use client";

import { useEffect, useRef, useState } from "react";
import type * as Leaflet from "leaflet";

type Point = [number, number];
type CandidatePin = { point: Point; number: number };
const toLatLng = ([lon, lat]: Point): Leaflet.LatLngTuple => [lat, lon];

export function DetourLongdoComparisonMap({ line, provider, apiKey, candidate, onReady }: {
  line: Point[]; provider: Point[][]; apiKey: string; candidate?: CandidatePin; onReady: (ready: boolean) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const displayPoint = useRef<((pin: CandidatePin | undefined) => void) | null>(null);
  const [status, setStatus] = useState<"pending" | "ready" | "error">("pending");
  useEffect(() => {
    const node = container.current;
    if (!node) return;
    let disposed = false;
    let map: Leaflet.Map | undefined;
    let resize: ResizeObserver | undefined;
    void import("leaflet").then(({ default: L }) => {
      if (disposed) return;
      const official = line.map(toLatLng);
      const comparison = provider.map((part) => part.map(toLatLng));
      const bounds = L.latLngBounds([...official, ...comparison.flat()]);
      if (!bounds.isValid()) throw new Error("invalid bounds");
      map = L.map(node, {
        zoomControl: false, dragging: false, scrollWheelZoom: false,
        doubleClickZoom: false, boxZoom: false, keyboard: false,
        touchZoom: false, tapHold: false, fadeAnimation: false,
      });
      map.attributionControl.setPrefix(false);
      const refit = () => {
        map?.invalidateSize({ pan: false, animate: false });
        map?.fitBounds(bounds, { padding: [22, 22], maxZoom: 16, animate: false });
      };
      refit();
      const tiles = L.tileLayer(`https://ms.longdo.com/mmmap/tile.php?zoom={z}&x={x}&y={y}&key=${encodeURIComponent(apiKey)}&proj=epsg3857&mode=icons`, {
        maxZoom: 18, attribution: '<a href="https://map.longdo.com/" target="_blank" rel="noopener noreferrer">Longdo Map</a>',
      });
      let ready = false;
      tiles.on("tileload", () => {
        ready = true;
        if (!disposed) setStatus("ready");
      });
      tiles.on("load tileerror", () => { if (!disposed && !ready) setStatus("error"); });
      tiles.addTo(map);
      for (const [coords, style] of [
        [official, { color: "#075985", weight: 5 }],
        ...comparison.map((points) => [points, { color: "#a16207", weight: 4, dashArray: "7 5" }] as const),
      ] as const) L.polyline(coords, { ...style, interactive: false }).addTo(map);
      let marker: Leaflet.CircleMarker | null = null;
      displayPoint.current = (pin) => {
        marker?.remove();
        marker = pin && map
          ? L.circleMarker(toLatLng(pin.point), { radius: 7, color: "#1e293b", fillColor: "#facc15", fillOpacity: 1, interactive: false })
            .bindTooltip(String(pin.number), { permanent: true, direction: "top", className: "longdo-comparison-turn-number" })
            .addTo(map)
          : null;
      };
      resize = new ResizeObserver(refit);
      resize.observe(node);
    }).catch(() => {
      if (!disposed) setStatus("error");
    });
    return () => {
      disposed = true;
      displayPoint.current = null;
      resize?.disconnect();
      map?.remove();
    };
  }, [line, provider, apiKey]);

  useEffect(() => {
    onReady(status === "ready");
    if (status === "ready") displayPoint.current?.(candidate);
  }, [candidate, onReady, status]);

  return <>
    <div ref={container} aria-label="แผนที่เทียบแนวเส้น HDMS และ Longdo" role="region"
      className={`relative isolate h-44 w-full overflow-hidden rounded-lg border border-slate-700 ${status === "ready" ? "" : "opacity-0"}`}
      aria-hidden={status !== "ready"} />
    {status === "pending" && <p role="status">กำลังโหลดแผนที่ Longdo…</p>}
    {status === "error" && <p role="status">โหลดแผนที่ Longdo ไม่สำเร็จ จึงไม่แสดงผลเปรียบเทียบ คำแนะนำเดิมยังอยู่ด้านบน</p>}
  </>;
}
