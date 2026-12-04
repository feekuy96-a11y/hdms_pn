"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";

const labels = {
  LEFT: "เลี้ยวซ้าย", RIGHT: "เลี้ยวขวา", BEAR_LEFT: "เบี่ยงซ้าย", BEAR_RIGHT: "เบี่ยงขวา",
  U_TURN: "กลับรถ", ROUNDABOUT: "วงเวียน",
} as const;
type Coordinate = readonly [longitude: number, latitude: number];
type Candidate = {
  routeId: string; draftId: string; direction: "FORWARD" | "REVERSE";
  publicStepId: string; staffStepId: string; maneuver: keyof typeof labels;
  publicRevision: string; boundStaffFingerprint: string;
  expectedDraftVersion: number; expectedReceiptVersion: number;
};
type SaveResult =
  | { status:"published"; draftVersion:number; receiptVersion:number }
  | { status:"conflict" | "denied" | "invalid" | "unavailable" | "reopen" };
type SaveRequest = (command:Candidate & {coordinate:Coordinate}, signal:AbortSignal)=>Promise<SaveResult>;

export function OwnerSaveFocusTurn({ enabled, candidate, explicitPoint, request, onPublished }: {
  enabled?:boolean; candidate?:Candidate; explicitPoint?:Coordinate;
  request?:SaveRequest; onPublished?:(versions:{draftVersion:number;receiptVersion:number})=>void;
}) {
  if (enabled!==true || !candidate || !request) return null;
  const scope=JSON.stringify([candidate.routeId,candidate.draftId,candidate.direction,
    candidate.publicStepId,candidate.staffStepId,candidate.maneuver,candidate.publicRevision,
    candidate.boundStaffFingerprint,candidate.expectedDraftVersion,candidate.expectedReceiptVersion,
    explicitPoint?.[0],explicitPoint?.[1]]);
  return <ScopeForm key={scope} candidate={candidate} explicitPoint={explicitPoint} request={request} onPublished={onPublished}/>;
}

function ScopeForm({ candidate, explicitPoint, request, onPublished }: {
  candidate:Candidate; explicitPoint?:Coordinate; request:SaveRequest;
  onPublished?:(versions:{draftVersion:number;receiptVersion:number})=>void;
}) {
  const [lon,setLon]=useState(explicitPoint?.[0]?.toString()??"");
  const [lat,setLat]=useState(explicitPoint?.[1]?.toString()??"");
  const [busy,setBusy]=useState(false);
  const [message,setMessage]=useState("");
  const [locked,setLocked]=useState(false);
  const flight=useRef<AbortController|null>(null);
  useEffect(()=>()=>flight.current?.abort(),[]);
  const longitude=Number(lon), latitude=Number(lat);
  const pointOK=!!lon.trim() && !!lat.trim() && Number.isFinite(longitude) && Number.isFinite(latitude) &&
    Math.abs(longitude)<=180 && Math.abs(latitude)<=85 && (longitude!==0 || latitude!==0);

  async function submit(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!pointOK || flight.current || locked) return;
    const controller=new AbortController(); flight.current=controller;
    setBusy(true); setMessage("");
    try {
      const result=await request({...candidate,coordinate:[longitude,latitude]},controller.signal);
      if (controller.signal.aborted) return;
      if (result.status==="published") {
        setLocked(true); setMessage("บันทึกและเผยแพร่จุดนี้แล้ว");
        onPublished?.({draftVersion:result.draftVersion,receiptVersion:result.receiptVersion});
      } else if (result.status==="reopen" || result.status==="conflict") {
        setLocked(true); setMessage("เปิดข้อมูลล่าสุดก่อนบันทึกอีกครั้ง");
      } else if (result.status==="invalid") {
        setMessage("พิกัดไม่ผ่านการตรวจ ให้เลือกจุดจริงบนเส้นทางทิศนี้");
      } else {
        setMessage("ยังบันทึกไม่ได้ กรุณาตรวจสิทธิ์หรือการเชื่อมต่อ");
      }
    } catch {
      if (!controller.signal.aborted) { setLocked(true); setMessage("ยังไม่ทราบผลการบันทึก ให้เปิดข้อมูลล่าสุดก่อนลองอีกครั้ง"); }
    } finally {
      if (flight.current===controller) flight.current=null;
      if (!controller.signal.aborted) setBusy(false);
    }
  }

  return <form aria-label="บันทึกจุดนำทาง" onSubmit={event=>void submit(event)} className="space-y-3">
    <p>{labels[candidate.maneuver]} · {candidate.direction==="FORWARD" ? "A → B" : "B → A"}</p>
    <p>กดบันทึกเพื่อยืนยันและเผยแพร่เฉพาะจุดนี้</p>
    <fieldset disabled={busy||locked} className="space-y-2">
      <label className="block">ละติจูด
        <input className="block min-h-11 rounded border px-2" inputMode="decimal"
          type="number" step="any" min="-85" max="85" required value={lat} onChange={e=>setLat(e.currentTarget.value)}/>
      </label>
      <label className="block">ลองจิจูด
        <input className="block min-h-11 rounded border px-2" inputMode="decimal"
          type="number" step="any" min="-180" max="180" required value={lon} onChange={e=>setLon(e.currentTarget.value)}/>
      </label>
      <button type="submit" disabled={!pointOK} className="min-h-11 rounded border px-3">บันทึก</button>
    </fieldset>
    <p role="status" aria-live="polite">{message}</p>
  </form>;
}
