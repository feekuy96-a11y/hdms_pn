"use client";

import { useEffect, useState, type FormEvent, type PointerEvent } from "react";
import { ClosureDetailsFields, ClosureStopFields } from "./ClosureStopFields";
import type { ClosureStop } from "@/lib/closure-local-record";

const field = "min-h-10 w-full rounded border border-slate-600 bg-slate-900 px-2 text-white";
const button = "min-h-10 rounded border border-slate-500 px-3 text-sm disabled:opacity-50";
const emptyStop = (): ClosureStop => ({ position: null, km: "", area: "", landmark: "", photo: "" });
type Draft = { label: string; a: ClosureStop; b: ClosureStop; begins: string; ends: string; reason: string; note: string };
type Row = Draft & { id: string; revision: number; hidden: boolean };
const blank = (): Draft => ({ label: "", a: emptyStop(), b: emptyStop(), begins: "", ends: "", reason: "", note: "" });

export function ClosureSandbox({ endpoint }: { endpoint: string }) {
  const [rows, setRows] = useState<Row[]>([]);
  const [draft, setDraft] = useState<Draft>(blank);
  const [target, setTarget] = useState<{ id: string; revision: number }>({ id: "", revision: 0 });
  const [pick, setPick] = useState<"a" | "b" | null>(null);
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const refresh = () => void fetch(endpoint, { cache: "no-store" }).then(response => {
      if (!response.ok) throw Error("unavailable");
      return response.json() as Promise<Row[]>;
    }).then(setRows).catch(() => setError("เปิดชุดทดสอบผ่านเซิร์ฟเวอร์สำหรับชุดนี้เท่านั้น"));
    refresh();
    const timer = setInterval(refresh, 4000);
    return () => clearInterval(timer);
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
  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    if (!draft.a.position || !draft.b.position || !draft.label.trim() || pick) {
      setError("กรอกชื่อรายการและปักจุด A/B ให้ครบ");
      return;
    }
    await write("save", target, draft);
  }

  async function write(action: "save" | "delete" | "restore", target: { id: string; revision: number }, record?: Draft) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      const response = await fetch(endpoint, { method: "POST", headers: {"Content-Type": "application/json"},
        cache: "no-store", body: JSON.stringify({ action, ...target, draft: record }) });
      if (!response.ok) throw Error("write failed");
      const next = await response.json() as Row[];
      setRows(next);
      setStatus(action === "save" ? "ส่งข้อมูลแล้ว" : "");
      setOpen(false);
      setPick(null);
    } catch { setError("บันทึกไม่สำเร็จ ข้อมูลอาจถูกเปลี่ยนจากอีกหน้าต่าง กรุณาลองใหม่"); }
    finally { setBusy(false); }
  }
  const paths = open ? [{ ...draft, id: "draft" }] : rows.filter(row => !row.hidden);
  return <main className="mx-auto grid min-h-dvh max-w-4xl gap-4 bg-slate-950 p-4 text-white">
    <header><h1 className="text-xl font-bold">แจ้งปิดการจราจร</h1>
      <p className="text-sm text-slate-400">ทดสอบ</p></header>
    {error && <p role="alert">{error}</p>}
    {status && <p role="status">{status}</p>}
    {open && <div className="flex gap-2">
      <button className={button} type="button" aria-pressed={pick === "a"} onClick={() => setPick("a")}>ปักจุด A</button>
      <button className={button} type="button" aria-pressed={pick === "b"} onClick={() => setPick("b")}>ปักจุด B</button>
    </div>}
    <svg role="img" data-testid="closure-test-map" aria-label="แผนที่จำลองช่องว่าง" viewBox="0 0 100 100" preserveAspectRatio="none"
      onPointerDown={point} className="h-64 w-full touch-none rounded border border-slate-700 bg-slate-900">
      {paths.map(row => <g key={row.id}>
        {row.a.position && row.b.position && <line x1={row.a.position[0]} y1={row.a.position[1]} x2={row.b.position[0]}
          y2={row.b.position[1]} stroke="#c2410c" strokeWidth="4" vectorEffect="non-scaling-stroke"/>}
        {(["a","b"] as const).map(side => {
          const p = row[side].position;
          return p && <g key={side}><circle cx={p[0]} cy={p[1]} r="2" fill="#c2410c"/>
            <text x={p[0]+2} y={p[1]-2} fill="white" fontSize="4">{side.toUpperCase()}</text></g>;
        })}
      </g>)}
    </svg>
    {open ? <form onSubmit={e => void save(e)} className="grid gap-3">
      <label>ชื่อรายการทดสอบ <input className={field} required maxLength={80} value={draft.label}
        onChange={e => setDraft(d => ({...d, label:e.target.value}))}/></label>
      <ClosureStopFields stops={draft} field={field} button={button} locked={busy}
        onChange={(side, patch) => setDraft(d => ({ ...d, [side]: { ...d[side], ...patch } }))}
        hideExample/>
      <ClosureDetailsFields begins={draft.begins} ends={draft.ends} reason={draft.reason} note={draft.note}
        field={field} locked={busy} onChange={(name,value) => setDraft(d => ({ ...d, [name]:value }))}/>
      <div className="flex gap-2"><button className={button} disabled={busy}>บันทึก</button>
        <button type="button" className={button} disabled={busy} onClick={() => {setOpen(false);setPick(null);setError("");}}>ยกเลิก</button></div>
    </form> : <section aria-label="รายการทดสอบ" className="grid gap-2">
      <button type="button" className={button} onClick={() => edit()}>แจ้งปิดการจราจร</button>
      {rows.map(row => <div key={row.id} className="flex items-center justify-between gap-2 rounded border border-slate-700 p-2">
        <span>{row.label}</span><div className="flex gap-2">
          {row.hidden ? <button className={button} type="button" disabled={busy} onClick={() => void write("restore",row)}>คืนข้อมูล</button> : <>
            <button className={button} type="button" disabled={busy} onClick={() => edit(row)}>แก้ไข</button>
            <button className={button} type="button" disabled={busy} onClick={() => void write("delete",row)}>ลบ</button>
          </>}
        </div>
      </div>)}
    </section>}
  </main>;
}
