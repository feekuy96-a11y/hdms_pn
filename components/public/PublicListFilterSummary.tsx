"use client";

/** Keep the live count and the one clear-all action together on both list layouts. */
export function PublicListFilterSummary({ tab, count, hasFilters, onClear }: {
  tab: "FLOOD" | "DETOUR";
  count: number | null;
  hasFilters: boolean;
  onClear: () => void;
}) {
  if (count === null && !hasFilters) return null;

  return <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-2 border-t border-surface pt-1">
    {count !== null && <p role="status" aria-atomic="true" className="text-xs text-slate-300">พบ <strong className="text-white tabular-nums">{count}</strong> {tab === "FLOOD" ? "รายงานน้ำท่วม" : "เส้นทางเลี่ยง"}</p>}
    {hasFilters && <button type="button" onClick={onClear}
      className="ml-auto min-h-11 rounded-lg px-2 text-xs font-bold text-amber-300 focus-visible:outline focus-visible:outline-2 focus-visible:outline-amber-400">
      ล้างตัวกรองทั้งหมด
    </button>}
  </div>;
}
