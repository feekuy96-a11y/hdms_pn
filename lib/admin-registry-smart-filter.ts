/** Pure shared filter for admin registries. No API, storage, or domain mutation. */
export type RegistryFacet = "road" | "name" | "district" | "event";
export type RegistryChip = { field: RegistryFacet; value: string; label: string };
export type RegistryIndex = {
  facets: Readonly<Record<RegistryFacet, readonly RegistryChip[]>>;
  search: readonly (string | undefined)[];
};
export const REGISTRY_FACET_LABELS: Record<RegistryFacet, string> = {
  road: "ทางหลวง", name: "ชื่อเส้นทาง", district: "อำเภอ", event: "เหตุการณ์",
};
export function registryNormalize(value: unknown): string {
  return typeof value === "string"
    ? value.normalize("NFC").replace(/[๐-๙]/g, digit => String(digit.charCodeAt(0) - 0x0e50))
      .trim().replace(/\s+/g, " ").toLocaleLowerCase("th")
    : "";
}
export function registryRoadCode(value: string): string {
  const text = registryNormalize(value);
  const match = /^(?:(ทล\.?|ปน\.?(?:ถ\.?)?)\s*)?(\d+)$/u.exec(text);
  if (!match) return text;
  const prefix = (match[1] ?? "ทล").replace(/\./g, "");
  return (prefix === "ทล" ? "ทล." : prefix === "ปนถ" ? "ปน.ถ." : "ปน.") + match[2];
}
function key(field: RegistryFacet, value: string): string {
  if (field === "event") return value.trim(); // opaque canonical identity
  if (field === "road") return registryRoadCode(value);
  return registryNormalize(value);
}
export function registryChip(field: RegistryFacet, value: string, label = value): RegistryChip | null {
  const id = key(field, value);
  return id && label.trim() ? { field, value: id, label: label.trim() } : null;
}
export function registryChips(field: RegistryFacet, values: readonly (string | undefined)[]): RegistryChip[] {
  return values.flatMap(value => {
    if (!value?.trim()) return [];
    const chip = registryChip(field, value, field === "road" ? registryRoadCode(value) : value);
    return chip ? [chip] : [];
  });
}
export function registryChipKey(chip: RegistryChip): string {
  return JSON.stringify([chip.field, chip.value]);
}
export function matchRegistryIndex(index: RegistryIndex, chips: readonly RegistryChip[], query: string): boolean {
  const q = registryNormalize(query);
  if (q && !index.search.some(value => registryNormalize(value).includes(q))) return false;
  const required = new Map<RegistryFacet, Set<string>>();
  for (const chip of chips) {
    const values = required.get(chip.field) ?? new Set<string>();
    values.add(key(chip.field, chip.value));
    required.set(chip.field, values);
  }
  // OR choices inside each facet, AND across facets. Stale unknown filters
  // stay no-match instead of silently expanding the result.
  return [...required].every(([field, choices]) =>
    index.facets[field].some(value => choices.has(key(field, value.value))));
}
export function registrySuggestions(indices: readonly RegistryIndex[], query: string, selected: readonly RegistryChip[] = []): RegistryChip[] {
  const q = registryNormalize(query);
  const chosen = new Set(selected.map(registryChipKey));
  const unique = new Map<string, RegistryChip>();
  for (const index of indices) {
    for (const chips of Object.values(index.facets)) {
      for (const chip of chips) {
        const id = registryChipKey(chip);
        if (!chosen.has(id) && (!q || registryNormalize(chip.label).includes(q) ||
          (chip.field !== "event" && registryNormalize(chip.value).includes(q)))) unique.set(id, chip);
      }
    }
  }
  return [...unique.values()].sort((a, b) =>
    a.field.localeCompare(b.field) || a.label.localeCompare(b.label, "th", { numeric: true }));
}
