"use client";

import { useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { DetourLongdoComparisonMap } from "@/components/public/DetourLongdoComparisonMap";
import { ActionButton } from "@/components/admin/ui";
import { createDetourComparisonLimiter } from "@/lib/detour-longdo-review";
import { canUseConfiguredLongdoPreview } from "@/lib/longdo-staff-preview-origin";
import {
  fetchStaffAlternatives, isStaffDraftLine, shouldShowStaffFixture, staffDraftForDirection, staffFixtureAlternatives,
  type StaffAlternative, type StaffDirectionMode, type StaffRoutePoint,
} from "@/lib/longdo-staff-route-options";

type Mode = "fixture" | "live" | "off";
const listen = () => () => {};
const serverMode = (): Mode => "off";
const optIn = process.env.NEXT_PUBLIC_HDMS_LONGDO_STAFF_PREVIEW;
const approvedOrigin = process.env.NEXT_PUBLIC_HDMS_LONGDO_STAFF_PREVIEW_ORIGIN;
const browserKey = process.env.NEXT_PUBLIC_HDMS_LONGDO_STAFF_PREVIEW === "1"
  ? process.env.NEXT_PUBLIC_HDMS_LONGDO_STAFF_PREVIEW_KEY : undefined;
const limiter = createDetourComparisonLimiter();
const clientMode = (): Mode => {
  if (shouldShowStaffFixture(process.env.NEXT_PUBLIC_HDMS_LONGDO_GEOMETRY_FIXTURE, window.location.hostname)) return "fixture";
  return canUseConfiguredLongdoPreview(optIn, window.location.origin, approvedOrigin, browserKey) ? "live" : "off";
};

export function StaffLongdoRoutePreview({ forward, reverse, directionMode, sharedTwoWay }: {
  forward: StaffRoutePoint[];
  reverse: StaffRoutePoint[];
  directionMode: StaffDirectionMode;
  sharedTwoWay: boolean;
}) {
  const mode = useSyncExternalStore(listen, clientMode, serverMode);
  if (mode === "off") return null;
  return <DirectionPreview forward={forward} reverse={reverse} directionMode={directionMode} sharedTwoWay={sharedTwoWay} mode={mode} />;
}

function DirectionPreview({ forward, reverse, directionMode, sharedTwoWay, mode }: {
  forward: StaffRoutePoint[];
  reverse: StaffRoutePoint[];
  directionMode: StaffDirectionMode;
  sharedTwoWay: boolean;
  mode: Exclude<Mode, "off">;
}) {
  const [requested, select] = useState<"FORWARD" | "REVERSE">("FORWARD");
  const direction = directionMode === "REVERSE_ONLY" ? "REVERSE" : directionMode === "FORWARD_ONLY" ? "FORWARD" : requested;
  const line = useMemo(() => staffDraftForDirection(forward, reverse, directionMode, direction, sharedTwoWay), [forward, reverse, directionMode, direction, sharedTwoWay]);
  const fingerprint = useMemo(() => JSON.stringify(line), [line]);
  return <section aria-label="เทียบแนวทางเลี่ยงสำหรับเจ้าหน้าที่" className="hdms-guide-card space-y-2 rounded-lg border p-3 text-xs">
    <h3 className="hdms-guide-title font-bold">เทียบแนวทางเลี่ยง Longdo ก่อนบันทึก</h3>
    <p className="hdms-guide-copy">{mode === "fixture" ? "แนวจำลองในเครื่อง ไม่เชื่อมต่อ Longdo" : "ส่งเฉพาะพิกัดต้นทางและปลายทางเมื่อกดคำนวณ"}. เลือกแนวเพื่อดูเท่านั้น ไม่แก้แนว HDMS และไม่รับรองว่าถนนเปิด</p>
    <div role="group" aria-label="ทิศทางพรีวิว Longdo" className="flex flex-wrap gap-2">
      <ActionButton variant="secondary" aria-pressed={direction === "FORWARD"} disabled={directionMode === "REVERSE_ONLY"} onClick={() => select("FORWARD")}>A → B</ActionButton>
      <ActionButton variant="secondary" aria-pressed={direction === "REVERSE"} disabled={directionMode === "FORWARD_ONLY"} onClick={() => select("REVERSE")}>B → A</ActionButton>
    </div>
    <RouteOptions key={direction + fingerprint} line={line} mode={mode} />
  </section>;
}

function RouteOptions({ line, mode }: { line: StaffRoutePoint[]; mode: Exclude<Mode, "off"> }) {
  const active = useRef<AbortController | null>(null);
  const [options, setOptions] = useState<StaffAlternative[]>([]);
  const [selected, select] = useState<number | null>(null);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const allowed = isStaffDraftLine(line);
  const candidate = options.find(option => option.id === selected);
  const noop = useMemo(() => () => {}, []);
  useEffect(() => () => {
    active.current?.abort();
    active.current = null;
  }, []);

  async function calculate() {
    if (!allowed || active.current) return;
    if (mode === "live" && limiter()) { setMessage("ถึงขีดจำกัดหรือกดเร็วเกินไป กรุณารอก่อนลองใหม่"); return; }
    const request = new AbortController();
    active.current = request;
    const timeout = window.setTimeout(() => {
      if (active.current !== request) return;
      request.abort();
      active.current = null;
      setBusy(false);
      setMessage("หมดเวลารอผลคำนวณ กรุณาลองใหม่");
    }, 12_000);
    setBusy(true);
    setOptions([]);
    select(null);
    setMessage("กำลังคำนวณ…");
    try {
      let result: StaffAlternative[];
      if (mode === "fixture") result = staffFixtureAlternatives(line);
      else {
        if (!canUseConfiguredLongdoPreview(optIn, window.location.origin, approvedOrigin, browserKey)) throw Error("not configured");
        result = await fetchStaffAlternatives(line, browserKey, request.signal);
      }
      if (active.current !== request || request.signal.aborted) return;
      setOptions(result);
      setMessage(result.length ? `พบ ${result.length} แนวที่แสดงได้` : "ไม่พบแนวที่สอดคล้องกับจุดต้นทางและปลายทาง");
    } catch {
      if (active.current === request) setMessage("คำนวณไม่ได้ กรุณาตรวจพิกัดหรือเครือข่ายแล้วลองใหม่");
    } finally {
      window.clearTimeout(timeout);
      if (active.current === request) { active.current = null; setBusy(false); }
    }
  }

  function clear() {
    active.current?.abort();
    active.current = null;
    setBusy(false);
    setOptions([]);
    setMessage("");
    select(null);
  }

  return <>
    {!allowed && <p className="hdms-guide-copy">ยังไม่มีแนวแบบร่างที่ระบุจุดต้นทางและปลายทางสำหรับทิศนี้</p>}
    <div className="flex flex-wrap gap-2">
      <ActionButton variant="secondary" onClick={calculate} disabled={!allowed || busy}>คำนวณแนวทางเลี่ยง</ActionButton>
      {(busy || options.length > 0) && <ActionButton variant="secondary" onClick={clear}>ล้างพรีวิว</ActionButton>}
    </div>
    <p role="status">{message}</p>
    {options.length > 0 && <div role="group" aria-label="ตัวเลือกแนวทางเลี่ยง" className="flex flex-wrap gap-2">
      {options.map(option => <ActionButton key={option.id} variant="secondary" aria-pressed={selected === option.id}
        onClick={() => select(option.id)}>{option.id === 1 ? "แนวหลัก" : `ทางเลือก ${option.id - 1}`}</ActionButton>)}
    </div>}
    {candidate && (mode === "fixture"
      ? <p role="note">เลือกแนวจำลองที่ {candidate.id} เพื่อเทียบแล้ว แนว HDMS ไม่เปลี่ยน</p>
      : browserKey && <DetourLongdoComparisonMap key={candidate.id} line={line} provider={candidate.line} apiKey={browserKey} onReady={noop} />)}
  </>;
}
