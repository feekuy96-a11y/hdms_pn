"use client";

import type { FloodRoute } from "@/db/default-data";
import { formatKmPostString } from "@/lib/highway-schema";
import styles from "./DetourFloodReferenceSelect.module.css";

function referenceLabel(flood: FloodRoute): string {
  const road = String(flood.route_no ?? "").trim();
  const route = road ? (/^ทล\.?\s*/u.test(road) ? road : `ทล.${road}`) : "ไม่ระบุสายทาง";
  const section = String(flood.section_name ?? "").trim();
  const name = section ? `${route} - ${section}` : route;
  const start = formatKmPostString(flood.km_start);
  const end = formatKmPostString(flood.km_end);
  if (start && end && start !== end) return `${name} ระหว่าง กม.${start} ถึง กม.${end}`;
  return start || end ? `${name} กม.${start || end}` : name;
}

export function DetourFloodReferenceSelect({
  records, value, onChange,
}: {
  records: readonly FloodRoute[];
  value: string;
  onChange: (value: string) => void;
}) {
  const options = records.map((record) => ({ id: record.id, label: referenceLabel(record) }));
  const selected = options.find((option) => option.id === value);
  const missing = Boolean(value && !selected);

  return (
    <div className="min-w-0">
      <label htmlFor="edit-detour-ref-select" className="mb-1 block text-xs text-slate-300">
        ผูกกับจุดน้ำท่วมอ้างอิง
      </label>
      <select
        id="edit-detour-ref-select"
        data-hdms-native-picker
        aria-describedby="edit-detour-ref-description"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={`${styles.select} min-h-11 w-full rounded-xl border px-3 py-2 text-sm leading-snug`}
      >
        <option value="">-- ไม่ระบุ --</option>
        {missing && <option value={value} disabled>ไม่พบข้อมูลจุดน้ำท่วมที่ผูกไว้</option>}
        {options.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
      </select>
      {selected && <p aria-hidden="true" className={`${styles.fallback} mt-1 break-words text-xs text-slate-300`}>{selected.label}</p>}
      <p id="edit-detour-ref-description" className="mt-1 text-xs leading-snug text-slate-300">
        ช่องนี้เป็นจุดน้ำท่วมอ้างอิงเดิม (Legacy) การผูกหลายเหตุการณ์สามารถจัดการได้อย่างปลอดภัยผ่านปุ่ม &quot;จัดการความสัมพันธ์ (หลายจุด)&quot; โดยไม่ถูกหน้านี้เขียนทับ
      </p>
    </div>
  );
}
