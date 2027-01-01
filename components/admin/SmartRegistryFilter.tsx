"use client";

import { useId, useMemo, useState, type RefObject } from "react";
import { Search, SlidersHorizontal, X } from "lucide-react";
import {
  REGISTRY_FACET_LABELS, registryChipKey, registrySuggestions,
  type RegistryChip, type RegistryIndex,
} from "@/lib/admin-registry-smart-filter";

type Props = {
  label: string; placeholder: string; query: string; onQueryChange: (value: string) => void;
  chips: readonly RegistryChip[]; onChipsChange: (values: RegistryChip[]) => void;
  indices: ReadonlyMap<string, RegistryIndex>;
  inputRef: RefObject<HTMLInputElement | null>;
};

/** Common UI for current registry filters. Actual matching remains in the domain hooks. */
export function SmartRegistryFilter({ label, placeholder, query, onQueryChange, chips, onChipsChange, indices, inputRef }: Props) {
  const [open, setOpen] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [limit, setLimit] = useState(4);
  const id = useId();
  const suggestions = useMemo(() => registrySuggestions([...indices.values()], query, chips),
    [indices, query, chips]);
  const visible = open && (showAll || Boolean(query.trim()));
  const groups = Object.entries(REGISTRY_FACET_LABELS).map(([field, title]) => ({ title, field, items: suggestions.filter(chip => chip.field === field) }));
  const choose = (chip: RegistryChip) => {
    const id = registryChipKey(chip);
    if (!chips.some(item => registryChipKey(item) === id)) onChipsChange([...chips, chip]);
    onQueryChange("");
    setOpen(false);
    setShowAll(false);
    inputRef.current?.focus();
  };
  return (
    <div className="relative w-full min-w-0 sm:basis-72 sm:flex-1"
      onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) { setOpen(false); setShowAll(false); } }}
      onKeyDown={event => { if (event.key === "Escape" && open) { event.stopPropagation(); setOpen(false); setShowAll(false); inputRef.current?.focus(); } }}>
      <div className="flex items-center gap-2">
        <div className="relative flex-1 min-w-0">
          <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-slate-400" />
          <input ref={inputRef} type="text" aria-label={label}
            value={query} onChange={event => { onQueryChange(event.target.value); setLimit(4); setOpen(true); }}
            onFocus={() => setOpen(true)} placeholder={placeholder}
            className="min-h-10 w-full rounded-xl bg-surface-card border border-surface pl-9 pr-3 py-1.5 text-sm text-white placeholder:text-slate-400 focus:border-amber-400 focus:outline-none" />
        </div>
        <button type="button" aria-label="ตัวกรองอัจฉริยะ" aria-controls={id} aria-expanded={visible}
          onClick={() => { setOpen(!visible); setShowAll(!visible); setLimit(4); }}
          className="min-h-10 shrink-0 inline-flex items-center gap-1.5 rounded-xl border border-surface bg-surface-card px-3 text-xs font-semibold">
          <SlidersHorizontal className="size-4" aria-hidden="true" /> <span>Smart Filter</span>
        </button>
      </div>
      {chips.length > 0 && <div role="group" aria-label="ตัวกรองที่เลือก" className="mt-2 flex flex-wrap gap-1.5">
        {chips.map(chip => <button key={registryChipKey(chip)} type="button"
          aria-label={`ลบตัวกรอง ${REGISTRY_FACET_LABELS[chip.field]} ${chip.label}`}
          onClick={() => { onChipsChange(chips.filter(item => registryChipKey(item) !== registryChipKey(chip))); inputRef.current?.focus(); }}
          className="min-h-9 max-w-full flex items-center gap-1.5 rounded-full border border-emerald-500/40 bg-emerald-500/10 px-2.5 text-xs">
          <span className="break-words">{REGISTRY_FACET_LABELS[chip.field]}: {chip.label}</span><X className="size-3.5 shrink-0" aria-hidden="true" />
        </button>)}
      </div>}
      <div id={id} hidden={!visible} className="absolute inset-x-0 top-full z-30 mt-1 max-h-56 overflow-y-auto rounded-xl border border-surface bg-surface-panel p-2 shadow-xl" role="group" aria-label="คำแนะนำตัวกรอง">
        {visible && <>
        <p className="px-1 text-xs font-semibold text-slate-400">เลือกได้หลายรายการ · เงื่อนไขต่างหมวดต้องตรงกัน</p>
        {suggestions.length ? <>
          {groups.filter(group => group.items.length).map(group => <div key={group.field} className="mt-2">
            <p className="px-1 text-xs font-bold text-slate-400">{group.title} ({group.items.length})</p>
            <div className="mt-1 flex flex-wrap gap-1.5">
              {group.items.slice(0, limit).map(chip => <button key={registryChipKey(chip)} type="button"
                onClick={() => choose(chip)}
                className="min-h-9 rounded-lg border border-surface px-2.5 py-1 text-xs text-left hover:bg-surface-card">
                {REGISTRY_FACET_LABELS[chip.field]}: {chip.label}
              </button>)}
            </div>
          </div>)}
          {groups.some(group => group.items.length > limit) && <button type="button"
            onClick={() => setLimit(previous => previous + 8)}
            className="mt-2 min-h-9 rounded-lg border border-surface px-2 text-xs">แสดงคำแนะนำเพิ่มเติม</button>}
        </> : <p className="px-1 py-2 text-xs text-slate-400">ไม่พบคำแนะนำที่ตรงกัน</p>}
        </>}
      </div>
    </div>
  );
}
