"use client";

import { useRef, useState } from "react";
import { getPublicSystemDataAction } from "@/app/actions/doh-actions";
import { DetourLongdoComparison } from "@/components/public/DetourLongdoComparison";
import type { DetourRoute } from "@/db/default-data";
import { isConfiguredDetourComparisonKey, readSavedDetourReviewLine } from "@/lib/detour-longdo-review";
import type { DetourDirection } from "@/lib/detour-presentation";

export function selectPublishedComparisonRoute(
  routes: readonly DetourRoute[], routeId: string, direction: DetourDirection,
): DetourRoute | null {
  const published = routes.find(route => route.id === routeId);
  return published && readSavedDetourReviewLine(published, direction) ? published : null;
}

export function AdminPublishedDetourComparison({ routeId, direction, launcherLabel, guide }: {
  routeId: string; direction: DetourDirection; launcherLabel?: string; guide?: boolean;
}) {
  const busy = useRef(false);
  const [state, setState] = useState<DetourRoute | "idle" | "loading" | "missing" | "error">("idle");
  if (!isConfiguredDetourComparisonKey(process.env.NEXT_PUBLIC_HDMS_LONGDO_DETOUR_COMPARE_KEY)) return null;

  async function load() {
    if (busy.current) return;
    busy.current = true;
    setState("loading");
    try {
      const snapshot = await getPublicSystemDataAction();
      if (!Array.isArray(snapshot?.detourRoutes)) throw new Error("invalid published routes");
      setState(selectPublishedComparisonRoute(snapshot.detourRoutes, routeId, direction) ?? "missing");
    } catch {
      setState("error");
    } finally {
      busy.current = false;
    }
  }

  if (typeof state === "object") return <DetourLongdoComparison detour={state} direction={direction} guide={guide} />;
  return (
    <section className="space-y-2 rounded-xl border border-slate-700 p-3 text-xs" aria-label="ตรวจแนวทางเลี่ยง Longdo">
      <button type="button" onClick={() => void load()} disabled={state === "loading"}
        className={guide
          ? "min-h-11 rounded-lg bg-amber-500 px-3 font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-60"
          : "min-h-11 rounded-lg border border-sky-700 px-3 font-bold text-sky-200 disabled:opacity-60"}>
        {state === "loading" ? "กำลังโหลดแนวที่เผยแพร่…" : (launcherLabel ?? "เปิดตัวเทียบแนวที่เผยแพร่ด้วย Longdo")}
      </button>
      {state === "missing" && <p role="status">ไม่พบแนวที่เผยแพร่สำหรับทิศนี้ จึงไม่ส่งพิกัดให้ Longdo</p>}
      {state === "error" && <p role="status">เปิดข้อมูลที่เผยแพร่ไม่ได้ ลองอีกครั้งได้ครับ</p>}
    </section>
  );
}

export function AdminDetourEditLongdoComparison({ routeId }: { routeId: string }) {
  const [direction, setDirection] = useState<DetourDirection>("FORWARD");
  if (!isConfiguredDetourComparisonKey(process.env.NEXT_PUBLIC_HDMS_LONGDO_DETOUR_COMPARE_KEY)) return null;
  return (
    <section className="min-w-0 space-y-2 rounded-xl border border-amber-500/50 p-3 text-xs text-slate-200"
      aria-label="Longdo แยกจากการคำนวณของ HDMS">
      <header>
        <h3 className="font-bold text-amber-200">เปรียบเทียบแนวเส้นด้วย Longdo</h3>
        <p>แยกจาก «คำนวณตามถนน» ของ HDMS ใช้แนวที่เผยแพร่แล้วเป็นตัวเทียบ และไม่แก้ร่างที่กำลังทำ</p>
      </header>
      <label className="flex flex-wrap items-center gap-2">
        <span>ทิศสำหรับเปรียบเทียบ</span>
        <select className="min-h-11 max-w-full rounded-md border border-slate-500 bg-slate-900 px-2" value={direction}
          onChange={event => setDirection(event.target.value === "REVERSE" ? "REVERSE" : "FORWARD")}>
          <option value="FORWARD">ขาไป (A → B)</option>
          <option value="REVERSE">ขากลับ (B → A)</option>
        </select>
      </label>
      <AdminPublishedDetourComparison key={direction} routeId={routeId} direction={direction}
        launcherLabel="เปิดตัวเปรียบเทียบ Longdo" />
    </section>
  );
}
