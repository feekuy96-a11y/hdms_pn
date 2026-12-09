type Point = [number, number];

// Preview a chosen continuous Pattani reference only. No station or carriageway inference.
export function clipHighwayReference(line: Point[], a: Point, b: Point): Point[] | null {
  const valid = ([lon, lat]: Point) => Number.isFinite(lon) && Number.isFinite(lat) &&
    lon >= -180 && lon <= 180 && lat >= -90 && lat <= 90;
  if (line.length < 2 || !valid(a) || !valid(b) || !line.every(valid)) return null;

  function snap(pin: Point) {
    const xScale = 111320 * Math.cos(pin[1] * Math.PI / 180);
    const yScale = 111320;
    const candidates: { point: Point; offset: number; along: number; gap: number }[] = [];
    let traversed = 0;
    for (let i = 0; i < line.length - 1; i++) {
      const [x, y] = line[i];
      const dx = line[i + 1][0] - x;
      const dy = line[i + 1][1] - y;
      const mx = dx * xScale;
      const my = dy * yScale;
      const length = Math.hypot(mx, my);
      if (!length) continue;
      const t = Math.max(0, Math.min(1, (((pin[0] - x) * xScale * mx) +
        ((pin[1] - y) * yScale * my)) / length ** 2));
      const point: Point = [x + t * dx, y + t * dy];
      const gap = Math.hypot((point[0] - pin[0]) * xScale, (point[1] - pin[1]) * yScale);
      if (gap <= 3) candidates.push({ point, offset: i + t, along: traversed + t * length, gap });
      traversed += length;
    }
    const best = candidates.reduce<(typeof candidates)[number] | null>(
      (closest, candidate) => !closest || candidate.gap < closest.gap ? candidate : closest, null);
    // Different passes of the same line can overlap; do not pick a branch by ordering.
    return best && !candidates.some(candidate => Math.abs(candidate.along - best.along) > 6) ? best : null;
  }

  const start = snap(a);
  const end = snap(b);
  if (!start || !end || Math.abs(start.along - end.along) < 0.5) return null;
  const reversed = start.offset > end.offset;
  const [first, last] = reversed ? [end, start] : [start, end];
  const clipped = [first.point, ...line.slice(Math.floor(first.offset) + 1, Math.ceil(last.offset)), last.point];
  return reversed ? clipped.reverse() : clipped;
}
