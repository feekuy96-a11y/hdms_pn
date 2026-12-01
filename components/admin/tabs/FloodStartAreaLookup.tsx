"use client";

import { useEffect, useRef, useState } from "react";
import { MapPin, RotateCw } from "lucide-react";
import { LONGDO_PLACES_AVAILABLE, lookupLongdoArea, type LongdoArea } from "@/lib/longdo-public-places";

export function FloodStartAreaLookup({ longitude, latitude, onArea }: {
  longitude: number | string;
  latitude: number | string;
  onArea: (area: LongdoArea) => void;
}) {
  const key = `${longitude},${latitude}`;
  const currentKey = useRef(key);
  currentKey.current = key;
  const request = useRef<AbortController | null>(null);
  const [status, setStatus] = useState<{ key: string; pending?: boolean; text: string }>();
  const visible = status?.key === key ? status : undefined;
  useEffect(() => () => request.current?.abort(), [key]);

  async function lookup() {
    if (!LONGDO_PLACES_AVAILABLE) {
      setStatus({ key, text: "ยังไม่ได้เปิดใช้การค้นหาชื่อพื้นที่จาก Longdo กรอกจุดสังเกตเองได้" });
      return;
    }
    const lon = Number(longitude), lat = Number(latitude);
    if (!longitude || !latitude || !Number.isFinite(lon) || !Number.isFinite(lat)) {
      setStatus({ key, text: "ระบุพิกัดจุดเริ่มต้นของช่วงในฟอร์มก่อน ไม่ได้ใช้ตำแหน่งมือถือ" });
      return;
    }
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setStatus({ key, pending: true, text: "กำลังค้นหาชื่อพื้นที่จากพิกัดจุดเริ่มต้น…" });
    try {
      const area = await lookupLongdoArea([lon, lat], controller.signal);
      if (controller.signal.aborted || currentKey.current !== key) return;
      if (area?.district && area.subdistrict) {
        onArea({
          subdistrict: area.subdistrict.replace(/^(?:ต\.|ตำบล)\s*/, ""),
          district: area.district.replace(/^(?:อ\.|อำเภอ)\s*/, ""),
          province: area.province.replace(/^(?:จ\.|จังหวัด)\s*/, ""),
        });
        setStatus({ key, text: [area.subdistrict, area.district, area.province].join(" ") + " · จาก Longdo Map" });
      } else setStatus({ key, text: "ไม่พบชื่อตำบลและอำเภอครบถ้วน กรุณาตรวจพิกัดหรือกรอกจุดสังเกตเอง" });
    } catch {
      if (!controller.signal.aborted && currentKey.current === key) setStatus({ key, text: "Longdo Map ยังไม่ตอบ ลองอีกครั้งหรือกรอกจุดสังเกตเอง" });
    }
  }

  return <>
    <div className="flex flex-wrap items-center gap-1">
      <label htmlFor="flood-village-landmark-input" className="text-xs font-medium text-slate-200">จุดสังเกตหน้างาน / หมู่บ้าน / ตำบล–อำเภอ</label>
      <button type="button" aria-label="ค้นหาตำบล อำเภอ และจังหวัดจากพิกัดจุดเริ่มต้น" aria-busy={visible?.pending}
        title="ค้นหาชื่อพื้นที่ของจุดเริ่มต้นในฟอร์มจาก Longdo Map"
        className="inline-grid size-11 place-items-center rounded-md text-sky-300 hover:text-sky-100 focus-visible:outline focus-visible:outline-2 focus-visible:outline-sky-300"
        disabled={visible?.pending} onClick={lookup}>
        {visible?.pending ? <RotateCw size={15} className="animate-spin motion-reduce:animate-none" aria-hidden /> : <MapPin size={15} aria-hidden />}
      </button>
    </div>
    {visible && <p role="status" className="mb-1 text-xs text-slate-300">{visible.text}</p>}
  </>;
}
