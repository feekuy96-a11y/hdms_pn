"use client";

import { SearchableSelect } from "@/components/ui/SearchableSelect";
import type { FloodRoute } from "@/db/default-data";
import { compareFloodReferences, floodReferenceLabel } from "@/lib/flood-reference-options";
import styles from "./DetourFloodReferenceSelect.module.css";

export function DetourFloodReferenceSelect({
  records, value, onChange,
}: {
  records: readonly FloodRoute[];
  value: string;
  onChange: (value: string) => void;
}) {
  const options = [...records].sort(compareFloodReferences).map((record) => ({ id: record.id, label: floodReferenceLabel(record) }));
  const selected = options.find((option) => option.id === value);
  const missing = Boolean(value && !selected);

  return (
    <div className="min-w-0">
      <label htmlFor="edit-detour-ref-select" className="mb-1 block text-xs text-slate-300">
        ผูกกับจุดน้ำท่วมอ้างอิง
      </label>
      <SearchableSelect
        id="edit-detour-ref-select"
        searchLabel="จุดน้ำท่วมอ้างอิง"
        aria-describedby="edit-detour-ref-description"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="min-h-11 w-full rounded-xl border px-3 py-2 text-sm leading-snug"
      >
        <option value="">-- ไม่ระบุ --</option>
        {missing && <option value={value} disabled>ไม่พบข้อมูลจุดน้ำท่วมที่ผูกไว้</option>}
        {options.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
      </SearchableSelect>
      {selected && <p aria-hidden="true" className={`${styles.fallback} mt-1 break-words text-xs text-slate-300`}>{selected.label}</p>}
      <p id="edit-detour-ref-description" className="mt-1 text-xs leading-snug text-slate-300">
        ช่องนี้เป็นจุดน้ำท่วมอ้างอิงเดิม (Legacy) การผูกหลายเหตุการณ์สามารถจัดการได้อย่างปลอดภัยผ่านปุ่ม &quot;จัดการความสัมพันธ์ (หลายจุด)&quot; โดยไม่ถูกหน้านี้เขียนทับ
      </p>
    </div>
  );
}
