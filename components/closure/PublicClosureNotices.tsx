"use client";

import { Construction, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import dynamic from "next/dynamic";
import type { SystemDataPayload } from "@/db/default-data";
import { fetchClosureNotices, type ClosureNotice } from "@/lib/public-closure-notices";
const Map = dynamic(() => import("@/components/map/LongdoGisMap").then(m => m.LongdoGisMap), { ssr: false });
const noSelection = () => {};

const dateFormat=new Intl.DateTimeFormat("th-TH",{dateStyle:"medium",timeStyle:"short",timeZone:"Asia/Bangkok"});
const directions={BOTH:"ปิดทั้งสองทิศทาง",A_TO_B:"ปิดจากต้นทางไปปลายทาง",B_TO_A:"ปิดจากปลายทางไปต้นทาง"} as const;
const action="min-h-11 rounded-lg border border-[var(--border-subtle)] px-3 text-sm font-semibold focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--focus-ring)]";

export function PublicClosureNotices({data}:{data:SystemDataPayload}) {
  const panel=useRef<HTMLDialogElement>(null);
  const trigger=useRef<HTMLButtonElement>(null);
  const [open,setOpen]=useState(false);
  const [loading,setLoading]=useState(false);
  const [unavailable,setUnavailable]=useState(false);
  const [rows,setRows]=useState<ClosureNotice[]>([]);
  const [selectedId,setSelectedId]=useState<string|null>(null);
  const [request,setRequest]=useState(0);
  const [clock,setClock]=useState(()=>Date.now());

  useEffect(()=>{
    if(open&&!panel.current?.open)panel.current?.showModal();
  },[open]);

  useEffect(()=>{
    let current:AbortController|undefined;
    let disposed=false;
    async function refresh(initial=false) {
      current?.abort();
      const controller=new AbortController();
      current=controller;
      const timeout=setTimeout(()=>controller.abort(),8000);
      if(initial)setLoading(true);
      try {
        const next=await fetchClosureNotices(controller.signal);
        if(disposed||current!==controller)return;
        setRows(next);setUnavailable(false);
      } catch {
        if(disposed||current!==controller)return;
        // Keep the last verified unexpired notices during a temporary outage.
        setUnavailable(true);
      } finally {
        clearTimeout(timeout);
        if(!disposed&&current===controller){
          setClock(Date.now());setLoading(false);
        }
      }
    }
    void refresh(true);
    const whenVisible=()=>{
      if(document.visibilityState!=="visible")return;
      setClock(Date.now());
      void refresh();
    };
    const interval=setInterval(whenVisible,30000);
    document.addEventListener("visibilitychange",whenVisible);
    return ()=>{
      disposed=true;
      clearInterval(interval);
      document.removeEventListener("visibilitychange",whenVisible);
      current?.abort();
    };
  },[request]);

  const hasRows=rows.length>0;
  useEffect(()=>{
    if(!hasRows)return;
    const interval=setInterval(()=>setClock(Date.now()),1000);
    return ()=>clearInterval(interval);
  },[hasRows]);

  const close=useCallback(()=>{
    setOpen(false);setSelectedId(null);
    trigger.current?.focus();
  },[]);
  const visible=rows.filter(row=>Date.parse(row.expires_at)>clock);
  const selected=visible.find(row=>row.id===selectedId);
  return <>
    {visible.length>0&&<button ref={trigger} type="button" className="citizen-theme-button" onClick={()=>setOpen(true)} aria-label="ประกาศปิดการจราจร" aria-haspopup="dialog">
      <Construction aria-hidden="true" className="size-4"/><span>ปิดการจราจร</span>
    </button>}
    <dialog ref={panel} onClose={close} aria-labelledby="public-closure-title" data-hdms-popup="panel" data-hdms-detail-panel
      className="m-auto max-h-[min(90dvh,46rem)] w-[calc(100%-1.5rem)] max-w-2xl overflow-y-auto rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-card)] text-[var(--text-primary)] shadow-xl backdrop:bg-black/55">
      {open&&<div className="grid min-w-0 gap-3 p-4">
        <header className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2">
          <h2 id="public-closure-title" className="flex items-center gap-2 text-base font-bold"><Construction aria-hidden="true" className="size-5 shrink-0"/>ประกาศปิดการจราจร</h2>
          <button type="button" onClick={()=>panel.current?.close()} aria-label="ปิดประกาศปิดการจราจร" className={action+" grid size-11 place-items-center px-0"}><X aria-hidden="true" className="size-5"/></button>
        </header>
        {unavailable&&<div className="grid gap-2" role="alert"><p>ตรวจสอบประกาศล่าสุดไม่ได้ การเดินทางอาจได้รับผลกระทบ</p>
          <button type="button" onClick={()=>setRequest(n=>n+1)} className={action+" justify-self-start"}>ลองอีกครั้ง</button></div>}
        {loading&&visible.length===0?<p role="status">กำลังโหลดประกาศล่าสุด…</p>
          : visible.length===0?(unavailable?null:<p role="status">ไม่พบประกาศปิดการจราจรที่กำลังมีผล ไม่ใช่การยืนยันว่าทุกเส้นทางผ่านได้</p>)
          :<ul className="grid min-w-0 gap-2">{visible.map(row=>
            <li key={row.id} className="grid min-w-0 gap-1 rounded-xl border border-[var(--border-subtle)] p-3">
              <h3 className="break-words font-bold">{row.route_label}</h3>
              <p className="break-words text-sm">{row.start_label} ถึง {row.end_label}</p>
              <p className="text-sm font-semibold">{directions[row.direction]}</p>
              {row.notice&&<p className="whitespace-pre-line break-words text-sm">{row.notice}</p>}
              <p className="text-xs text-[var(--text-secondary)]">ถึง {dateFormat.format(new Date(row.expires_at))} น. ตามเวลาประเทศไทย</p>
              <button type="button" className={action+" justify-self-start"} aria-expanded={selected?.id===row.id}
                onClick={()=>setSelectedId(selected?.id===row.id?null:row.id)}>{selected?.id===row.id?"ซ่อนแผนที่":"ดูช่วงปิดบนแผนที่"}</button>
              {selected?.id===row.id&&<PublicClosureMap key={row.id} data={data} row={row}/>}
            </li>)}</ul>}
      </div>}
    </dialog>
  </>;
}

function PublicClosureMap({row,data}:{row:ClosureNotice;data:SystemDataPayload}) {
  const context = useMemo(() => ({
    ...data, floodRoutes: [], detourRoutes: [], offices: [],
  }), [data]);
  const closure = useMemo(() => ({
    line: row.line, startLabel: row.start_label, endLabel: row.end_label,
    startPhoto:row.start_photo_url,endPhoto:row.end_photo_url,
  }), [row.line, row.start_label, row.end_label,row.start_photo_url,row.end_photo_url]);
  return <div data-testid="public-closure-map" className="relative h-72 overflow-hidden rounded-xl border border-[var(--border-subtle)]">
    <Map systemData={context} selectedFloodId="" onSelectFlood={noSelection}
      publishedClosureOverlay={closure} fitPreviewCoordinates={row.line}/>
  </div>;
}
