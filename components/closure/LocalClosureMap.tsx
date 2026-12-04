"use client";
import { useMemo } from "react";
import dynamic from "next/dynamic";
import type { SystemDataPayload } from "@/db/default-data";
import type { ClosureCoordinate, LocalClosureRecord } from "@/lib/closure-local-record";

const Map = dynamic(() => import("@/components/map/LongdoGisMap").then(m=>m.LongdoGisMap), { ssr: false });
const noSelection = () => {};
export function LocalClosureMap({ data, record, center, pick, onPick }: {
  data: SystemDataPayload; record: LocalClosureRecord; center: ClosureCoordinate | null;
  pick?: "A"|"B"|null; onPick?: (lat:number,lon:number,mode:string)=>void;
}) {
  const context = useMemo(() => ({
    ...data, floodRoutes: [], detourRoutes: [], offices: [],
  }),[data]);
  const closureOverlay=useMemo(()=>({line:record.line,startPosition:record.a.position,endPosition:record.b.position,
    startLabel:record.a.km?`กม.${record.a.km}`:"จุด A",endLabel:record.b.km?`กม.${record.b.km}`:"จุด B",
    startPhoto:record.a.photo,endPhoto:record.b.photo,isPicking:Boolean(pick),
  }),[record.line,record.a.position,record.b.position,record.a.km,record.b.km,record.a.photo,record.b.photo,pick]);
  const previewBounds = useMemo(() => pick || !record.a.position || !record.b.position ? undefined :
    [record.a.position, ...record.line, record.b.position],
  [pick,record.a.position,record.b.position,record.line]);
  return <div data-testid="local-closure-map" className="relative h-72 overflow-hidden rounded-xl border border-[var(--border-subtle)]">
    <Map systemData={context} selectedFloodId="" onSelectFlood={noSelection}
      adminPickMode={pick ? `CLOSURE-${pick}` : null} onCoordinatePicked={onPick}
      localClosureOverlay={closureOverlay} focusCoordinates={pick || record.a.position || record.b.position ? null : center} fitPreviewCoordinates={previewBounds}/>
  </div>;
}
