"use client";

import { useEffect, useRef, useState } from "react";
import { previewRoadnetCsv } from "@/tools/roadnet-registry/roadnet-csv.mjs";

type Scope = { bearer: string; pieceId: string; kind: "pavement" | "row" };
type Section = { districtCode: string; roadNo: string; csNo: string; startMm: number; endMm: number };
type Values = Record<string, string | number | null>;
type Change = { startMm: number; endMm: number; before: Values | null; after: Values };
type Row = { startMm: number; endMm: number; data: Values };
type Payload = { status: string; scope?: { section: Section }; revision?: number; rows?: Row[]; changes?: Change[]; unchanged?: number; changed?: number };
const max = 8 * 1024 * 1024;
const token = /^rni1_[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$/;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const names = { pavement: "บัญชีลักษณะผิวทาง", row: "บัญชีเขตทาง" };
const rootUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "";
const endpoint = rootUrl.replace(/\/$/, "") + "/functions/v1/hdms-roadnet-ledger";
const labels: Record<string, string> = {
  totalWidthMm:"กว้างรวม (มม.)",leftWidthMm:"กว้างซ้าย (มม.)",rightWidthMm:"กว้างขวา (มม.)",evidence:"หลักฐาน",
  laneTotal:"จำนวนช่องรวม",laneLeft:"ช่องซ้าย",laneRight:"ช่องขวา",lengthM:"ระยะทาง (ม.)",twoLaneLengthM:"ระยะเทียบสองช่อง (ม.)",
  medianType:"ชนิดเกาะกลาง",medianWidthMm:"กว้างเกาะกลาง (มม.)",surface:"ชนิดผิว",roadType:"ประเภททาง",roadCharacter:"ลักษณะทาง",
  subdistrict:"ตำบล",district:"อำเภอ",province:"จังหวัด",eq:"Eq",mission:"ภารกิจ",remark:"หมายเหตุ",status:"สถานะ",
};
const errors: Record<string, string> = {
  denied:"สิทธิ์หมดอายุหรือไม่ตรงกับบัญชี กรุณาเปิดลิงก์ที่ถูกต้อง",
  invalid:"ไฟล์หรือข้อมูลไม่ถูกต้อง",review_required:"ไฟล์มีข้อที่ต้องแก้ก่อนส่งเทียบ",stale:"บัญชีมีการเปลี่ยนแปลง กรุณาตรวจรายการใหม่ก่อนยืนยัน",
  ambiguous:"ช่วง กม. เดียวกันมีหลายแถว ยังระบุรายการที่จะปรับไม่ได้",limit:"รายการเกินจำนวนที่รองรับ",
  unavailable:"ระบบยังไม่ตอบสนอง กรุณาลองใหม่",
};
const fmt = (mm: number) => {
  const metres = (mm % 1_000_000) / 1_000;
  const [whole, fraction] = String(metres).split(".");
  return Math.floor(mm / 1_000_000) + "+" + whole.padStart(3, "0") + (fraction ? "." + fraction : "");
};

function endpointAllowed() {
  try {
    if (process.env.NEXT_PUBLIC_HDMS_ROADNET_LEDGER_ENABLED !== "1" || !publishableKey) return false;
    const url = new URL(endpoint);
    return url.protocol === "https:" && /^[a-z]{20}\.supabase\.co$/.test(url.hostname)
      && url.pathname === "/functions/v1/hdms-roadnet-ledger" && !url.port && !url.username && !url.password && !url.search && !url.hash;
  } catch { return false; }
}

async function call(scope: Scope, action: "stage" | "open" | "review" | "confirm", op?: string, revision?: number, file?: File): Promise<Payload> {
  const headers: Record<string, string> = {
    authorization: "Bearer " + scope.bearer,
    apikey: publishableKey,
    "x-roadnet-piece": scope.pieceId,
    "x-roadnet-kind": scope.kind,
  };
  if (action === "stage") headers["content-type"] = "text/csv";
  else headers["x-roadnet-action"] = action;
  if (op) headers["x-roadnet-operation"] = op;
  if (revision !== undefined) headers["x-roadnet-revision"] = String(revision);
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), 15_000);
  try {
    const result = await fetch(endpoint, {
      method:"POST", headers, body:action === "stage" ? file : undefined, cache:"no-store",
      credentials:"omit", redirect:"error", referrerPolicy:"no-referrer", signal:controller.signal,
    });
    return await result.json() as Payload;
  } catch { return { status:"unavailable" }; }
  finally { window.clearTimeout(timer); }
}

function details(data: Values) {
  return Object.entries(data).filter(([,v]) => v !== null && v !== "")
    .map(([key,value]) => (labels[key] ?? key) + " " + value).join(" · ");
}

export default function RoadnetLedger() {
  const [scope,setScope] = useState<Scope | null>(null);
  const [account,setAccount] = useState<Payload | null>(null);
  const [review,setReview] = useState<Payload | null>(null);
  const [notice,setNotice] = useState("");
  const [busy,setBusy] = useState(false);
  const active = useRef(false);
  const [file,setFile] = useState<File | null>(null);
  const op = useRef<string | undefined>(undefined);

  useEffect(() => {
    const fragment = new URLSearchParams(window.location.hash.slice(1));
    if (!fragment.has("roadnet-invite")) return;
    const bearer = fragment.get("roadnet-invite") ?? "";
    const pieceId = fragment.get("piece") ?? "";
    const kind = fragment.get("kind");
    window.history.replaceState(window.history.state, "", window.location.pathname + window.location.search);
    if (!endpointAllowed() || !token.test(bearer) || !uuid.test(pieceId) || (kind !== "row" && kind !== "pavement")) {
      setNotice("ลิงก์นำเข้าไม่พร้อมใช้งาน");
      return;
    }
    setScope({ bearer,pieceId,kind });
  }, []);

  if (!scope && !notice) return null;
  const section = account?.scope?.section;
  const current = scope;

  async function run(action:"open"|"review"|"confirm") {
    if (!current || active.current) return;
    active.current=true;
    setBusy(true);
    setNotice("");
    try {
      if (action === "open") {
        const opened=await call(current,"open");
        if (opened.status !== "open") { setNotice(errors[opened.status] ?? errors.unavailable); return; }
        setAccount(opened);
        return;
      }
      if (!file || !section || !op.current) return;
      if (action === "review") {
        setReview(null);
        if (file.size===0 || file.size>max) { setNotice(errors.invalid); return; }
        const preview=previewRoadnetCsv(current.kind,new Uint8Array(await file.arrayBuffer()),section);
        if (!preview.valid || preview.issues.length>0 || preview.rows.length>500) { setNotice(errors.review_required); return; }
        const staged=await call(current,"stage",op.current,undefined,file);
        if (!["staged","replayed"].includes(staged.status)) { setNotice(errors[staged.status] ?? errors.unavailable); return; }
        const checked=await call(current,"review",op.current);
        if (checked.status !== "review") { setNotice(errors[checked.status] ?? errors.unavailable); return; }
        setReview(checked);
        return;
      }
      if (review?.revision === undefined) return;
      const saved=await call(current,"confirm",op.current,review.revision);
      if (saved.status !== "saved") {
        if (saved.status==="stale") setReview(null);
        setNotice(errors[saved.status] ?? errors.unavailable);
        return;
      }
      setReview(null);
      const opened=await call(current,"open");
      if (opened.status !== "open" || opened.revision === undefined || saved.revision === undefined || opened.revision<saved.revision) {
        setNotice("บัญชียืนยันการบันทึกแล้ว แต่เปิดอ่านผลยังไม่สำเร็จ กรุณากดเปิดบัญชีอีกครั้ง");
        return;
      }
      setAccount(opened);
      setNotice("บันทึกและเปิดดูแล้ว: เปลี่ยน " + (saved.changed ?? 0) + " รายการ");
    } catch {
      setNotice(errors.unavailable);
    } finally {
      active.current=false;
      setBusy(false);
    }
  }

  return <main className="mx-auto grid max-w-3xl gap-3 rounded-lg border border-slate-500 p-4" aria-label="นำเข้า Roadnet แบบส่วนตัว">
    <h2 className="font-semibold">{current ? names[current.kind] : "นำเข้า Roadnet แบบส่วนตัว"}</h2>
    {notice && <p role="status">{notice}</p>}
    {current && <button type="button" disabled={busy} onClick={()=>void run("open")}>เปิดบัญชีที่บันทึกไว้</button>}
    {section && <>
      <p>แขวง {section.districtCode} · ทล.{section.roadNo} · ตอน {section.csNo} · กม. {fmt(section.startMm)}–{fmt(section.endMm)}</p>
      <label>เลือกไฟล์ CSV <input type="file" accept=".csv,text/csv" disabled={busy} onChange={event=>{
        const selected=event.target.files?.[0] ?? null;
        setFile(selected); setReview(null); setNotice("");
        op.current=selected ? crypto.randomUUID() : undefined;
      }}/></label>
      <button type="button" disabled={busy || !file} onClick={()=>void run("review")}>ส่งเพื่อตรวจเทียบ (ยังไม่บันทึกเข้าบัญชี)</button>
      {review && <>
        <p>ไม่เปลี่ยน {review.unchanged ?? 0} รายการ · เพิ่มหรือเปลี่ยน {review.changes?.length ?? 0} รายการ</p>
        <ul>{review.changes?.map(change=><li key={change.startMm+":"+change.endMm}>
          กม. {fmt(change.startMm)}–{fmt(change.endMm)} | เดิม: {change.before ? details(change.before) : "ไม่มี"} | ใหม่: {details(change.after)}
        </li>)}</ul>
        <button type="button" disabled={busy} onClick={()=>void run("confirm")}>ยืนยันบันทึกเข้าบัญชี</button>
        <button type="button" disabled={busy} onClick={()=>{setReview(null);setNotice("ยกเลิกการยืนยัน ไม่เปลี่ยนข้อมูลในบัญชี");}}>ยกเลิกการยืนยัน</button>
      </>}
      <details><summary>รายการในบัญชี {account?.rows?.length ?? 0} รายการ</summary>
        <ul>{account?.rows?.map(row=><li key={row.startMm+":"+row.endMm}>กม. {fmt(row.startMm)}–{fmt(row.endMm)} · {details(row.data)}</li>)}</ul>
      </details>
    </>}
  </main>;
}
