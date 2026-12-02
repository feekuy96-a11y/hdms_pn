export type DetourSymbolPoint = Readonly<{ x: number; y: number }>;
type DetourSymbolAnchor = DetourSymbolPoint & { key: string };

const CLEARANCE = 28; // 28px flood disk; allows a 2px decorative overlap of 30px detour symbols.
const overlaps = (a: DetourSymbolPoint, b: DetourSymbolPoint) =>
  (a.x - b.x) ** 2 + (a.y - b.y) ** 2 < CLEARANCE ** 2 - 1e-7;

/** Preserve clear original positions first, then place colliding symbols in
 * nearby free slots. Input points are projected pixels, never stored coordinates. */
export function getDetourSymbolOffsets(anchors: readonly DetourSymbolAnchor[]) {
  const ordered = [...anchors].sort((a, b) => a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
  const grid = new Map<string, DetourSymbolPoint[]>();
  const cell = (n: number) => Math.floor(n / CLEARANCE);
  const key = (x: number, y: number) => `${x}:${y}`;
  const occupies = (p: DetourSymbolPoint) => {
    const x = cell(p.x), y = cell(p.y);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      if (grid.get(key(x + dx, y + dy))?.some((other) =>
        overlaps(other, p))) return true;
    }
    return false;
  };
  const add = (p: DetourSymbolPoint) => {
    const k = key(cell(p.x), cell(p.y));
    const points = grid.get(k);
    if (points) points.push(p); else grid.set(k, [p]);
  };
  const displaced: DetourSymbolAnchor[] = [];
  const offsets = new Map<string, DetourSymbolPoint>();
  // A collision isolated to two icons should share the smallest clearance
  // adjustment rather than anchoring one and moving the other a full slot.
  const originalGrid = new Map<string, DetourSymbolAnchor[]>();
  for (const p of ordered) {
    const k = key(cell(p.x), cell(p.y));
    const entries = originalGrid.get(k);
    if (entries) entries.push(p); else originalGrid.set(k, [p]);
  }
  const nearbyOriginals = (p: DetourSymbolPoint) => {
    const result: DetourSymbolAnchor[] = [];
    const x = cell(p.x), y = cell(p.y);
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) {
      for (const other of originalGrid.get(key(x + dx, y + dy)) ?? []) {
        if (overlaps(other, p)) result.push(other);
      }
    }
    return result;
  };
  for (const a of ordered) {
    if (offsets.has(a.key)) continue;
    const neighbors = nearbyOriginals(a).filter(p => p.key !== a.key);
    if (neighbors.length !== 1) continue;
    const b = neighbors[0];
    if (offsets.has(b.key) || nearbyOriginals(b).length !== 2) continue;
    const dx = b.x - a.x, dy = b.y - a.y;
    const distance = Math.hypot(dx, dy);
    const amount = (CLEARANCE - distance) / 2;
    const aOffset = distance > 0
      ? { x: -(dx / distance) * amount, y: -(dy / distance) * amount }
      : { x: -amount, y: 0 };
    const bOffset = { x: -aOffset.x || 0, y: -aOffset.y || 0 };
    const first = { x: a.x + aOffset.x, y: a.y + aOffset.y };
    const second = { x: b.x + bOffset.x, y: b.y + bOffset.y };
    const blocksOthers = (p: DetourSymbolPoint) => nearbyOriginals(p).some(other => other.key !== a.key && other.key !== b.key);
    if (occupies(first) || occupies(second) || blocksOthers(first) || blocksOthers(second)) continue;
    add(first); add(second);
    offsets.set(a.key, aOffset); offsets.set(b.key, bOffset);
  }
  for (const p of ordered) {
    if (offsets.has(p.key)) continue;
    if (occupies(p)) displaced.push(p);
    else {
      add(p);
      offsets.set(p.key, { x: 0, y: 0 });
    }
  }

  const slots: DetourSymbolPoint[] = [];
  let scannedRing = 0;
  for (const p of displaced) {
    // A free slot must exist: each occupied marker blocks only finitely many
    // positions on the clearance lattice. Expand only as needed for dense groups.
    let found: DetourSymbolPoint | undefined;
    while (!found) {
      found = slots.find((s) => !occupies({ x: p.x + s.x, y: p.y + s.y }));
      if (found) break;
      const r = ++scannedRing;
      const next: DetourSymbolPoint[] = [];
      for (let x = -r; x <= r; x++) for (let y = -r; y <= r; y++) {
        if (Math.max(Math.abs(x), Math.abs(y)) === r) next.push({ x: x * CLEARANCE, y: y * CLEARANCE });
      }
      next.sort((a, b) => (a.x ** 2 + a.y ** 2) - (b.x ** 2 + b.y ** 2) || b.x - a.x || a.y - b.y);
      slots.push(...next);
    }
    offsets.set(p.key, found);
    add({ x: p.x + found.x, y: p.y + found.y });
  }
  return offsets;
}
