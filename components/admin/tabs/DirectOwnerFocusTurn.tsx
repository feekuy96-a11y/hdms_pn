"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { createClient } from "@/lib/supabase/client";

type Scope={routeId:string;direction:"FORWARD"|"REVERSE"};
type Step={publicStepId:string;number:number;instruction:string;maneuver:string};
type Preview={status:"ready";scope:Scope;steps:Step[];publicRevision:string;boundStaffFingerprint:string;
  expectedDraftVersion:number;expectedReceiptVersion:number};
const enabled=process.env.NEXT_PUBLIC_HDMS_DIRECT_FOCUS_OWNER==="1";

export function DirectOwnerFocusTurn({routeId,direction}:{routeId:string;direction:"FORWARD"|"REVERSE"}) {
  if(!enabled)return null;
  return <ScopedControl key={routeId+":"+direction} routeId={routeId} direction={direction}/>;
}
async function send(body:unknown,signal?:AbortSignal):Promise<Preview|{status:string}> {
  const origin=new URL(process.env.NEXT_PUBLIC_SUPABASE_URL??"");
  if(origin.protocol!=="https:"||origin.origin!==process.env.NEXT_PUBLIC_SUPABASE_URL?.replace(/\/$/,""))
    return {status:"unavailable"};
  const {data:{session}}=await createClient().auth.getSession();
  if(signal?.aborted||!session?.access_token)return {status:"denied"};
  const response=await fetch(new URL("/functions/v1/hdms-owner-focus-turns",origin),
    {method:"POST",credentials:"omit",redirect:"error",cache:"no-store",signal,
      headers:{"Content-Type":"application/json",Authorization:`Bearer ${session.access_token}`},
      body:JSON.stringify(body)});
  if(!/\bno-store\b/i.test(response.headers.get("Cache-Control")??""))return {status:"unavailable"};
  return response.json();
}
function ScopedControl({routeId,direction}:Scope) {
  const [loaded,setLoaded]=useState<Preview|null>(null);
  const [step,setStep]=useState("");
  const [lat,setLat]=useState("");
  const [lon,setLon]=useState("");
  const [busy,setBusy]=useState(false);
  const saving=useRef(false);
  const [message,setMessage]=useState("");
  const [reload,setReload]=useState(0);
  useEffect(()=>{
    const control=new AbortController();
    void send({action:"PREVIEW",scope:{routeId,direction}},control.signal).then(result=>{
      if(control.signal.aborted)return;
      if(result.status!=="ready"||!("scope" in result)||result.scope.routeId!==routeId||
          result.scope.direction!==direction||!Array.isArray(result.steps)){setLoaded(null);return;}
      setLoaded(result);
    }).catch(()=>{if(!control.signal.aborted)setLoaded(null);});
    return ()=>control.abort();
  },[routeId,direction,reload]);
  // An unauthorized or unconfigured owner action never produces a control.
  if(!loaded)return null;
  const current=loaded.steps.find(p=>p.publicStepId===step);
  const x=Number(lon),y=Number(lat);
  const valid=current&&lat.trim()&&lon.trim()&&Number.isFinite(x)&&Number.isFinite(y)&&
    Math.abs(x)<=180&&Math.abs(y)<=85&&(x!==0||y!==0);
  async function save(event:FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if(!loaded||!current||!valid||saving.current)return;
    saving.current=true;setBusy(true);setMessage("");
    try{
      const result=await send({action:"SAVE",command:{routeId,direction,publicStepId:current.publicStepId,
        maneuver:current.maneuver,coordinate:[x,y],publicRevision:loaded.publicRevision,
        boundStaffFingerprint:loaded.boundStaffFingerprint,expectedDraftVersion:loaded.expectedDraftVersion,
        expectedReceiptVersion:loaded.expectedReceiptVersion}});
      if(result.status==="published"){
        setMessage("บันทึกและเผยแพร่จุดนี้แล้ว");setStep("");setLat("");setLon("");setReload(n=>n+1);
      }else if(result.status==="conflict"||result.status==="reopen"){
        setStep("");setReload(n=>n+1);setMessage("เปิดข้อมูลล่าสุดก่อนบันทึกอีกครั้ง");
      }else setMessage("ยังบันทึกไม่ได้ ให้ตรวจพิกัดจริงและสิทธิ์ในทิศนี้");
    }catch{setStep("");setReload(n=>n+1);setMessage("ยังไม่ทราบผลการบันทึก กรุณาเปิดข้อมูลล่าสุด");}
    finally{saving.current=false;setBusy(false);}
  }
  return <details className="hdms-map-surface max-w-[min(20rem,calc(100vw-2rem))] rounded border p-2 shadow">
    <summary className="min-h-11 cursor-pointer p-2">บันทึกจุดเลี้ยวหรือกลับรถ · {direction==="FORWARD"?"A → B":"B → A"}</summary>
    <form onSubmit={event=>void save(event)} className="space-y-2">
      <label className="block">คำแนะนำปัจจุบัน
        <select className="block min-h-11 max-w-full rounded border px-2" value={step} required
          disabled={busy} onChange={e=>setStep(e.currentTarget.value)}>
          <option value="">เลือกจุดที่จะยืนยัน</option>
          {loaded.steps.map(p=><option key={p.publicStepId} value={p.publicStepId}>{p.number}. {p.instruction}</option>)}
        </select>
      </label>
      <label className="block">ละติจูด<input className="block min-h-11 rounded border px-2" type="number" inputMode="decimal"
        step="any" min="-85" max="85" required disabled={busy} value={lat} onChange={e=>setLat(e.currentTarget.value)}/></label>
      <label className="block">ลองจิจูด<input className="block min-h-11 rounded border px-2" type="number" inputMode="decimal"
        step="any" min="-180" max="180" required disabled={busy} value={lon} onChange={e=>setLon(e.currentTarget.value)}/></label>
      <button type="submit" disabled={!valid||busy} className="min-h-11 rounded border px-3">บันทึก</button>
      <p role="status">{message||"บันทึกเพื่อยืนยันและเผยแพร่เฉพาะจุดนี้"}</p>
    </form>
  </details>;
}
