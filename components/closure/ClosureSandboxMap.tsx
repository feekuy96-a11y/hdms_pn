import { useState, type PointerEvent } from "react";
import type { ClosureStop } from "@/lib/closure-local-record";

type Side = "a" | "b";
type Point = Pick<ClosureStop, "position" | "photo">;
export type ClosureMapRow = { id: string; label: string; a: Point; b: Point };

export function ClosureSandboxMap({ rows, onPick }: {
  rows: ClosureMapRow[];
  onPick?: (event: PointerEvent<SVGSVGElement>) => void;
}) {
  const [active, setActive] = useState<{ id: string; side: Side } | null>(null);
  const row = active ? rows.find(r => r.id === active.id) : undefined;
  const selected = row && active ? { point: row[active.side], label: active.side.toUpperCase() } : undefined;
  return <div>
    <div className="relative overflow-hidden rounded border border-slate-700">
      <svg role="img" data-testid="closure-test-map" aria-label="แผนที่" viewBox="0 0 100 100" preserveAspectRatio="none"
        onPointerDown={onPick} className={`block h-64 w-full bg-slate-900 ${onPick ? "touch-none cursor-crosshair" : ""}`}>
        {rows.map(({ id, a, b }) => <g key={id}>
          {a.position && b.position && <line x1={a.position[0]} y1={a.position[1]} x2={b.position[0]}
            y2={b.position[1]} stroke="#c2410c" strokeWidth="4" vectorEffect="non-scaling-stroke"/>}
          {([a, b]).map((stop, i) => stop.position && <circle key={i} cx={stop.position[0]} cy={stop.position[1]} r="2" fill="#c2410c"/>)}
        </g>)}
      </svg>
      {rows.flatMap(row => (["a", "b"] as const).map(side => {
        const p = row[side].position;
        if (!p) return null;
        const label = side.toUpperCase();
        const position = { left: `clamp(22px, ${p[0]}%, calc(100% - 22px))`, top: `clamp(22px, ${p[1]}%, calc(100% - 22px))` };
        const marker = <span className="grid size-6 place-items-center rounded-full border border-white bg-orange-700 text-xs font-bold">{label}</span>;
        const style = "absolute grid size-11 -translate-x-1/2 -translate-y-1/2 place-items-center rounded focus-visible:outline-2 focus-visible:outline-white";
        return onPick
          ? <span key={row.id + side} aria-hidden="true" style={position} className={`${style} pointer-events-none`}>{marker}</span>
          : <button key={row.id + side} type="button" style={position} className={style}
              aria-label={`จุด ${label} ${row.label}`} aria-expanded={active?.id === row.id && active.side === side}
              onClick={() => setActive({ id: row.id, side })}>{marker}</button>;
      }))}
    </div>
    {selected && !onPick && <section aria-label={`รูปจุด ${selected.label}`} className="mt-2 rounded border border-slate-600 p-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="font-bold">จุด {selected.label}</h2>
        <button type="button" onClick={() => setActive(null)} className="min-h-11 px-3">ปิดรูป</button>
      </div>
      {selected.point.photo
        ? <img className="mx-auto max-h-64 w-auto object-contain" src={selected.point.photo} crossOrigin="anonymous"
            alt={`รูปจุดปิด ${selected.label}`}/>
        : <p>ไม่มีรูปจุดนี้</p>}
    </section>}
  </div>;
}
