"use client";

import * as React from "react";
import { ActionButton } from "@/components/admin/ui";

type DraftPoint = readonly [latitude: number, longitude: number];
type ProviderPoint = readonly [longitude: number, latitude: number];
type Direction = "ab" | "ba";
type DirectionMode = "TWO_WAY" | "FORWARD_ONLY" | "REVERSE_ONLY";
export type StaffLongdoRequest = { a: ProviderPoint; b: ProviderPoint; direction: Direction };
type Alternative = { id: number; steps: ProviderPoint[][] };
export type StaffLongdoResponse = { direction: Direction; alternatives: Alternative[] };
export type StaffLongdoCapability = (request: StaffLongdoRequest, signal: AbortSignal) => Promise<StaffLongdoResponse>;
export type StaffLongdoFixture = "ready" | "slow" | "timeout" | "empty" | "failure" | "transport";

const TIMEOUT_MS = 12_000;

export const subscribeStaffLongdoFixture = () => () => {};
export const noStaffLongdoFixture = (): StaffLongdoFixture | null => null;

export function readStaffLongdoFixture(): StaffLongdoFixture | null {
  if (typeof window === "undefined" ||
      process.env.NEXT_PUBLIC_HDMS_LONGDO_GEOMETRY_FIXTURE !== "1" ||
      !["localhost", "127.0.0.1", "[::1]"].includes(window.location.hostname)) return null;
  const query = new URLSearchParams(window.location.search);
  const scenario = query.get("longdoFixture");
  if (scenario === "transport" && query.size === 1) return scenario;
  return scenario === "slow" || scenario === "timeout" || scenario === "empty" || scenario === "failure"
    ? scenario : "ready";
}

function lngLat(point: DraftPoint | undefined): ProviderPoint | null {
  if (!point) return null;
  const [lat, lon] = point;
  return Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? [lon, lat] : null;
}

export function buildStaffLongdoRequest(
  direction: Direction, mode: DirectionMode, forward: readonly DraftPoint[],
  reverse: readonly DraftPoint[], explicitlyShared: boolean,
): StaffLongdoRequest | null {
  if ((direction === "ab" && mode === "REVERSE_ONLY") || (direction === "ba" && mode === "FORWARD_ONLY")) return null;
  // The reverse line is stored in travel order (B -> A); the contract expects
  // physical A and B plus a direction. It performs exactly one swap for "ba".
  const independentReverse = direction === "ba" && reverse.length > 0;
  if (direction === "ba" && !independentReverse && (mode !== "TWO_WAY" || !explicitlyShared)) return null;
  const line = independentReverse ? reverse : forward;
  if (line.length < 2) return null;
  const first = lngLat(line[0]);
  const last = lngLat(line.at(-1));
  if (!first || !last || (first[0] === last[0] && first[1] === last[1])) return null;
  return independentReverse ? { a: last, b: first, direction } : { a: first, b: last, direction };
}

export function staffLongdoFixtureCapability(scenario: StaffLongdoFixture): StaffLongdoCapability {
  return async (request, signal) => {
    if (scenario === "transport") {
      // This relative loopback path has no application endpoint. It is handled
      // only by the synthetic Playwright adapter.
      if (readStaffLongdoFixture() !== "transport") throw Error("fixture unavailable");
      const target = new URL("./__fixture-longdo-route", window.location.href);
      const response = await fetch(target, {
        method: "POST", credentials: "same-origin", cache: "no-store", redirect: "error", signal,
        headers: { "Content-Type": "application/json" }, body: JSON.stringify(request),
      });
      if (!response.ok) throw Error("fixture unavailable");
      return response.json() as Promise<StaffLongdoResponse>;
    }
    // All three geometries here are synthetic and never displayed on a provider
    // basemap. Slow fixtures deliberately finish after abort to test stale guards.
    if (scenario === "timeout") {
      await new Promise<void>((resolve) => {
        if (signal.aborted) resolve();
        else signal.addEventListener("abort", () => resolve(), { once: true });
      });
    }
    if (scenario === "slow") await new Promise<void>((resolve) => setTimeout(resolve, 1_800));
    if (scenario === "failure") throw new Error("fixture failure");
    if (scenario === "empty" || (scenario !== "slow" && signal.aborted)) return { direction: request.direction, alternatives: [] };
    const [from, to] = request.direction === "ab" ? [request.a, request.b] : [request.b, request.a];
    const alternatives = [1, 2, 3].map((id) => ({
      id,
      steps: [[from, [(from[0] + to[0]) / 2 + id * 0.0001,
        (from[1] + to[1]) / 2 + (request.direction === "ab" ? 1 : -1) * id * 0.0001] as ProviderPoint, to]],
    }));
    return { direction: request.direction, alternatives };
  };
}

export function staffAlternativesForDirection(response: StaffLongdoResponse, direction: Direction): Alternative[] {
  if (response.direction !== direction || !Array.isArray(response.alternatives)) return [];
  return response.alternatives.slice(0, 3).filter((alternative, index, list) =>
    Number.isInteger(alternative.id) && alternative.id > 0 &&
    list.findIndex((item) => item.id === alternative.id) === index &&
    Array.isArray(alternative.steps) && alternative.steps.length > 0 &&
    alternative.steps.every((step) => Array.isArray(step) && step.length >= 2 && step.every((pair) =>
      Array.isArray(pair) && pair.length === 2 && Number.isFinite(pair[0]) && Number.isFinite(pair[1]) &&
      Math.abs(pair[0]) <= 180 && Math.abs(pair[1]) <= 90)));
}

const buttonClass = "!min-h-11";

export function StaffLongdoRoutePreview({
  forward, reverse, directionMode, explicitlyShared = false, capability,
}: {
  forward: readonly DraftPoint[];
  reverse: readonly DraftPoint[];
  directionMode: DirectionMode;
  explicitlyShared?: boolean;
  capability: StaffLongdoCapability;
}) {
  const [selectedDirection, selectDirection] = React.useState<Direction>("ab");
  const direction = directionMode === "REVERSE_ONLY" ? "ba" :
    directionMode === "FORWARD_ONLY" ? "ab" : selectedDirection;
  const request = buildStaffLongdoRequest(direction, directionMode, forward, reverse, explicitlyShared);
  return (
    <section aria-label="เทียบแนวทางเลี่ยงสำหรับเจ้าหน้าที่" className="hdms-guide-card mt-2 space-y-2 rounded-lg border p-3 text-xs">
      <h4 className="hdms-guide-title font-bold">เทียบแนวทางเลี่ยง Longdo</h4>
      <p className="hdms-guide-copy">แนวจำลองในเครื่อง ไม่เชื่อมต่อ Longdo และไม่แก้แนวหรือคำแนะนำ HDMS</p>
      {directionMode === "TWO_WAY" && (
        <div role="group" aria-label="ทิศทางพรีวิว Longdo" className="flex flex-wrap gap-2">
          <ActionButton className={buttonClass} aria-pressed={direction === "ab"} onClick={() => selectDirection("ab")}>A → B</ActionButton>
          <ActionButton className={buttonClass} aria-pressed={direction === "ba"} onClick={() => selectDirection("ba")}>B → A</ActionButton>
        </div>
      )}
      <RouteOptions key={direction} request={request} capability={capability} />
    </section>
  );
}

function RouteOptions({ request, capability }: { request: StaffLongdoRequest | null; capability: StaffLongdoCapability }) {
  const active = React.useRef<AbortController | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [alternatives, setAlternatives] = React.useState<Alternative[]>([]);
  const [picked, setPicked] = React.useState<number | null>(null);
  const [status, setStatus] = React.useState("");
  React.useEffect(() => () => { active.current?.abort(); active.current = null; }, []);

  function clear() {
    active.current?.abort();
    active.current = null;
    setBusy(false);
    setAlternatives([]);
    setPicked(null);
    setStatus("");
  }

  async function calculate() {
    if (!request || active.current) return;
    clear();
    const controller = new AbortController();
    active.current = controller;
    setBusy(true);
    setStatus("กำลังคำนวณ…");
    const timer = window.setTimeout(() => {
      if (active.current !== controller) return;
      active.current = null;
      controller.abort();
      setBusy(false);
      setStatus("หมดเวลารอผล Longdo แนว HDMS ไม่เปลี่ยน");
    }, TIMEOUT_MS);
    try {
      const response = await capability(request, controller.signal);
      if (active.current !== controller || controller.signal.aborted) return;
      const eligible = staffAlternativesForDirection(response, request.direction);
      setAlternatives(eligible);
      setStatus(eligible.length ? "พบ " + eligible.length + " ทางเลือก" : "ไม่พบทางเลือก แนว HDMS ไม่เปลี่ยน");
    } catch {
      if (active.current === controller) setStatus("คำนวณ Longdo ไม่ได้ แนว HDMS ไม่เปลี่ยน");
    } finally {
      window.clearTimeout(timer);
      if (active.current === controller) { active.current = null; setBusy(false); }
    }
  }

  return (
    <>
      {!request && <p>ยังไม่มีจุดต้นทางและปลายทางที่ตรวจสอบได้สำหรับทิศนี้</p>}
      <div className="flex flex-wrap gap-2">
        <ActionButton className={buttonClass} disabled={!request || busy} onClick={calculate}>คำนวณด้วย Longdo</ActionButton>
        {(busy || alternatives.length > 0) && <ActionButton className={buttonClass} onClick={clear}>ล้างพรีวิว</ActionButton>}
      </div>
      <p role="status">{status}</p>
      {alternatives.length > 0 && (
        <div role="group" aria-label="ตัวเลือกแนวทางเลี่ยง Longdo" className="flex flex-wrap gap-2">
          {alternatives.map((option, index) => (
            <ActionButton className={buttonClass} key={option.id} aria-pressed={picked === option.id}
              onClick={() => setPicked(option.id)}>ทางเลือก {index + 1}</ActionButton>
          ))}
        </div>
      )}
      {picked !== null && <p role="note">เลือกแนวจำลองเพื่อเทียบแล้ว แนว HDMS ไม่เปลี่ยน</p>}
    </>
  );
}
