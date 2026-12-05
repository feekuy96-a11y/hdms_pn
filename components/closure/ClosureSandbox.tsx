"use client";

import { useEffect, useRef, useState, type FormEvent, type PointerEvent } from "react";
import { ClosureSandboxMap } from "./ClosureSandboxMap";
import { makeClosurePreview } from "./closure-sandbox-photo";
import { ClosureDetailsFields, ClosureStopFields } from "./ClosureStopFields";
import type { ClosureStop } from "@/lib/closure-local-record";

const field = "min-h-10 w-full rounded border border-slate-600 bg-slate-900 px-2 text-white";
const button = "min-h-10 rounded border border-slate-500 px-3 text-sm disabled:opacity-50";
const emptyStop = (): ClosureStop => ({ position: null, km: "", area: "", landmark: "", photo: "" });
type Draft = { label: string; a: ClosureStop; b: ClosureStop; begins: string; ends: string; reason: string; note: string };
type Row = Draft & { id: string; revision: number; hidden: boolean };
function resolvePhotos(rows: Row[], endpoint: string) {
  const resolver = (photo: unknown, side: "a" | "b") => {
    if (typeof photo !== "string" || !photo.startsWith("?media=1&photo=")) return "";
    const url = new URL(photo, endpoint);
    return url.searchParams.get("side") === side ? url.toString() : "";
  };
  return rows.map(row => ({ ...row, a: { ...row.a, photo: resolver(row.a.photo, "a") },
    b: { ...row.b, photo: resolver(row.b.photo, "b") } }));
}
const blank = (): Draft => ({ label: "", a: emptyStop(), b: emptyStop(), begins: "", ends: "", reason: "", note: "" });

export function ClosureSandbox({ endpoint, viewOnly = false }: { endpoint: string; viewOnly?: boolean }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [draft, setDraft] = useState<Draft>(blank);
  const [target, setTarget] = useState<{ id: string; revision: number }>({ id: "", revision: 0 });
  const [pick, setPick] = useState<"a" | "b" | null>(null);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [preparingPhoto, setPreparingPhoto] = useState(false);
  const writing = useRef(false);
  const readGeneration = useRef(0);

  useEffect(() => {
    const controller = new AbortController();
    let fetching = false;
    const refresh = () => {
      if (writing.current || fetching) return;
      fetching = true;
      const generation = ++readGeneration.current;
      void fetch(endpoint, { cache: "no-store", signal: controller.signal }).then(response => {
        if (!response.ok) throw Error("unavailable");
        return response.json() as Promise<Row[]>;
      }).then(rows => {
        if (generation === readGeneration.current) {
          setRows(resolvePhotos(rows, endpoint));
          setError(error => error === "โหลดข้อมูลไม่สำเร็จ" ? "" : error);
        }
      }).catch(() => {
        if (!controller.signal.aborted && generation === readGeneration.current) setError("โหลดข้อมูลไม่สำเร็จ");
      }).finally(() => { fetching = false; });
    };
    refresh();
    const timer = setInterval(refresh, 4000);
    return () => { clearInterval(timer); controller.abort(); };
  }, [endpoint]);

  function edit(row?: Row) {
    setOpen(true);
    setTarget({ id: row?.id ?? "", revision: row?.revision ?? 0 });
    setDraft(row ?? blank());
    setPick(null);
    setStatus("");
    setError("");
  }
  function point(event: PointerEvent<SVGSVGElement>) {
    if (!pick) return;
    const box = event.currentTarget.getBoundingClientRect();
    const position: [number, number] = [Math.round((event.clientX - box.left) / box.width * 100),
      Math.round((event.clientY - box.top) / box.height * 100)];
    setDraft(d => ({ ...d, [pick]: { ...d[pick], position } }));
    setPick(null);
  }
  async function attachPhoto(side: "a" | "b", file: File) {
    setPreparingPhoto(true);
    setError("");
    try {
      const photo = await makeClosurePreview(file);
      setDraft(d => ({ ...d, [side]: { ...d[side], photo } }));
    } catch {
      setError("เปิดรูปไม่ได้ กรุณาเลือก JPEG, PNG หรือ WebP ขนาดไม่เกิน 15 MB");
    } finally {
      setPreparingPhoto(false);
    }
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy || preparingPhoto || viewOnly) return;
    if (!draft.a.position || !draft.b.position || !draft.label.trim() || pick) {
      setError("กรอกชื่อรายการและปักจุด A/B ให้ครบ");
      return;
    }
    // A server URL in the form is a preview, not data to upload.
    const forWrite = (stop: ClosureStop) => ({ ...stop,
      photo: !stop.photo || stop.photo.startsWith("data:image/jpeg;base64,") ? stop.photo : undefined });
    await write("save", target, { ...draft, a: forWrite(draft.a), b: forWrite(draft.b) });
  }

  async function write(action: "save" | "delete" | "restore", target: { id: string; revision: number }, record?: Omit<Draft, "a" | "b"> & { a: Omit<ClosureStop, "photo"> & { photo?: string }; b: Omit<ClosureStop, "photo"> & { photo?: string } }) {
    if (busy || writing.current || preparingPhoto || viewOnly) return;
    writing.current = true;
    readGeneration.current++;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(endpoint, { method: "POST", headers: {"Content-Type": "application/json"},
        cache: "no-store", body: JSON.stringify({ action, ...target, draft: record }) });
      if (!response.ok) throw Error("write failed");
      const next = await response.json() as Row[];
      setRows(resolvePhotos(next, endpoint));
      setStatus(action === "save" ? "ส่งข้อมูลแล้ว" : "");
      setOpen(false);
      setPick(null);
    } catch { setError("บันทึกไม่สำเร็จ ข้อมูลอาจถูกเปลี่ยนจากอีกหน้าต่าง กรุณาลองใหม่"); }
    finally { writing.current = false; setBusy(false); }
  }
  const paths = open ? [{ ...draft, id: "draft" }] : rows.filter(row => !row.hidden);
  return <main className="mx-auto grid min-h-dvh max-w-4xl gap-4 bg-slate-950 p-4 text-white">
    <header className="flex flex-wrap items-center justify-between gap-2">
      <h1 className="text-xl font-bold">{viewOnly ? "แผนที่การปิดจราจร" : "บันทึกการปิดจราจร"}</h1>
      {!viewOnly && <a className={`${button} inline-flex items-center`} href="?workspace=test&view=map">ดูแผนที่ฝั่งแสดงผล</a>}
    </header>
    {error && <p role="alert">{error}</p>}
    {status && <p role="status">{status}</p>}
    {open && <div className="flex gap-2">
      <button className={button} type="button" aria-pressed={pick === "a"} onClick={() => setPick("a")}>ปักจุด A</button>
      <button className={button} type="button" aria-pressed={pick === "b"} onClick={() => setPick("b")}>ปักจุด B</button>
    </div>}
    <ClosureSandboxMap key={open ? "editing" : "list"} rows={paths} onPick={pick ? point : undefined}/>
    {!viewOnly && (open ? <form onSubmit={e => void save(e)} className="grid gap-3">
      <label>ชื่อรายการ <input className={field} required maxLength={80} value={draft.label}
        onChange={e => setDraft(d => ({...d, label:e.target.value}))}/></label>
      <ClosureStopFields stops={draft} field={field} button={button} locked={busy || preparingPhoto} crossOrigin="anonymous"
        onChange={(side, patch) => setDraft(d => ({ ...d, [side]: { ...d[side], ...patch } }))}
        onPhoto={(side, file) => void attachPhoto(side, file)}
        onRemovePhoto={side => setDraft(d => ({ ...d, [side]: { ...d[side], photo: "" } }))}
        hideExample/>
      <ClosureDetailsFields begins={draft.begins} ends={draft.ends} reason={draft.reason} note={draft.note}
        field={field} locked={busy} onChange={(name,value) => setDraft(d => ({ ...d, [name]:value }))}/>
      <div className="flex gap-2"><button className={button} disabled={busy || preparingPhoto}>บันทึก</button>
        <button type="button" className={button} disabled={busy || preparingPhoto} onClick={() => {setOpen(false);setPick(null);setError("");}}>ยกเลิก</button></div>
    </form> : <section aria-label="รายการ" className="grid gap-2">
      <button type="button" className={button} onClick={() => edit()}>แจ้งปิดการจราจร</button>
      {rows.map(row => <div key={row.id} className="flex items-center justify-between gap-2 rounded border border-slate-700 p-2">
        <span>{row.label}</span><div className="flex gap-2">
          {row.hidden ? <button className={button} type="button" disabled={busy} onClick={() => void write("restore",row)}>คืนข้อมูล</button> : <>
            <button className={button} type="button" disabled={busy} onClick={() => edit(row)}>แก้ไข</button>
            <button className={button} type="button" disabled={busy} onClick={() => void write("delete",row)}>ลบ</button>
          </>}
        </div>
      </div>)}
    </section>)}
  </main>;
}
