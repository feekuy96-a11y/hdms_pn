"use client";

import { createContext, useContext, useId, useRef, useState, type ReactNode } from "react";
import type { ClosureImportReply, PrivateClosureImportTransport } from "@/lib/private-closure-admin-adapter";

const OwnerTransport = createContext<PrivateClosureImportTransport | null>(null);

// For a verified owner host only. The static Admin never wraps itself in this provider.
export function PrivateClosureImportProvider({transport,children}: {transport:PrivateClosureImportTransport;children:ReactNode}) {
  return <OwnerTransport.Provider value={transport}>{children}</OwnerTransport.Provider>;
}
const button="min-h-11 rounded-lg border border-[var(--border-subtle)] px-3 text-sm font-semibold focus-visible:ring-2 focus-visible:ring-[var(--focus-ring)] disabled:opacity-60";

export function PrivateClosureImportActions(props:{eventId:string;draftJson:string|null;disabled:boolean}) {
  const transport=useContext(OwnerTransport);
  return transport ? <TrustedClosureImportActions {...props} transport={transport}/> : null;
}

function TrustedClosureImportActions({eventId,draftJson,disabled,transport}: {
  eventId:string;draftJson:string|null;disabled:boolean;transport:PrivateClosureImportTransport;
}) {
  const headlineId=useId();
  const [typed,setTyped]=useState("");
  const [status,setStatus]=useState("");
  const [busy,setBusy]=useState(false);
  const [review,setReview]=useState<{draftJson:string;token:string;expiresAt:number;transport:PrivateClosureImportTransport}|null>(null);
  const pending=useRef(false);
  const ready=Boolean(review && review.draftJson===draftJson && review.transport===transport);
  function setResult(res: ClosureImportReply) {
    if (res.eventId!==eventId) {setStatus("ตรวจสิทธิ์หรือผลรายการไม่ได้");return;}
    switch(res.status){
      case "inserted":setStatus(res.receipt ? "บันทึกข้อมูลภายในแล้ว ไม่ได้เผยแพร่ประกาศ" : "ยังยืนยันผลการบันทึกไม่ได้ กรุณาตรวจสถานะก่อนลองใหม่");break;
      case "exists":setStatus("เหตุการณ์นี้มีข้อมูลปิดการจราจรภายในแล้ว ระบบจะไม่เขียนทับ");break;
      case "missing":setStatus("ไม่พบเหตุการณ์ที่ยืนยันแล้ว");break;
      case "expired":setStatus("การตรวจร่างหมดเวลา กรุณาตรวจใหม่");break;
      case "rejected":setStatus("ร่างไม่ผ่านการตรวจ กรุณาตรวจหลัก กม. และแนวถนน");break;
      case "unknown":setStatus("ยังยืนยันผลการบันทึกไม่ได้ กรุณาตรวจสถานะก่อนลองใหม่");break;
      default:setStatus("ยังเปิดใช้งานการนำเข้าสำหรับรายการนี้ไม่ได้");
    }
  }
  async function prepare() {
    if (!draftJson || disabled || pending.current) return;
    pending.current=true;setBusy(true);setReview(null);setTyped("");setStatus("กำลังตรวจร่างกับระบบภายใน");
    try {
      const found=await transport.lookup(eventId);
      if (found.status!=="available" || found.eventId!==eventId) {setResult(found);return;}
      const res=await transport.validate({eventId,draftJson});
      if (res.eventId!==eventId || res.status!=="ready" || !res.token ||
          !res.expiresAt || !Number.isSafeInteger(res.expiresAt) || res.expiresAt<=Date.now()) {setResult(res);return;}
      setReview({draftJson,token:res.token,expiresAt:res.expiresAt,transport});setStatus("ตรวจร่างผ่าน ยังไม่ได้บันทึก");
    } catch {setStatus("ตรวจร่างกับระบบภายในไม่สำเร็จ");}
    finally {pending.current=false;setBusy(false);}
  }
  async function commit(){
    if (!ready || !review || typed!==eventId || disabled || pending.current) return;
    setReview(null);setTyped("");
    if (review.expiresAt<=Date.now()) {setStatus("การตรวจร่างหมดเวลา กรุณาตรวจใหม่");return;}
    pending.current=true;setBusy(true);setStatus("กำลังบันทึกข้อมูลภายใน");
    try {setResult(await transport.commit({eventId,token:review.token}));}
    catch {setStatus("ยังยืนยันผลการบันทึกไม่ได้ กรุณาตรวจสถานะก่อนลองใหม่");}
    finally {pending.current=false;setBusy(false);}
  }
  return <section aria-labelledby={headlineId} className="grid gap-2 rounded-lg border border-[var(--border-subtle)] p-3">
    <h5 id={headlineId} className="text-sm font-bold">นำเข้าข้อมูลปิดการจราจรภายใน</h5>
    <p className="text-xs text-[var(--text-secondary)]">นำเข้าเฉพาะเหตุการณ์นี้ ไม่เขียนทับและไม่เผยแพร่ประกาศ</p>
    {!draftJson&&<p className="text-xs">บันทึกร่างและยืนยันแนวถนน A–B ก่อนตรวจร่าง</p>}
    <button type="button" className={button+" justify-self-start"} disabled={!draftJson||disabled||busy} onClick={()=>void prepare()}>ตรวจร่างก่อนนำเข้า</button>
    {ready&&<div className="grid gap-2">
      <label className="text-sm">พิมพ์รหัสเหตุการณ์ <code>{eventId}</code> เพื่อยืนยัน
        <input className={button+" mt-1 w-full text-left"} value={typed} onChange={e=>setTyped(e.target.value)} maxLength={128}/>
      </label>
      <button type="button" className={button+" justify-self-start"} disabled={typed!==eventId||disabled||busy} onClick={()=>void commit()}>ยืนยันนำเข้าข้อมูลภายใน</button>
    </div>}
    {status&&<p role="status" className="text-sm">{review&&!ready ? "ร่างมีการเปลี่ยนแปลง กรุณาตรวจใหม่" : status}</p>}
  </section>;
}
