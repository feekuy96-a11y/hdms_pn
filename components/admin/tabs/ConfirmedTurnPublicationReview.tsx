"use client";

import { useEffect, useRef, useState } from "react";

type Direction = "FORWARD" | "REVERSE";
type Scope = { routeId: string; direction: Direction; draftId: string };
export type ConfirmedTurnReviewPreview = {
  version: number; state: "NONE" | "REVIEWED" | "WITHDRAWN"; current: boolean;
  publicRevision: string | null; staffFingerprint: string | null;
  steps: { id: string; number: number; instruction: string; selectable: boolean; selected: boolean;
    coordinate: [number, number] | null }[];
};
export type ConfirmedTurnReviewCommand =
  | (Scope & { action:"PREVIEW" })
  | (Omit<Scope,"draftId"> & { action:"WITHDRAW"; expectedVersion:number })
  | (Scope & { action:"REVIEW"; expectedVersion:number; publicRevision:string; staffFingerprint:string; stepIds:string[] });
export type ConfirmedTurnReviewTransport =
  (command:ConfirmedTurnReviewCommand,signal:AbortSignal)=>Promise<ConfirmedTurnReviewPreview | {version:number;status:string} | null>;

export function ConfirmedTurnPublicationReview({ enabled, scope, request }: {
  enabled?:boolean; scope:Scope; request?:ConfirmedTurnReviewTransport;
}) {
  if(enabled!==true||!request)return null;
  return <ActiveReview key={JSON.stringify([scope.routeId,scope.direction,scope.draftId])} scope={scope} request={request}/>;
}

function ActiveReview({scope,request}:{scope:Scope;request:ConfirmedTurnReviewTransport}) {
  const [preview,setPreview]=useState<ConfirmedTurnReviewPreview|null>(null);
  const [selected,setSelected]=useState<string[]>([]);
  const [consent,setConsent]=useState(false);
  const [message,setMessage]=useState("");
  const [busy,setBusy]=useState(false);
  const current=useRef<AbortController|null>(null);
  useEffect(()=>()=>current.current?.abort(),[]);
  const validate=async()=>{
    if(current.current&&!current.current.signal.aborted)return;
    const controller=new AbortController();
    current.current=controller;setBusy(true);setConsent(false);
    try {
      const result=await request({action:"PREVIEW",...scope},controller.signal);
      if(controller.signal.aborted)return;
      if(!result||!("steps" in result))throw new Error("invalid_preview");
      setPreview(result);
      setSelected(result.steps.filter(step=>step.selectable&&step.selected).map(step=>step.id));
      setMessage(result.current?"เลือกข้อที่ต้องการเผยแพร่":"ข้อมูลปัจจุบันไม่พร้อมเผยแพร่");
    } catch {
      if(!controller.signal.aborted){setPreview(null);setSelected([]);setMessage("ตรวจคำแนะนำไม่สำเร็จ");}
    } finally {
      if(!controller.signal.aborted){current.current=null;setBusy(false);}
    }
  };
  const apply=async(action:"REVIEW"|"WITHDRAW")=>{
    if(!preview||!consent||current.current)return;
    const {routeId,direction}=scope;
    const keys=preview.steps.filter(step=>step.selectable&&selected.includes(step.id)).map(step=>step.id);
    if(action==="REVIEW"&&(!preview.current||!keys.length||!preview.publicRevision||!preview.staffFingerprint))return;
    if(action==="WITHDRAW"&&preview.state!=="REVIEWED")return;
    const command:ConfirmedTurnReviewCommand=action==="WITHDRAW"?
      {action,routeId,direction,expectedVersion:preview.version}:
      {action,...scope,expectedVersion:preview.version,publicRevision:preview.publicRevision!,staffFingerprint:preview.staffFingerprint!,stepIds:keys};
    const controller=new AbortController();
    current.current=controller;setBusy(true);setConsent(false);
    try {
      const result=await request(command,controller.signal);
      if(controller.signal.aborted)return;
      if(!result||!("status" in result)||result.status!==(action==="REVIEW"?"REVIEWED":"WITHDRAWN"))throw new Error("review_rejected");
      setPreview(null);setSelected([]);setMessage(action==="REVIEW"?"บันทึกการอนุมัติแล้ว":"ถอนการเผยแพร่แล้ว");
    } catch {
      if(!controller.signal.aborted){setPreview(null);setSelected([]);setMessage("ข้อมูลอาจเปลี่ยนหรือคำขอไม่สำเร็จ ตรวจคำแนะนำอีกครั้งก่อนลองใหม่");}
    } finally {
      if(!controller.signal.aborted){current.current=null;setBusy(false);}
    }
  };
  return <section aria-label="อนุมัติจุดเลี้ยว" className="grid gap-3 rounded-xl border p-3">
    <h3>จุดเลี้ยวที่ยืนยันแล้ว · {scope.direction==="FORWARD"?"A → B":"B → A"}</h3>
    <button type="button" className="min-h-11 rounded border px-2" onClick={()=>void validate()} disabled={busy}>ตรวจคำแนะนำล่าสุด</button>
    <p role="status">{message}</p>
    {preview&&<>
      <ul aria-label="คำแนะนำตามทิศที่เลือก" className="grid gap-1">
        {preview.steps.map(step=><li key={step.id}>
          <label className="flex min-h-11 items-center gap-2">
            <input type="checkbox" checked={selected.includes(step.id)} disabled={!step.selectable||busy}
              onChange={e=>{const checked=e.currentTarget.checked;setConsent(false);
                setSelected(value=>checked?[...value,step.id]:value.filter(id=>id!==step.id));}} />
            <span>{step.number}. {step.instruction} {step.selectable&&step.coordinate
              ? `(${step.coordinate[1].toFixed(6)}, ${step.coordinate[0].toFixed(6)})`:"· ไม่มีพิกัดที่ยืนยัน"}</span>
          </label>
        </li>)}
      </ul>
      <label className="flex min-h-11 items-center gap-2">
        <input type="checkbox" checked={consent} onChange={e=>setConsent(e.currentTarget.checked)} disabled={busy}/>
        ยืนยันว่าจะเปลี่ยนเฉพาะจุดเลี้ยวของทิศนี้
      </label>
      <div className="flex flex-wrap gap-2">
        <button type="button" className="min-h-11 rounded border px-3" disabled={busy||!consent||!preview.current||!selected.length}
          onClick={()=>void apply("REVIEW")}>เผยแพร่ข้อที่เลือก</button>
        {preview.state==="REVIEWED"&&<button type="button" className="min-h-11 rounded border px-3" disabled={busy||!consent}
          onClick={()=>void apply("WITHDRAW")}>ถอนการเผยแพร่ทิศนี้</button>}
      </div>
    </>}
  </section>;
}
