"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { isMiniMapPoint, mountPositionMiniMap } from "./position-mini-map";
import { MapPin } from "lucide-react";
import type { DetourRoute } from "@/db/default-data";
import { resolveDetourFocusGeometry, type GisFocusDirection, type LonLatCoord } from "@/lib/gis-focus-mode";

function RouteOutline({ line, start, end }: { line: LonLatCoord[]; start: string; end: string }) {
  const origin = line[0];
  const metric = line.map(([lon, lat]) => [(lon - origin[0]) * Math.cos(origin[1] * Math.PI / 180), origin[1] - lat]);
  const bounds = metric.reduce(([left, top, right, bottom], [x, y]) =>
    [Math.min(left, x), Math.min(top, y), Math.max(right, x), Math.max(bottom, y)], [0, 0, 0, 0]);
  const [left, top, right, bottom] = bounds;
  const scale = Math.min(264 / Math.max(right - left, 0.00001), 110 / Math.max(bottom - top, 0.00001));
  const points = metric.map(([x, y]) => [160 + (x - (left + right) / 2) * scale, 80 + (y - (top + bottom) / 2) * scale]);
  return (
    <svg viewBox="0 0 320 160" className="h-full w-full" aria-hidden="true">
      <polyline points={points.map((point) => point.join(",")).join(" ")} fill="none" stroke="#38bdf8" strokeWidth="4" strokeLinejoin="round" strokeLinecap="round" />
      {[{ point: points[0], label: start, color: "#047857" }, { point: points[points.length - 1], label: end, color: "#be123c" }].map(({ point: [x, y], label, color }) => (
        <g key={label}>
          <circle cx={x} cy={y} r="10" fill={color} stroke="white" strokeWidth="2" />
          <text x={x} y={y} textAnchor="middle" dominantBaseline="central" fill="white" fontSize="12" fontWeight="700">{label}</text>
        </g>
      ))}
    </svg>
  );
}

function DetourMap({ line, start, end }: { line: LonLatCoord[]; start: string; end: string }) {
  const container = useRef<HTMLDivElement>(null);
  const [tilesVisible, setTilesVisible] = useState(false);

  useEffect(() => {
    const node = container.current;
    if (!node) return;
    let disposed = false;
    let cleanup: (() => void) | undefined;

    void import("leaflet").then(({ default: L }) => {
      if (disposed) return;
      cleanup = mountPositionMiniMap(L, node, {
        line,
        pins: [
          { point: line[0], label: start, color: "#047857" },
          { point: line[line.length - 1], label: end, color: "#be123c" },
        ],
        lineColor: "#38bdf8",
        onTilesReady: () => { if (!disposed) setTilesVisible(true); },
      });
    }).catch(() => {
      if (!disposed) setTilesVisible(false);
    });
    return () => {
      disposed = true;
      cleanup?.();
    };
  }, [line, start, end]);

  return (
    <>
      <div className="relative isolate h-40 w-full overflow-hidden rounded-xl border border-slate-700/80 bg-[#0b1528] sm:h-44" data-detour-map-state={tilesVisible ? "map" : "outline"}>
        {!tilesVisible && <RouteOutline line={line} start={start} end={end} />}
        <div aria-hidden={!tilesVisible} className={`absolute inset-0 ${tilesVisible ? "" : "invisible"}`}>
          <div ref={container} className="h-full w-full" />
        </div>
      </div>
      {!tilesVisible && <p className="text-xs text-slate-400">แสดงเฉพาะแนวเส้นระหว่างรอแผนที่พื้นหลัง หรือเมื่อโหลดแผนที่ไม่ได้</p>}
    </>
  );
}

export function DetourRouteMiniMap({ detour, direction }: { detour: DetourRoute; direction: GisFocusDirection }) {
  const { coords, usedFallbackReverse } = useMemo(() => resolveDetourFocusGeometry(detour, direction), [detour, direction]);
  const start = direction === "FORWARD" ? "A" : "B";
  const end = direction === "FORWARD" ? "B" : "A";
  const title = `ตำแหน่งบนแผนที่ ${start}→${end}`;
  const valid = coords.length >= 2 && coords.every(isMiniMapPoint)
    && coords.some(([lon, lat]) => lon !== coords[0][0] || lat !== coords[0][1]);

  return (
    <section aria-label={title} className="space-y-2 rounded-2xl border border-slate-700/80 bg-slate-950/60 p-3">
      <h3 className="flex items-center gap-2 text-sm font-bold text-slate-100">
        <MapPin className="size-4 shrink-0 text-sky-300" aria-hidden="true" />
        {title}
      </h3>
      {valid ? <DetourMap key={`${detour.id}:${direction}`} line={coords} start={start} end={end} /> : (
        <p className="text-xs text-slate-400">ไม่มีพิกัดแนวเส้นที่ใช้แสดงแผนที่ได้</p>
      )}
      {valid && usedFallbackReverse && (
        <p className="text-xs text-slate-300">ไม่มีแนวขากลับแยก แสดงแนวเดียวกับขาไปในทิศย้อนกลับ</p>
      )}
    </section>
  );
}
