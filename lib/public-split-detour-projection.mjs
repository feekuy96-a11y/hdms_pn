/**
 * Projection for the separate-side citizen reader.
 * Feed this only a transactionally written publication row, never a private draft.
 * Null means this route was never controlled by this projection: keep the legacy reader unchanged.
 * A malformed, stale, or inactive projection fails closed, never falling back to legacy photos.
 */
const DIRECTIONS = ["FORWARD", "REVERSE"];
const SLOTS = ["START", "END"];
const ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/;
const ASSET_ID = /^[A-Za-z0-9_-]{24,128}$/;
const revision = x => Number.isSafeInteger(x) && x > 0;
const object = x => x !== null && typeof x === "object" && !Array.isArray(x);
const coord = x => Array.isArray(x) && x.length === 2 && x.every(Number.isFinite) &&
  Math.abs(x[0]) <= 180 && Math.abs(x[1]) <= 90 && !(x[0] === 0 && x[1] === 0)
  ? [x[0], x[1]] : null;

export function readPublicSplitDetourProjection(row, expected) {
  if (row === null) return { kind: "legacy" };
  const hidden = { kind: "unavailable" };
  if (!object(row) || !object(expected) || !revision(expected.revision) ||
      typeof expected.routeId !== "string" || !ID.test(expected.routeId) ||
      row.routeId !== expected.routeId || row.revision !== expected.revision ||
      row.active !== true || !Array.isArray(row.directions) ||
      row.directions.length < 1 || row.directions.length > DIRECTIONS.length) return hidden;

  const directions = {};
  for (const entry of row.directions) {
    if (!object(entry) || !DIRECTIONS.includes(entry.direction) ||
        Object.hasOwn(directions, entry.direction) ||
        !object(entry.endpoints) || !Array.isArray(entry.line) || entry.line.length < 2 ||
        entry.line.length > 10000 || !Array.isArray(entry.photos) || entry.photos.length > SLOTS.length) return hidden;
    const start = coord(entry.endpoints.START), end = coord(entry.endpoints.END);
    const line = entry.line.map(coord);
    if (!start || !end || line.includes(null)) return hidden;

    // Only entries in the explicitly published per-direction array are returned.
    // Public asset IDs are already scoped by the publication transaction. Never
    // derive them from private photo IDs, filenames, object keys, or signed URLs.
    const photos = {};
    for (const photo of entry.photos) {
      if (!object(photo) || !SLOTS.includes(photo.slot) || Object.hasOwn(photos, photo.slot) ||
          typeof photo.publicAssetId !== "string" || !ASSET_ID.test(photo.publicAssetId)) return hidden;
      photos[photo.slot] = { publicAssetId: photo.publicAssetId };
    }
    directions[entry.direction] = { endpoints: { START: start, END: end }, line, photos };
  }
  return { kind: "published", directions };
}
