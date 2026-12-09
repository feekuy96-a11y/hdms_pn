"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";

import { createClient } from "@/lib/supabase/client";

type Scope = { routeId: string; direction: "FORWARD" | "REVERSE" };
type Point = [number, number];
type Ready = { status: "ready"; scope: Scope; stale: boolean; slotVersion: number; contextFingerprint: string;
  steps: { number: number; instruction: string }[];
  turns: {number: number; coordinate: Point}[] };
type Send = (body: unknown, signal?: AbortSignal) => Promise<{status:string} | Ready>;

async function sendPrivateFocus(body: unknown, signal?: AbortSignal) {
  const configured = process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/, "");
  if (!configured) return {status:"unavailable"};
  const origin = new URL(configured);
  if (origin.protocol !== "https:" || origin.origin !== configured) return {status:"unavailable"};
  const { data: { session } } = await createClient().auth.getSession();
  if (!session?.access_token || signal?.aborted) return {status:"denied"};
  const response = await fetch(new URL("/functions/v1/hdms-owner-private-focus", origin), {
    method: "POST", credentials: "omit", redirect: "error", cache: "no-store", signal,
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${session.access_token}` }, body: JSON.stringify(body)
  });
  return /\bno-store\b/i.test(response.headers.get("Cache-Control") ?? "") ? response.json() : {status:"unavailable"};
}

export function PrivateFocusCheckpoint(scope: Scope) {
  return <PrivateFocusCheckpointForm key={scope.routeId + ":" + scope.direction} {...scope} send={sendPrivateFocus}/>;
}
export function PrivateFocusCheckpointForm({routeId,direction,send}: Scope & {send: Send}) {
  const [data,setData] = useState<Ready | null>(null);
  const [number,setNumber] = useState("");
  const [lat,setLat] = useState("");
  const [lon,setLon] = useState("");
  const [saving,setSaving] = useState(false);
  const [message,setMessage] = useState("");
  const [reload,setReload] = useState(0);
  const pending = useRef(false);
  useEffect(() => {
    const control = new AbortController();
    void send({action:"PREVIEW",scope:{routeId,direction}},control.signal).then(result => {
      if (!control.signal.aborted) setData(result.status==="ready" && "scope" in result &&
        result.scope.routeId===routeId && result.scope.direction===direction ? result : null);
    }).catch(() => { if (!control.signal.aborted) setData(null); });
    return () => control.abort();
  },[routeId,direction,send,reload]);
  if (!data) return null;
  const x=Number(lon), y=Number(lat);
  const valid=!!(number && lat.trim() && lon.trim() && Number.isFinite(x) && Number.isFinite(y) &&
    Math.abs(x)<=180 && Math.abs(y)<=85 && (x!==0||y!==0));
  function select(next:string) {
    const point=data?.turns.find(turn => turn.number===Number(next))?.coordinate;
    setNumber(next); setLat(point ? String(point[1]) : ""); setLon(point ? String(point[0]) : "");
  }
  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!data || data.stale || !valid || pending.current) return;
    pending.current=true; setSaving(true); setMessage("");
    try {
      const result=await send({action:"SAVE",command:{scope:{routeId,direction},change:{
        number:Number(number),coordinate:[x,y],slotVersion:data.slotVersion,contextFingerprint:data.contextFingerprint
      }}});
      if (result.status==="saved") setMessage("บันทึกจุดนี้แล้ว");
      else if (result.status==="conflict") setMessage("ข้อมูลเปลี่ยน กรุณาเลือกจุดจากข้อมูลล่าสุด");
      else setMessage("บันทึกไม่ได้ กรุณาตรวจพิกัดและสิทธิ์ในทิศนี้");
      select(""); setReload(n=>n+1);
    } catch {
      setMessage("ยังไม่ทราบผล กรุณาเลือกจุดจากข้อมูลล่าสุด"); select(""); setReload(n=>n+1);
    } finally { pending.current=false; setSaving(false); }
  }
  return <details className="hdms-map-surface max-w-[min(20rem,calc(100vw-2rem))] rounded border p-2 shadow">
    <summary className="min-h-11 cursor-pointer p-2">บันทึกจุดเลี้ยวหรือกลับรถ · {direction==="FORWARD"?"A → B":"B → A"}</summary>
    <form className="space-y-2" onSubmit={event=>void save(event)}>
      <label className="block">คำแนะนำปัจจุบัน
        <select className="block min-h-11 max-w-full rounded border px-2" value={number} required disabled={saving||data.stale}
          onChange={e=>select(e.currentTarget.value)}>
          <option value="">เลือกจุด</option>
          {data.steps.map(p=><option key={p.number} value={p.number}>{p.number}. {p.instruction}</option>)}
        </select>
      </label>
      <label className="block">ละติจูด<input className="block min-h-11 rounded border px-2" type="number" inputMode="decimal"
        step="any" min="-85" max="85" required disabled={saving||data.stale} value={lat} onChange={e=>setLat(e.currentTarget.value)}/></label>
      <label className="block">ลองจิจูด<input className="block min-h-11 rounded border px-2" type="number" inputMode="decimal"
        step="any" min="-180" max="180" required disabled={saving||data.stale} value={lon} onChange={e=>setLon(e.currentTarget.value)}/></label>
      <button type="submit" disabled={!valid||saving||data.stale} className="min-h-11 rounded border px-3">บันทึกจุดนี้</button>
      <p role="status">{data.stale ? "ข้อมูลเส้นทางเปลี่ยน ยังไม่สามารถแก้จุดนี้ได้" : message || "บันทึกจุดสำหรับผู้ดูแล ไม่เผยแพร่"}</p>
    </form>
  </details>;
}
