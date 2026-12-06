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

export function AdminPublishedDetourComparison({ routeId, direction }: {
  routeId: string; direction: DetourDirection;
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

  if (typeof state === "object") return <DetourLongdoComparison detour={state} direction={direction} />;
  return (
    <section className="space-y-2 rounded-xl border border-slate-700 p-3 text-xs" aria-label="ตรวจแนวทางเลี่ยง Longdo">
      <button type="button" onClick={() => void load()} disabled={state === "loading"}
        className="min-h-11 rounded-lg border border-sky-700 px-3 font-bold text-sky-200 disabled:opacity-60">
        {state === "loading" ? "กำลังโหลดแนวที่เผยแพร่…" : "เปิดตัวเทียบแนวที่เผยแพร่ด้วย Longdo"}
      </button>
      {state === "missing" && <p role="status">ไม่พบแนวที่เผยแพร่สำหรับทิศนี้ จึงไม่ส่งพิกัดให้ Longdo</p>}
      {state === "error" && <p role="status">เปิดข้อมูลที่เผยแพร่ไม่ได้ ลองอีกครั้งได้ครับ</p>}
    </section>
  );
}
