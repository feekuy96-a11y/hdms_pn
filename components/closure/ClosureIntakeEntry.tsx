"use client";

import dynamic from "next/dynamic";
import { useMemo, useRef, useState, type FormEvent } from "react";
import type { SystemDataPayload } from "@/db/default-data";
import type { ClosureStop } from "@/lib/closure-local-record";
import { compressImageToAdaptiveBase64 } from "@/lib/gis/image-compress";
import { ClosureDetailsFields, ClosureStopFields } from "./ClosureStopFields";
import { readClosureIntake, type ClosureIntake, type IntakePoint } from "@/supabase/functions/hdms-closure-intake/contract";

const Map = dynamic(() => import("@/components/map/LongdoGisMap").then(m => m.LongdoGisMap), { ssr: false });
const key = "hdms:closure-intake:current:v1";
const empty: ClosureIntake = { highway: "", kmA: "", kmB: "", detail: "", note: "", begins: "", ends: "",
  areaA: "", areaB: "", landmarkA: "", landmarkB: "", line: [] };
const center: IntakePoint = [101.25, 6.86];
const quiet = () => {};
type OwnReport = { capability: string; revision: number; report: ClosureIntake; hidden: boolean };
const field = "min-h-11 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-input)] px-3 text-sm text-[var(--text-primary)]";
const photoPreviewOnly = process.env.NEXT_PUBLIC_HDMS_CLOSURE_INTAKE_LOCAL_PHOTOS === "1";
const button = "min-h-10 rounded-lg border border-surface px-3 py-1.5 text-sm font-semibold";

function getOwn(): OwnReport | null {
  try {
    const value = JSON.parse(localStorage.getItem(key) || "null");
    const report = readClosureIntake(value?.report);
    if (report && typeof value.capability === "string" && /^[a-f0-9]{64}$/.test(value.capability) &&
        Number.isSafeInteger(value.revision) && value.revision > 0 && value.revision <= 1000)
      return { capability: value.capability, revision: value.revision, report, hidden: value.hidden === true };
  } catch { /* The form remains available on devices with restricted storage. */ }
  return null;
}

export function ClosureIntakeEntry({ data }: { data: SystemDataPayload }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const lock = useRef(false);
  const newCapability = useRef("");
  const photoLock = useRef(false);
  const [photos, setPhotos] = useState({ a: "", b: "" });
  const [readingPhoto, setReadingPhoto] = useState(false);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(true);
  const [own, setOwn] = useState<OwnReport | null>(null);
  const [draft, setDraft] = useState(empty);
  const [pick, setPick] = useState<"A" | "B" | "V" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const mapData = useMemo(() => ({ ...data, floodRoutes: [], detourRoutes: [], offices: [] }), [data]);
  const activeLine = own?.hidden ? empty.line : draft.line;
  const overlay = useMemo(() => activeLine.length < 2 || pick ? undefined :
    { line: activeLine, startLabel: "จุด A", endLabel: "จุด B" }, [activeLine, pick]);
  const firstPin = useMemo(() => activeLine.length && (!overlay || pick) ? [
    { lon: activeLine[0][0], lat: activeLine[0][1], label: "A", mode: "INTAKE-A", draggable: false },
    ...(activeLine.length > 1 ? [{ lon: activeLine.at(-1)![0], lat: activeLine.at(-1)![1], label: "B", mode: "INTAKE-B", draggable: false }] : []),
  ] : [], [activeLine, overlay, pick]);

  function show() {
    const current = getOwn() ?? own;
    setOwn(current);
    setDraft(current?.report ?? empty);
    setEditing(!current);
    setOpen(true);
    setPick(null);
    setError("");
    dialog.current?.showModal();
  }

  function picked(lat: number, lon: number, mode: string) {
    if (!editing || !pick || mode !== "INTAKE-" + pick) return;
    const point: IntakePoint = [lon, lat];
    setDraft(row => ({ ...row, line: pick === "A" ? [point, ...row.line.slice(1)] : pick === "B" ?
      row.line.length === 1 ? [row.line[0], point] : [...row.line.slice(0, -1), point]
      : [...row.line.slice(0, -1), point, row.line.at(-1)!] }));
    setPick(null);
  }

  function editStop(side: "a" | "b", patch: Partial<ClosureStop>) {
    setDraft(prev => ({ ...prev, ...(side === "a" ?
      { kmA: patch.km ?? prev.kmA, areaA: patch.area ?? prev.areaA, landmarkA: patch.landmark ?? prev.landmarkA } :
      { kmB: patch.km ?? prev.kmB, areaB: patch.area ?? prev.areaB, landmarkB: patch.landmark ?? prev.landmarkB }) }));
  }

  async function previewPhoto(side: "a" | "b", file: File) {
    if (!photoPreviewOnly || photoLock.current || lock.current) return;
    if (!["image/jpeg", "image/png", "image/webp"].includes(file.type) || file.size < 1 || file.size > 512 * 1024) {
      setError("ชุดทดสอบรับเฉพาะ JPEG, PNG หรือ WebP ไม่เกิน 512 KB ต่อจุด");
      return;
    }
    photoLock.current = true;
    setReadingPhoto(true);
    setError("");
    try {
      const { dataUrl } = await compressImageToAdaptiveBase64(file, 96 * 1024);
      setPhotos(prev => ({ ...prev, [side]: dataUrl }));
    } catch { setError("เปิดรูปทดสอบไม่สำเร็จ"); }
    finally { photoLock.current = false; setReadingPhoto(false); }
  }

  async function send(event?: FormEvent, visibility?: "delete" | "restore") {
    event?.preventDefault();
    if (lock.current || photoLock.current || (visibility && !own)) return;
    const report = visibility ? null : readClosureIntake(draft);
    if (!visibility && (!report || pick)) {
      setError("ตรวจเลขทางหลวง หลัก กม. รายละเอียด และปักหมุด A/B ให้ครบ");
      return;
    }
    const baseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    if (!baseUrl) {
      setError("ระบบรับข้อมูลยังไม่เปิดใช้งาน");
      return;
    }
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const capability = own?.capability || (newCapability.current ||= Array.from(
        crypto.getRandomValues(new Uint8Array(32)), b => b.toString(16).padStart(2, "0")).join(""));
      const operation = visibility ?? (own ? "update" : "create");
      const revision = own?.revision ?? 0;
      const response = await fetch(new URL("/functions/v1/hdms-closure-intake", baseUrl), {
        method: "POST", headers: { "Content-Type": "application/json" }, cache: "no-store", credentials: "omit",
        signal: AbortSignal.timeout(12_000),
        body: JSON.stringify({ operation, capability, revision, ...(report ? { report } : {}) }),
      });
      if (response.status !== 204) {
        setError(response.status === 429 ? "ขณะนี้รับข้อมูลเต็ม กรุณาลองภายหลัง" :
          response.status === 409 ? "ข้อมูลนี้เปลี่ยนไปแล้ว กรุณาเปิดแบบฟอร์มใหม่ในเบราว์เซอร์เดิม" :
          "ส่งข้อมูลไม่สำเร็จ กรุณาลองอีกครั้ง");
        return;
      }
      const current: OwnReport | null = report ? { capability, revision: revision + 1, report, hidden: false } :
        own ? { ...own, revision: revision + 1, hidden: visibility === "delete" } : null;
      setOwn(current);
      setDraft(current?.report ?? empty);
      setEditing(!current);
      newCapability.current = "";
      try {
        if (current) localStorage.setItem(key, JSON.stringify(current));
        else localStorage.removeItem(key);
      } catch { /* Keep own access for this active browser session. */ }
    } catch { setError("ส่งข้อมูลไม่สำเร็จ กรุณาลองอีกครั้ง"); }
    finally { lock.current = false; setBusy(false); }
  }

  return <>
    <button type="button" className={button} onClick={show}>แจ้งปิดการจราจร</button>
    <dialog ref={dialog} aria-labelledby="closure-intake-heading"
      className="m-auto max-h-[90dvh] w-[min(94vw,42rem)] overflow-y-auto rounded-xl border border-surface bg-surface-panel p-4 text-current backdrop:bg-black/60"
      onCancel={event => { if (lock.current) event.preventDefault(); }}
      onClose={() => { setOpen(false); setPick(null); }}>
      {open && <form onSubmit={e => void send(e)} className="grid gap-3">
        <div className="flex items-center justify-between gap-2">
          <h2 id="closure-intake-heading" className="font-bold">แจ้งปิดการจราจร</h2>
          <button type="button" className={button} disabled={busy} onClick={() => dialog.current?.close()}>ปิด</button>
        </div>
        {editing && <fieldset disabled={busy || readingPhoto} className="grid gap-2">
          <label>หมายเลขทางหลวง <input required inputMode="numeric" maxLength={5} pattern="[0-9]{1,5}" value={draft.highway}
            onChange={e => setDraft({ ...draft, highway: e.target.value })} className={field} /></label>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={button} aria-pressed={pick === "A"} onClick={() => setPick("A")}>ปักจุด A</button>
            <button type="button" className={button} disabled={!activeLine.length} aria-pressed={pick === "B"} onClick={() => setPick("B")}>ปักจุด B</button>
            <button type="button" className={button} disabled={activeLine.length < 2 || activeLine.length >= 12}
              aria-pressed={pick === "V"} onClick={() => setPick("V")}>เพิ่มจุดตามแนวถนน</button>
          </div>
        </fieldset>}
        {pick && <span role="status">{pick === "V" ? "แตะแผนที่เพื่อเพิ่มจุดตามแนวถนน" : "แตะแผนที่เพื่อปักจุด " + pick}</span>}
        <div className="relative h-64 overflow-hidden rounded-xl" data-testid="closure-intake-map">
          <Map systemData={mapData} selectedFloodId="" onSelectFlood={quiet}
            adminPickMode={pick ? "INTAKE-" + pick : null} onCoordinatePicked={picked}
            focusCoordinates={pick || activeLine.length ? null : center} fitPreviewCoordinates={overlay?.line}
            publishedClosureOverlay={overlay} draftPickMarkers={firstPin} />
        </div>
        {editing && <>
          <ClosureStopFields stops={{
            a: { position: activeLine[0] ?? null, km: draft.kmA, area: draft.areaA, landmark: draft.landmarkA, photo: photos.a },
            b: { position: activeLine.length >= 2 ? activeLine.at(-1)! : null, km: draft.kmB, area: draft.areaB, landmark: draft.landmarkB, photo: photos.b },
          }} field={field} button={button} locked={busy || readingPhoto} onChange={editStop}
            onPhoto={photoPreviewOnly ? (side,file) => void previewPhoto(side,file) : undefined}
            onRemovePhoto={side => setPhotos(prev => ({ ...prev, [side]: "" }))}
            photoHint={photoPreviewOnly ? "ดูรูปสมมุติในเบราว์เซอร์นี้เท่านั้น ไม่บันทึกหรือส่งรูป" : "การส่งรูปยังไม่เปิดสำหรับแบบฟอร์มนี้"}/>
          <ClosureDetailsFields begins={draft.begins} ends={draft.ends} reason={draft.detail} note={draft.note}
            field={field} locked={busy || readingPhoto} onChange={(name,value) => setDraft(prev => ({
              ...prev, [name === "reason" ? "detail" : name]: value,
            }))}/>
        </>}
        <p className="text-xs">แนวที่แจ้ง ยังไม่ยืนยัน ไม่แสดงบนแผนที่ประชาชน</p>
        {error && <p role="alert">{error}</p>}
        {editing ?
          <div className="flex gap-2">
            <button type="submit" className={button} disabled={busy || readingPhoto}>{busy ? "กำลังส่ง" : "บันทึก"}</button>
            {own && <button type="button" className={button} disabled={busy}
              onClick={() => { setDraft(own.report); setPick(null); setEditing(false); setError(""); }}>ยกเลิก</button>}
          </div> : <>
            <p role="status">{own?.hidden ? "ซ่อนข้อมูลแล้ว" : "ส่งข้อมูลแล้ว"}</p>
            <div className="flex gap-2">
              {own?.hidden ? <button type="button" className={button} disabled={busy}
                onClick={() => void send(undefined, "restore")}>คืนข้อมูล</button> : <>
                <button type="button" className={button} disabled={busy} onClick={() => { setEditing(true); setError(""); }}>แก้ไข</button>
                <button type="button" className={button} disabled={busy} onClick={() => void send(undefined, "delete")}>ลบ</button>
              </>}
            </div>
          </>}
      </form>}
    </dialog>
  </>;
}
