"use client";

import { useEffect, useRef, useState } from "react";
import type { DetourRoute } from "@/db/default-data";
import type { DetourDirection } from "@/lib/detour-presentation";
import {
  createDetourComparisonLimiter,
  isConfiguredDetourComparisonKey,
  readSavedDetourReviewLine,
  requestDetourLongdoReview,
} from "@/lib/detour-longdo-review";
import { DetourLongdoComparisonMap } from "./DetourLongdoComparisonMap";

const browserKey = process.env.NEXT_PUBLIC_HDMS_LONGDO_DETOUR_COMPARE_KEY;
const requestBudget = createDetourComparisonLimiter();
const SLOW_RESPONSE_MS = 12_000;
const ROUTE_TIMEOUT_MS = 22_000;
type Result = Awaited<ReturnType<typeof requestDetourLongdoReview>>;
// Only use turn codes defined by the Longdo REST guide; a road name does not identify a maneuver.
const turnLabels: Partial<Record<number, string>> = {
  0: "เลี้ยวซ้าย", 1: "เลี้ยวขวา", 2: "เบี่ยงซ้าย", 3: "เบี่ยงขวา",
};

export function DetourLongdoComparison({ detour, direction, guide = false }: {
  detour: DetourRoute; direction: DetourDirection; guide?: boolean;
}) {
  if (!isConfiguredDetourComparisonKey(browserKey)) return null;
  const line = readSavedDetourReviewLine(detour, direction);
  if (!line) return null;
  return <Comparison line={line} direction={direction} apiKey={browserKey} guide={guide} />;
}

function Comparison({ line, direction, apiKey, guide }: {
  line: [number, number][]; direction: DetourDirection; apiKey: string; guide: boolean;
}) {
  const [state, setState] = useState<"idle" | "loading" | "slow" | "timeout" | "error" | "offline" | "cooldown" | "limit" | Result>("idle");
  const [mapReady, setMapReady] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  const active = useRef<AbortController | null>(null);
  useEffect(() => () => {
    const controller = active.current;
    active.current = null;
    controller?.abort();
  }, []);

  async function run() {
    if (active.current) return;
    if (!navigator.onLine) {
      setState("offline");
      return;
    }
    const denied = requestBudget();
    if (denied) {
      setState(denied);
      return;
    }
    const controller = new AbortController();
    active.current = controller;
    const slow = window.setTimeout(() => {
      if (active.current === controller) setState("slow");
    }, SLOW_RESPONSE_MS);
    const timeout = window.setTimeout(() => controller.abort(), ROUTE_TIMEOUT_MS);
    setSelected(null);
    setMapReady(false);
    setState("loading");
    try {
      const comparison = await requestDetourLongdoReview(line, apiKey, controller.signal);
      if (active.current === controller) setState(comparison);
    } catch {
      if (active.current === controller) setState(controller.signal.aborted ? "timeout" : "error");
    } finally {
      window.clearTimeout(slow);
      window.clearTimeout(timeout);
      if (active.current === controller) active.current = null;
    }
  }

  const result = typeof state === "object" ? state : null;
  const steps = guide ? result?.steps : result?.candidates;
  const selectedIndex = steps?.findIndex(({ segment }) => segment === selected) ?? -1;
  const candidate = steps?.[selectedIndex];
  const title = guide ? "คำแนะนำจาก Longdo บนแผนที่" : "เปรียบเทียบแนวเส้นจาก Longdo";
  const pending = state === "loading" || state === "slow";
  const canRetry = state === "timeout" || state === "error";
  return (
    <section className="space-y-3 rounded-xl border border-slate-700 bg-slate-950/60 p-3 text-xs text-slate-300"
      aria-label={title}>
      <h3 className="font-bold text-slate-100">{title} · {direction === "FORWARD" ? "A → B" : "B → A"}</h3>
      <p className="rounded-lg border border-amber-700/70 bg-amber-950/30 p-2 text-amber-100">
        {guide ? "ตรวจแนวและจุดเลี้ยวที่ Longdo ส่งมาเพื่อใช้อ้างอิงเท่านั้น Longdo อาจเลือกคนละทางกับที่แขวงกำหนด และผลจะไม่ถูกบันทึกในข้อความสำหรับประชาชน" : "เพื่อเปรียบเทียบเท่านั้น ไม่ใช่เส้นทางแนะนำหรือข้อมูลยืนยันว่าผ่านได้ ให้ยึดประกาศและคำแนะนำของแขวงทางหลวง"}
      </p>
      <p>เมื่อกด{guide ? "เรียก Longdo" : "เปรียบเทียบ"} ระบบจะส่งเฉพาะพิกัดต้นทางและปลายทางที่เผยแพร่แล้วให้ Longdo ไม่แก้แนวเส้นหรือคำแนะนำเดิม</p>
      <button type="button" onClick={run} disabled={pending || state === "limit" || Boolean(result)}
        className="min-h-10 rounded-lg border border-sky-700 px-3 py-2 font-bold text-sky-200 disabled:opacity-60">
        {guide ? (pending ? "กำลังเรียก Longdo…" : result ? "ได้รับผลจาก Longdo แล้ว" : canRetry ? "ลองเรียก Longdo อีกครั้ง" : "เรียกคำแนะนำจาก Longdo")
          : (pending ? "กำลังเปรียบเทียบ…" : result ? "เปรียบเทียบแล้ว" : canRetry ? "ลองเปรียบเทียบอีกครั้ง" : "เปรียบเทียบแนวเส้น")}
      </button>
      <div role="status">
        {state === "slow" && <p>ระบบยังรอผลจาก Longdo คำแนะนำทางเลี่ยงเดิมยังเปิดดูได้ตามปกติ</p>}
        {state === "timeout" && <p>Longdo ใช้เวลาตอบนานเกินกำหนด คำแนะนำทางเลี่ยงเดิมยังเปิดดูได้ตามปกติ</p>}
        {state === "error" && <p>เปรียบเทียบไม่สำเร็จ คำแนะนำทางเลี่ยงเดิมยังใช้ดูได้ตามปกติ</p>}
        {state === "offline" && <p>ต้องเชื่อมต่ออินเทอร์เน็ตเพื่อเปรียบเทียบแนวเส้น</p>}
        {state === "cooldown" && <p>รออย่างน้อย 5 วินาทีแล้วลองอีกครั้ง</p>}
        {state === "limit" && <p>ถึงจำนวนครั้งที่เปรียบเทียบได้ในหน้านี้แล้ว</p>}
        {result && mapReady && <p>{guide ? "แสดงช่วงเส้นทางและจุดเลี้ยวจาก Longdo แล้ว" : "แสดงผลเปรียบเทียบแล้ว"}</p>}
      </div>
      {result && <>
        <DetourLongdoComparisonMap key={direction} line={line} provider={result.provider} apiKey={apiKey}
          onReady={setMapReady} candidate={candidate ? { point: candidate.point, number: selectedIndex + 1 } : undefined} />
        {mapReady && <>
        <p>HDMS: เส้นฟ้าทึบ · Longdo: เส้นเหลืองประ</p>
        <p>ระยะเบี่ยงมากสุดจากจุดตัวอย่างโดยประมาณ: Longdo ถึงแนว HDMS {result.providerOffsetMeters.toLocaleString("th-TH")} ม. · HDMS ถึงแนว Longdo {result.savedOffsetMeters.toLocaleString("th-TH")} ม.</p>
        <p>แตะรายการเพื่อแสดงหมุดหมายเลขบนแผนที่ ตำแหน่งคือจุดเริ่มช่วงเส้นที่ Longdo ส่งมา ยังไม่ได้ยืนยันจากพื้นที่จริง</p>
        {steps?.length ? <ol className="space-y-1 break-words">
          {steps.map(({ segment, point, turn, name }, index) =>
            <li key={segment}><button type="button" aria-pressed={selected === segment}
              onClick={() => setSelected(segment)} className="min-h-10 w-full rounded-md p-1 text-left aria-pressed:bg-sky-900">
              {index + 1}. ช่วง {segment} · {turn === 5 ? "ตรงไป" : turnLabels[turn ?? -1] ?? "ไม่ยืนยันรูปแบบการเลี้ยว"}{name ? ` · ชื่อตาม Longdo: ${name}` : ""} · {point[1].toFixed(5)}, {point[0].toFixed(5)}
              {!guide && ` · ห่างแนว HDMS ประมาณ ${result.candidates[index].offsetMeters} ม.`}
            </button></li>
          )}
        </ol> : <p>ไม่พบช่วงสำหรับเปรียบเทียบเพิ่มเติมจากผลครั้งนี้</p>}
        <p>แหล่งข้อมูล: <a className="underline" href="https://map.longdo.com/" target="_blank" rel="noopener noreferrer">Longdo Map</a>
          {" · "}<a className="underline" href="https://map.longdo.com/api/terms/" target="_blank" rel="noopener noreferrer">เงื่อนไขบริการ</a></p>
        </>}
      </>}
    </section>
  );
}
