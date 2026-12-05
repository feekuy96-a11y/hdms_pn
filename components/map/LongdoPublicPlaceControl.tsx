"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { Marker, Map as LeafletMap } from "leaflet";
import { MapPin, Search, X } from "lucide-react";
import { lookupLongdoArea, searchLongdoPlaces, type LongdoArea } from "@/lib/longdo-public-places";

type Point = [number, number];
type Place = Awaited<ReturnType<typeof searchLongdoPlaces>>[number];
type LookupResult = { kind:"empty" } | { kind:"loading"; slow?:boolean } | { kind:"error" } |
  { kind:"places"; places:Place[] } |
  { kind:"area"; state:"pending" | "ready" | "error"; area:LongdoArea | null; point:Point };
const neutral:LookupResult = {kind:"empty"};

export function LongdoPublicPlaceControl({ map }: { map:LeafletMap }) {
  const trigger = useRef<HTMLButtonElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const current = useRef<AbortController | null>(null);
  const [query,setQuery] = useState("");
  const [armed,setArmed] = useState(false);
  const [result,setResult] = useState<LookupResult>(neutral);
  const [selectedPoint, setSelectedPoint] = useState<Point | null>(null);
  useEffect(()=>{
    if (result.kind!=="loading") return;
    const timer=window.setTimeout(()=>setResult(current=>current.kind==="loading"?{...current,slow:true}:current),8_000);
    return ()=>window.clearTimeout(timer);
  },[result.kind]);

  useEffect(() => {
    if (!selectedPoint) return;
    let active = true;
    let marker: Marker | undefined;
    void import("leaflet").then(leaflet => {
      if (!active) return;
      const L = leaflet.default?.marker ? leaflet.default : leaflet;
      const icon = L.divIcon({
        className: "hdms-longdo-selected-point",
        html: '<span aria-hidden="true" style="display:block;width:100%;height:100%;border:2px solid var(--text-primary);border-radius:50%;background:var(--focus-ring)"></span>',
        iconSize: [18,18], iconAnchor: [9,9],
      });
      marker = L.marker([selectedPoint[1], selectedPoint[0]], {
        icon, interactive: false, keyboard: false,
      }).addTo(map);
    }).catch(() => { /* Coordinates remain available even if the marker layer is unavailable. */ });
    return () => { active = false; marker?.remove(); };
  }, [map, selectedPoint]);

  function open() {
    if (dialog.current && !dialog.current.open) dialog.current.showModal();
  }
  function close(keepPlaceMarker = false) {
    current.current?.abort();
    setArmed(false);
    setResult(neutral);
    if (!keepPlaceMarker) setSelectedPoint(null);
    dialog.current?.close();
    trigger.current?.focus({preventScroll:true});
  }
  function start(next: LookupResult = {kind:"loading"}) {
    current.current?.abort();
    const controller = new AbortController();
    current.current = controller;
    setResult(next);
    return controller;
  }
  function loadArea(point:Point) {
    // The provider receives six decimal places, so skip a duplicate pending lookup.
    if (result.kind === "area" && result.state === "pending" &&
      result.point.every((value, index) => value.toFixed(6) === point[index].toFixed(6))) return;
    setArmed(false);
    open();
    setSelectedPoint(point);
    const signal = start({kind:"area",state:"pending",area:null,point}).signal;
    void lookupLongdoArea(point,signal).then(area=>{
      if (!signal.aborted) setResult({kind:"area",state:"ready",point,area});
    }).catch(()=>{
      if (!signal.aborted) setResult({kind:"area",state:"error",area:null,point});
    });
  }

  useEffect(() => () => current.current?.abort(), []);
  // Remove capture listeners and release the cursor in the commit that hands
  // the map back to a draft editor, before its cursor effect and the next click.
  useLayoutEffect(() => {
    if (!armed) return;
    const canvas = map.getContainer();
    const previous = canvas.style.cursor;
    canvas.style.cursor = "crosshair";
    let pointer: { id:number; x:number; y:number; moved:boolean } | null = null;
    const down = (event:PointerEvent) => {
      if (!event.isPrimary || event.button !== 0) { if (pointer) pointer.moved = true; return; }
      pointer = {id:event.pointerId, x:event.clientX, y:event.clientY, moved:false};
    };
    const move = (event:PointerEvent) => {
      if (pointer?.id === event.pointerId && Math.hypot(event.clientX-pointer.x,event.clientY-pointer.y)>6) pointer.moved = true;
    };
    const cancel = () => { if (pointer) pointer.moved = true; };
    const choose = (event:MouseEvent) => {
      if (!(event.target instanceof Element) || event.button !== 0 || event.defaultPrevented ||
          event.target.closest(".leaflet-marker-icon,.leaflet-popup,.leaflet-control,.leaflet-tooltip")) return;
      if (!event.target.closest(".leaflet-pane") && event.target !== canvas) return;
      const gesture = pointer;
      pointer = null;
      if (!gesture || gesture.moved || Math.hypot(event.clientX-gesture.x,event.clientY-gesture.y)>6) return;
      const {lng,lat} = map.wrapLatLng(map.mouseEventToLatLng(event));
      event.preventDefault();
      event.stopImmediatePropagation();
      loadArea([lng,lat]);
    };
    const escape = (event:KeyboardEvent) => {
      if(event.key === "Escape"){setArmed(false);setSelectedPoint(null);trigger.current?.focus({preventScroll:true});}
    };
    canvas.addEventListener("pointerdown",down,true);
    window.addEventListener("pointermove",move,true);
    window.addEventListener("pointercancel",cancel,true);
    canvas.addEventListener("click",choose,true);
    window.addEventListener("keydown",escape);
    return () => {
      canvas.removeEventListener("pointerdown",down,true);
      window.removeEventListener("pointermove",move,true);
      window.removeEventListener("pointercancel",cancel,true);
      canvas.removeEventListener("click",choose,true);
      window.removeEventListener("keydown",escape);
      canvas.style.cursor = previous;
    };
  }, [armed,map]);

  return <>
    <button ref={trigger} type="button" className="hdms-map-control" title="ค้นหาสถานที่ Longdo" aria-label="ค้นหาสถานที่ Longdo"
      aria-haspopup="dialog" onClick={()=>{setArmed(false);setResult(neutral);open();input.current?.focus();}}>
      <Search size={19} aria-hidden="true" />
    </button>
    {armed && <div role="status" className="hdms-map-surface absolute right-full top-0 mr-2 w-48 max-w-[calc(100dvw-5rem)] rounded-xl border border-surface p-2 text-xs">
      แตะพื้นที่ว่างบนแผนที่เพื่อดูชื่อพื้นที่
      <button type="button" className="hdms-map-link block min-h-10 underline" onClick={()=>close()}>ยกเลิกการเลือกจุด</button>
    </div>}
    <dialog ref={dialog} aria-labelledby="hdms-longdo-place-title" onCancel={(event)=>{event.preventDefault();close();}}
      className="hdms-map-surface fixed inset-0 m-auto max-h-[calc(100dvh-1rem)] w-[min(28rem,calc(100%-1rem))] max-w-none overflow-auto rounded-2xl border border-surface p-3 shadow-2xl backdrop:bg-slate-950/60">
      <div className="flex items-center justify-between gap-2">
        <h2 id="hdms-longdo-place-title" className="text-base font-bold">ค้นหาสถานที่และดูชื่อพื้นที่</h2>
        <button type="button" className="hdms-map-control size-11" aria-label="ปิดค้นหาสถานที่" onClick={()=>close()}><X size={18} aria-hidden="true" /></button>
      </div>
      <form className="mt-2 flex gap-2" onSubmit={event=>{
        event.preventDefault();
        const value = query.trim();
        if (value.length < 3 || result.kind==="loading") return;
        const signal = start().signal;
        void searchLongdoPlaces(value,signal).then(places=>{
          if (!signal.aborted) setResult({kind:"places",places});
        }).catch(()=>{
          if (!signal.aborted) setResult({kind:"error"});
        });
      }}>
        <input type="search" ref={input} aria-label="ชื่อสถานที่" value={query} maxLength={160}
          onChange={event=>{current.current?.abort();setQuery(event.target.value);setResult(neutral);}}
          placeholder="เช่น โรงพยาบาลปัตตานี" className="min-h-11 min-w-0 flex-1 rounded-xl border border-surface bg-surface-panel px-3 text-sm" />
        <button type="submit" disabled={query.trim().length<3||result.kind==="loading"} className="hdms-map-link min-h-11 shrink-0 rounded-xl border border-surface px-3 font-semibold disabled:opacity-50">ค้นหา</button>
      </form>
      <div className="mt-2 flex flex-wrap gap-2 text-xs">
        <button type="button" className="hdms-map-link inline-flex min-h-11 items-center gap-1 rounded-xl border border-surface px-2"
          onClick={()=>{current.current?.abort();setResult(neutral);dialog.current?.close();setArmed(true);}}><MapPin size={15} aria-hidden="true" />เลือกจุดบนแผนที่</button>
        <button type="button" className="hdms-map-link min-h-11 rounded-xl border border-surface px-2"
          onClick={()=>{const center=map.wrapLatLng(map.getCenter());loadArea([center.lng,center.lat]);}}>ใช้กึ่งกลางแผนที่</button>
      </div>
      <div role="status" className="mt-3 space-y-2 text-sm">
        {result.kind==="loading" && <p>{result.slow?"Longdo Map ตอบช้ากว่าปกติ กำลังรอผลจากคำค้นเดิม…":"กำลังค้นหาจาก Longdo Map…"}</p>}
        {result.kind==="error" && <p>Longdo Map ยังไม่ตอบ ลองค้นหาอีกครั้ง</p>}
        {result.kind==="places" && (result.places.length ? <ul className="max-h-56 overflow-y-auto">
          {result.places.map(place=><li key={place.id}><button type="button"
            className="hdms-map-link flex min-h-11 w-full flex-col items-start justify-center border-b border-surface px-2 py-1.5 text-left break-words"
            onClick={()=>{setSelectedPoint(place.center);map.setView([place.center[1],place.center[0]],15);close(true);}}>
            <strong>{place.name}</strong><span className="text-xs">{place.displayName}</span>
          </button></li>)}
        </ul> : <p>ไม่พบสถานที่ ลองใช้ชื่อที่เจาะจงขึ้น</p>)}
        {result.kind==="area" && <div className="space-y-1">
          <h3 className="font-bold">พื้นที่ที่เลือก</h3>
          <p className="text-xs">พิกัด {result.point[1].toFixed(5)}, {result.point[0].toFixed(5)}</p>
          {result.state === "pending" && <p>กำลังดึงชื่อพื้นที่จาก Longdo Map…</p>}
          {result.state === "ready" && <p>{result.area ? [result.area.subdistrict,result.area.district,result.area.province].filter(Boolean).join(" ") : "ไม่พบชื่อพื้นที่สำหรับจุดนี้"}</p>}
          {result.state === "error" && <p>Longdo Map ยังไม่ส่งชื่อพื้นที่ พิกัดที่เลือกยังอยู่ด้านบน</p>}
        </div>}
      </div>
      {result.kind === "area" && result.state === "error" && <button type="button"
        className="hdms-map-link mt-2 min-h-11 rounded-xl border border-surface px-3 text-xs"
        onClick={() => loadArea(result.point)}>ลองดึงชื่อพื้นที่อีกครั้ง</button>}
      <p className="mt-2 text-xs">ข้อมูลจาก Longdo Map ใช้ประกอบการดูตำแหน่ง ไม่ใช่การยืนยันแนวเขตหรือสถานะถนน</p>
    </dialog>
  </>;
}
