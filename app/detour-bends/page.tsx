"use client";

import { useEffect, useState } from "react";
import { getPublicSystemDataAction } from "@/app/actions/doh-actions";
import { publicDetourBendLines } from "@/lib/detour-bends";

type Entry = ReturnType<typeof publicDetourBendLines>[number];

function Diagram({ entry }: { entry: Entry }) {
  let minLon = Infinity, minLat = Infinity, maxLon = -Infinity, maxLat = -Infinity;
  for (const [lon, lat] of entry.line) {
    minLon = Math.min(minLon, lon); minLat = Math.min(minLat, lat);
    maxLon = Math.max(maxLon, lon); maxLat = Math.max(maxLat, lat);
  }
  const scale = 280 / Math.max(maxLon - minLon, maxLat - minLat);
  const xy = ([lon, lat]: [number, number]) => [20 + (lon - minLon) * scale, 300 - (lat - minLat) * scale];
  return (
    <svg viewBox="0 0 320 320" className="mt-3 w-full max-w-80 rounded-xl bg-slate-100" role="img" aria-label="แผนผังแนวเส้นและหมายเลขจุดหักมุม">
      <polyline points={entry.line.map(point => xy(point).join(",")).join(" ")} fill="none" stroke="#155e75" strokeWidth="3" strokeLinejoin="round" />
      {entry.bends.map((bend, i) => {
        const [x, y] = xy(bend.point);
        return (
          <g key={bend.distance}>
            <circle cx={x} cy={y} r="8" fill="#9a3412" />
            <text x={x} y={y + 3} textAnchor="middle" fontSize="9" fill="white">{i + 1}</text>
          </g>
        );
      })}
    </svg>
  );
}

export default function DetourBendsPage() {
  const [state, setState] = useState<{ entries: Entry[] } | "loading" | "error">("loading");
  const [refresh, setRefresh] = useState(0);
  useEffect(() => {
    let active = true;
    getPublicSystemDataAction().then(data => {
      if (!Array.isArray(data.detourRoutes)) throw new Error("Missing public detours");
      if (active) setState({ entries: publicDetourBendLines(data.detourRoutes) });
    }).catch(() => { if (active) setState("error"); });
    return () => { active = false; };
  }, [refresh]);

  return (
    <main className="mx-auto max-w-3xl space-y-4 px-4 py-8">
      <h1 className="text-2xl font-bold">จุดหักมุมทางเลี่ยง</h1>
      <p>จุดคำนวณจากแนวเส้นที่เผยแพร่ ใช้ดูรูปทรงของเส้นเท่านั้น ไม่ใช่คำสั่งนำทางหรือการยืนยันว่ารถผ่านได้</p>
      <button type="button" className="rounded-lg border px-3 py-2 disabled:opacity-50" disabled={state === "loading"}
        onClick={() => { setState("loading"); setRefresh(value => value + 1); }}>
        โหลดข้อมูลล่าสุด
      </button>
      {state === "loading" ? <p role="status">กำลังโหลดแนวเส้น</p> :
        state === "error" ? <p role="alert">โหลดแนวเส้นไม่ได้ ลองใหม่อีกครั้ง</p> :
        !state.entries.length ? <p role="status">ไม่มีแนวเส้นทางเลี่ยงที่เผยแพร่</p> :
        state.entries.map(entry => (
          <details key={entry.id + ":" + entry.direction} className="rounded-xl border px-4 py-3">
            <summary className="cursor-pointer font-semibold">
              {entry.name} · {entry.direction === "FORWARD" ? "A→B" : "B→A"} · {entry.bends.length} จุด
            </summary>
            <Diagram entry={entry} />
            {entry.bends.length ? <ol className="mt-3 list-decimal space-y-1 ps-6">
              {entry.bends.map(bend => (
                <li key={bend.distance}>มุม{bend.side} {Math.round(bend.angle)}° · จากต้นทิศ {Math.round(bend.distance).toLocaleString("th-TH")} ม.</li>
              ))}
            </ol> : <p className="mt-3">ไม่พบจุดหักมุมตามเกณฑ์</p>}
          </details>
        ))}
    </main>
  );
}
