"use client";

import { useEffect, useRef, useState } from "react";
import type { DetourRoute } from "@/db/default-data";
import type { DetourDirection } from "@/lib/detour-presentation";
import { createClient } from "@/lib/supabase/client";
import {
  compareDetourLongdoGeometry,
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
type LiveTotals = { distanceMeters?: number; timeSeconds?: number; checkedAt?: string };
type Result = Awaited<ReturnType<typeof requestDetourLongdoReview>> & { freshLongdo?: LiveTotals };

export function DetourLongdoComparison({ detour, direction }: { detour: DetourRoute; direction: DetourDirection }) {
  if (!isConfiguredDetourComparisonKey(browserKey)) return null;
  const line = readSavedDetourReviewLine(detour, direction);
  if (!line) return null;
  return <Comparison line={line} direction={direction} apiKey={browserKey} />;
}

// Only mount from the approved owner-only panel. No fallback to browser Routing.
export function Pn2065OwnerLiveComparison({ detour }: { detour: DetourRoute }) {
  const candidate = process.env.NEXT_PUBLIC_HDMS_PN2065_OWNER_SESSION_TRIAL === "1" &&
    detour.id === "D-aa337c1d-536d-47ba-867a-292151263d2e";
  const [hasSession, setHasSession] = useState(false);
  useEffect(() => {
    if (!candidate) return;
    let cancelled = false;
    void createClient().auth.getSession().then(({ data, error }) => {
      if (!cancelled) setHasSession(!error && !!data.session && data.session.user.is_anonymous === false);
    }).catch(() => {});
    return () => { cancelled = true; };
  }, [candidate]);
  if (!candidate || !hasSession || !isConfiguredDetourComparisonKey(browserKey)) return null;
  const line = readSavedDetourReviewLine(detour, "FORWARD");
  return line ? <Comparison line={line} direction="FORWARD" apiKey={browserKey} ownerSessionTrial /> : null;
}

async function requestOwnerSessionTrial(line: [number, number][], signal: AbortSignal): Promise<Result> {
  const host = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "");
  if (host.origin !== "https://ebyobrtvisylwawxiurx.supabase.co") throw new Error("preview not configured");
  const { data, error } = await createClient().auth.getSession();
  if (error || !data.session?.access_token) throw new Error("owner session required");
  const res = await fetch(new URL("/functions/v1/pn2065-longdo-session-preview", host), {
    method: "POST", headers: { Authorization: "Bearer " + data.session.access_token },
    credentials: "omit", cache: "no-store", redirect: "error", signal,
  });
  if (!res.ok) throw new Error("preview not available");
  const payload = await res.json();
  const trial = Array.isArray(payload?.alternatives) && payload.alternatives.length === 1
    ? payload.alternatives[0] : null;
  if (payload?.source !== "Longdo" || payload.direction !== "FORWARD" || !Array.isArray(trial?.steps))
    throw new Error("invalid provider result");
  const provider = { type: "FeatureCollection", features: trial.steps.map((coordinates: unknown, i: number) => ({
    type: "Feature", geometry: { type: "LineString", coordinates }, properties: trial.stepMetadata?.[i] ?? {},
  })) };
  const metric = (v: unknown) => typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : undefined;
  const checkedAt = typeof payload.checkedAt === "string" && !Number.isNaN(Date.parse(payload.checkedAt))
    ? payload.checkedAt : undefined;
  return { ...compareDetourLongdoGeometry(line, provider), freshLongdo: {
    distanceMeters: metric(trial.distanceMeters), timeSeconds: metric(trial.timeSeconds), checkedAt,
  } };
}

function Comparison({ line, direction, apiKey, ownerSessionTrial = false }: {
  line: [number, number][]; direction: DetourDirection; apiKey: string; ownerSessionTrial?: boolean;
}) {
  const [state, setState] = useState<"idle" | "loading" | "slow" | "timeout" | "error" | "offline" | "cooldown" | "limit" | Result>("idle");
  const [mapReady, setMapReady] = useState(false);
  const [selected, setSelected] = useState<number | null>(null);
  const active = useRef<AbortController | null>(null);
  const ownerAlreadyAttempted = useRef(false);
  useEffect(() => () => {
    const controller = active.current;
    active.current = null;
    controller?.abort();
  }, []);

  async function run() {
    if (active.current || (ownerSessionTrial && ownerAlreadyAttempted.current)) return;
    if (!navigator.onLine) {
      setState("offline");
      return;
    }
    const denied = ownerSessionTrial ? null : requestBudget();
    if (denied) {
      setState(denied);
      return;
    }
    if (ownerSessionTrial) ownerAlreadyAttempted.current = true;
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
      const comparison = ownerSessionTrial ? await requestOwnerSessionTrial(line, controller.signal)
        : await requestDetourLongdoReview(line, apiKey, controller.signal);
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
  const pending = state === "loading" || state === "slow";
  const canRetry = !ownerSessionTrial && (state === "timeout" || state === "error");
  const spent = ownerSessionTrial && ownerAlreadyAttempted.current;
  return (
    <section className="space-y-3 rounded-xl border border-slate-700 bg-slate-950/60 p-3 text-xs text-slate-300"
      aria-label="เปรียบเทียบแนวเส้นจาก Longdo">
      <h3 className="font-bold text-slate-100">เปรียบเทียบแนวเส้นจาก Longdo · {direction === "FORWARD" ? "A → B" : "B → A"}</h3>
      <p className="rounded-lg border border-amber-700/70 bg-amber-950/30 p-2 text-amber-100">
        เพื่อเปรียบเทียบเท่านั้น ไม่ใช่เส้นทางแนะนำหรือข้อมูลยืนยันว่าผ่านได้ ให้ยึดประกาศและคำแนะนำของแขวงทางหลวง
      </p>
      <p>เมื่อกดเปรียบเทียบ ระบบจะส่งเฉพาะพิกัดต้นทางและปลายทางที่เผยแพร่แล้วให้ Longdo ไม่แก้แนวเส้นหรือคำแนะนำเดิม</p>
      <button type="button" onClick={run} disabled={pending || state === "limit" || Boolean(result) || spent}
        className="min-h-10 rounded-lg border border-sky-700 px-3 py-2 font-bold text-sky-200 disabled:opacity-60">
        {pending ? "กำลังเปรียบเทียบ…" : result ? "เปรียบเทียบแล้ว" : spent ? "ทดสอบแล้ว ไม่เรียกซ้ำ" : canRetry ? "ลองเปรียบเทียบอีกครั้ง" : ownerSessionTrial ? "เรียก Longdo ครั้งเดียว" : "เปรียบเทียบแนวเส้น"}
      </button>
      <div role="status">
        {state === "slow" && <p>ระบบยังรอผลจาก Longdo คำแนะนำทางเลี่ยงเดิมยังเปิดดูได้ตามปกติ</p>}
        {state === "timeout" && <p>Longdo ใช้เวลาตอบนานเกินกำหนด คำแนะนำทางเลี่ยงเดิมยังเปิดดูได้ตามปกติ</p>}
        {state === "error" && <p>เปรียบเทียบไม่สำเร็จ คำแนะนำทางเลี่ยงเดิมยังใช้ดูได้ตามปกติ</p>}
        {state === "offline" && <p>ต้องเชื่อมต่ออินเทอร์เน็ตเพื่อเปรียบเทียบแนวเส้น</p>}
        {state === "cooldown" && <p>รออย่างน้อย 5 วินาทีแล้วลองอีกครั้ง</p>}
        {state === "limit" && <p>ถึงจำนวนครั้งที่เปรียบเทียบได้ในหน้านี้แล้ว</p>}
        {result && mapReady && <p>แสดงผลเปรียบเทียบแล้ว</p>}
      </div>
      {result?.freshLongdo && <p>จาก Longdo · ระยะทาง {result.freshLongdo.distanceMeters === undefined ? "ไม่ระบุ" : (result.freshLongdo.distanceMeters / 1000).toLocaleString("th-TH") + " กม."}
        {" · "}เวลาเดินทาง {result.freshLongdo.timeSeconds === undefined ? "ไม่ระบุ" : (result.freshLongdo.timeSeconds / 60).toLocaleString("th-TH", { maximumFractionDigits: 1 }) + " นาที"}
        {result.freshLongdo.checkedAt && " · คำนวณ " + new Date(result.freshLongdo.checkedAt).toLocaleString("th-TH")}</p>}
      {result && <>
        <DetourLongdoComparisonMap key={direction} line={line} provider={result.provider} apiKey={apiKey}
          onReady={setMapReady} candidate={result.candidates.find(({ segment }) => segment === selected)?.point} />
        {mapReady && <>
        <p>HDMS: เส้นฟ้าทึบ · Longdo: เส้นเหลืองประ</p>
        <p>ระยะเบี่ยงมากสุดจากจุดตัวอย่างโดยประมาณ: Longdo ถึงแนว HDMS {result.providerOffsetMeters.toLocaleString("th-TH")} ม. · HDMS ถึงแนว Longdo {result.savedOffsetMeters.toLocaleString("th-TH")} ม.</p>
        <p>ตำแหน่งเหล่านี้คือจุดเริ่มช่วงเส้นจาก Longdo ไม่ใช่จุดเลี้ยว จุดกลับรถ หรือทางเข้าวงเวียนที่ยืนยันแล้ว</p>
        {result.candidates.length ? <ol className="space-y-1 break-words">
          {result.candidates.map(({ segment, point, name, offsetMeters }, index) =>
            <li key={segment}><button type="button" aria-pressed={selected === segment}
              onClick={() => setSelected(segment)} className="min-h-10 w-full rounded-md p-1 text-left aria-pressed:bg-sky-900">
              {index + 1}. ช่วง {segment}{name ? ` · ชื่อตาม Longdo: ${name}` : ""} · {point[1].toFixed(5)}, {point[0].toFixed(5)} · ห่างแนว HDMS ประมาณ {offsetMeters} ม.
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
