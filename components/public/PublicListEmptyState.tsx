"use client";

import publicDisplayCopy from "@/config/public-display-copy.json";

export const PUBLIC_ROAD_SEARCH_PLACEHOLDER = "ค้นหาสายทาง เช่น ทล.4061 หรือ กม.31+300";

export function PublicListEmptyState({ tab, hasFloodReports, hasDetours, hasSearch, onClearSearch }: {
  tab: "FLOOD" | "DETOUR";
  hasFloodReports: boolean;
  hasDetours: boolean;
  hasSearch: boolean;
  onClearSearch: () => void;
}) {
  const flood = tab === "FLOOD";
  const heading = flood
    ? hasFloodReports ? "ไม่พบจุดที่ตรงกับตัวกรอง" : publicDisplayCopy.emptyFloodReports
    : hasDetours ? "ไม่พบเส้นทางเลี่ยงที่ตรงกับคำค้นหรือตัวกรอง" : "ขณะนี้ยังไม่มีข้อมูลเส้นทางเลี่ยงในระบบ";

  return (
    <div className="space-y-2.5 rounded-xl border border-slate-700 bg-slate-900/90 p-4 text-sm text-slate-300">
      <h4 className="font-heading font-bold text-white">{heading}</h4>
      {flood && (
        <p className="text-xs leading-relaxed">
          {hasFloodReports ? "ไม่พบรายงาน ไม่ได้แปลว่าถนนผ่านได้" : "ข้อมูลนี้ไม่ยืนยันว่าทุกเส้นทางปลอดภัย"}
          {" หากไม่แน่ใจ โปรดตรวจสอบกับสายด่วน 1586 ก่อนเดินทาง"}
        </p>
      )}
      {flood && hasFloodReports && !hasSearch && <p className="text-xs leading-relaxed">ลองเปลี่ยนคำค้นหา หรือล้างตัวกรองจากแผงด้านบน</p>}
      {hasSearch && (
        <button type="button" onClick={onClearSearch}
          className="min-h-11 rounded-lg border border-surface px-3 text-xs font-bold text-amber-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-400">
          ล้างคำค้น
        </button>
      )}
    </div>
  );
}
