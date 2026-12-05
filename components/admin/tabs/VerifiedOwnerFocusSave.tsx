"use client";

import { useEffect, useMemo, useState, type ComponentProps } from "react";
import { createClient } from "@/lib/supabase/client";
import { OwnerSaveFocusTurn } from "./OwnerSaveFocusTurn";

type Pick = NonNullable<ComponentProps<typeof OwnerSaveFocusTurn>["candidate"]>;
type Scope = { routeId:string; draftId:string; direction:"FORWARD"|"REVERSE" };
type Step = {publicStepId:string;staffStepId:string;maneuver:Pick["maneuver"];number:number;instruction:string};
type Ready = {status:"ready";scope:Scope;publicRevision:string;boundStaffFingerprint:string;
  expectedDraftVersion:number;expectedReceiptVersion:number;steps:Step[]};
type Rejected = {status:"conflict"|"denied"|"invalid"|"unavailable"|"reopen"};
type Save = Rejected|{status:"published"; draftVersion:number; receiptVersion:number};
type Command = Pick & {coordinate:readonly [number,number]};

function sameEndpoint(origin:string|undefined) {
  if(!origin)return null;
  try {
    const parsed=new URL(origin);
    const project=new URL(process.env.NEXT_PUBLIC_SUPABASE_URL??"");
    if (parsed.protocol!=="https:" || parsed.origin!==origin || project.origin!==origin) return null;
    return new URL("/functions/v1/hdms-owner-focus-turns",parsed);
  } catch {return null;}
}

export function VerifiedOwnerFocusSave({ enabled, ownerEdgeOrigin, scope, selectedPoint }: {
  enabled?:boolean; ownerEdgeOrigin?:string; scope:Scope; selectedPoint?:readonly [number,number];
}) {
  const endpoint=useMemo(()=>enabled===true ? sameEndpoint(ownerEdgeOrigin) : null,[enabled,ownerEdgeOrigin]);
  if (!endpoint) return null;
  return <OwnerScope key={JSON.stringify([endpoint.origin,scope.routeId,scope.draftId,scope.direction])}
    endpoint={endpoint} scope={scope} selectedPoint={selectedPoint}/>;
}

function OwnerScope({ endpoint, scope, selectedPoint }: {
  endpoint:URL; scope:Scope; selectedPoint?:readonly [number,number];
}) {
  const [loaded,setLoaded]=useState<Ready|Rejected|null>(null);
  const [picked,setPicked]=useState("");
  const [refresh,setRefresh]=useState(0);
  const {routeId,draftId,direction}=scope;
  const request=useMemo(()=>async (body:unknown,signal:AbortSignal)=>{
    const {data:{session}}=await createClient().auth.getSession();
    if (signal.aborted || !session?.access_token) return {status:"denied"} as const;
    const response=await fetch(endpoint,{method:"POST",credentials:"omit",cache:"no-store",redirect:"error",signal,
      headers:{"Content-Type":"application/json",Authorization:`Bearer ${session.access_token}`},
      body:JSON.stringify(body)});
    if (!/\bno-store\b/i.test(response.headers.get("Cache-Control")??"")) return {status:"unavailable"} as const;
    return await response.json() as Ready|Save;
  },[endpoint]);
  useEffect(()=>{
    const controller=new AbortController();
    void request({action:"PREVIEW",scope:{routeId,draftId,direction}},controller.signal).then(response=>{
      if(controller.signal.aborted)return;
      if(response.status==="ready"){
        if(response.scope.routeId!==routeId || response.scope.draftId!==draftId ||
            response.scope.direction!==direction || !Array.isArray(response.steps)) {
          setLoaded({status:"unavailable"}); return;
        }
        setLoaded(response);
      }else setLoaded({status:response.status==="published"?"unavailable":response.status});
    }).catch(()=>{if(!controller.signal.aborted)setLoaded({status:"unavailable"});});
    return ()=>controller.abort();
  },[request,routeId,draftId,direction,refresh]);

  if (!loaded)return <p role="status">กำลังตรวจจุดในทิศที่เลือก</p>;
  if (loaded.status!=="ready")return <p role="status">ยังเปิดจุดไม่ได้ กรุณาตรวจสิทธิ์หรือเปิดข้อมูลล่าสุด</p>;
  if (!loaded.steps.length)return <p role="status">ทิศนี้ยังไม่มีข้อเลี้ยวหรือกลับรถที่ตรงกับแนวปัจจุบัน</p>;
  const selected=loaded.steps.find(s=>s.publicStepId===picked);
  const candidate=selected?{
    routeId,draftId,direction,publicStepId:selected.publicStepId,staffStepId:selected.staffStepId,
    maneuver:selected.maneuver,publicRevision:loaded.publicRevision,boundStaffFingerprint:loaded.boundStaffFingerprint,
    expectedDraftVersion:loaded.expectedDraftVersion,expectedReceiptVersion:loaded.expectedReceiptVersion,
  }:undefined;
  return <section className="space-y-3" aria-label="จุดเลี้ยวของทิศที่เลือก">
    <label className="block">เลือกคำแนะนำในทิศ {direction==="FORWARD"?"A → B":"B → A"}
      <select className="block min-h-11 rounded border px-2" value={picked} onChange={e=>setPicked(e.currentTarget.value)}>
        <option value="">เลือกจุดเลี้ยวหรือจุดกลับรถ</option>
        {loaded.steps.map(s=><option key={s.publicStepId} value={s.publicStepId}>{s.number}. {s.instruction}</option>)}
      </select>
    </label>
    <OwnerSaveFocusTurn enabled candidate={candidate} explicitPoint={selectedPoint}
      request={async (command:Command,signal)=>{
        const result=await request({action:"SAVE",command},signal);
        return result.status==="ready"?{status:"unavailable"}:result;
      }}
      onPublished={()=>{setRefresh(n=>n+1);}}/>
  </section>;
}
