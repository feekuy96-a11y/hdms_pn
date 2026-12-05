import { ImagePlus } from "lucide-react";
import type { ClosureStop } from "@/lib/closure-local-record";

type Side = "a" | "b";

export function ClosureStopFields({ stops, field, button, locked, onChange, onPhoto, onRemovePhoto, photoHint, hideExample, crossOrigin }:  {
  stops: Record<Side, ClosureStop>;
  field: string; button: string; locked: boolean;
  onChange: (side: Side, patch: Partial<ClosureStop>) => void;
  onPhoto?: (side: Side, file: File) => void;
  onRemovePhoto?: (side: Side) => void;
  photoHint?: string; hideExample?: boolean; crossOrigin?: "anonymous";
}) {
  return <div className="grid gap-3 sm:grid-cols-2">
    {(["a", "b"] as const).map(side => {
      const p = stops[side], label = side.toUpperCase();
      return <fieldset key={side} disabled={locked} className="grid min-w-0 gap-2 rounded-lg border border-[var(--border-subtle)] p-3">
        <legend className="px-1 text-sm font-bold">{side === "a" ? "จุดต้น A" : "จุดปลาย B"}</legend>
        <p className="text-xs">พิกัด: {p.position ? `${p.position[1]}, ${p.position[0]}` : "ยังไม่ได้ปัก"}</p>
        <label className="text-sm">หลัก กม. {label}<input className={field} value={p.km} maxLength={12} placeholder={hideExample ? undefined : "0+000"} onChange={e => onChange(side, { km: e.target.value })}/></label>
        <label className="text-sm">พื้นที่ {label}<input className={field} value={p.area} maxLength={180} onChange={e => onChange(side, { area: e.target.value })}/></label>
        <label className="text-sm">จุดสังเกต {label}<input className={field} value={p.landmark} maxLength={180} onChange={e => onChange(side, { landmark: e.target.value })}/></label>
        <label className="text-sm"><ImagePlus size={15} className="mr-1 inline" aria-hidden="true"/>แนบรูปจุด {label}
          <input className={field} type="file" accept="image/jpeg,image/png,image/webp" disabled={!onPhoto}
            onChange={e => { const file = e.target.files?.[0]; e.target.value = ""; if (file) onPhoto?.(side, file); }}/></label>
        {photoHint && <p className="text-xs">{photoHint}</p>}
        {p.photo && <><img crossOrigin={crossOrigin} src={p.photo} alt={`รูปจุดปิด ${label}`} className="h-24 w-full rounded object-contain"/>
          <button type="button" className={button} onClick={() => onRemovePhoto?.(side)}>นำรูป {label} ออก</button></>}
      </fieldset>;
    })}
  </div>;
}

export function ClosureDetailsFields({ begins, ends, reason, note, field, locked, onChange }: {
  begins: string; ends?: string; reason: string; note: string; field: string; locked: boolean;
  onChange: (name: "begins" | "ends" | "reason" | "note", value: string) => void;
}) {
  return <>
    <label className="text-sm">เริ่มปิด (วันและเวลาไทย)<input className={field} type="datetime-local" value={begins} disabled={locked} onChange={e => onChange("begins", e.target.value)}/></label>
    {ends !== undefined && <label className="text-sm">สิ้นสุดการปิดทาง (วันและเวลาไทย)<input className={field} type="datetime-local" value={ends} disabled={locked} onChange={e => onChange("ends", e.target.value)}/></label>}
    <label className="text-sm">เหตุผลที่ปิด<textarea className={field} value={reason} maxLength={500} disabled={locked} onChange={e => onChange("reason", e.target.value)}/></label>
    <label className="text-sm">รายละเอียดเพิ่มเติม<textarea className={field} value={note} maxLength={500} disabled={locked} onChange={e => onChange("note", e.target.value)}/></label>
  </>;
}
