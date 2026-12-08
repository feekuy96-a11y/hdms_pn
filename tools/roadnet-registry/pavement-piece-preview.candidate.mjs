import { haversineMeters } from "../../lib/line-edit.ts";

// Rehearsal only, not used by the website. A caller must obtain these records
// from independently verified geometry/inventory, not browser-provided claims.
// First release unit: complete recorded piece only, with confirmed end vertices.
const MAX_PIN_GAP_M = 3;
const DIRECTIONS = ["INCREASING", "DECREASING"];
const SIDES = ["LEFT", "RIGHT"];
const isNonNegativeInt = n => Number.isSafeInteger(n) && n >= 0;
const point = p => Array.isArray(p) && p.length === 2 && Number.isFinite(p[0]) && Number.isFinite(p[1])
  && Math.abs(p[0]) <= 180 && Math.abs(p[1]) <= 90;
const samePoint = (a, b) => a[0] === b[0] && a[1] === b[1];

function pieceKey(piece) {
  if (!piece || ![piece.district, piece.route, piece.control].every(v => typeof v === "string" && /^\d{1,12}$/.test(v))
    || !isNonNegativeInt(piece.fromMm) || !isNonNegativeInt(piece.toMm) || piece.fromMm >= piece.toMm) return null;
  return JSON.stringify([piece.district, piece.route, piece.control, piece.fromMm, piece.toMm]);
}

function validLine(f) {
  return f?.verified === true && typeof f.id === "string" && f.id.trim() !== ""
    && Number.isSafeInteger(f.revision) && f.revision > 0 && DIRECTIONS.includes(f.vertexOrder)
    && Array.isArray(f.coordinates) && f.coordinates.length >= 2 && f.coordinates.every(point)
    && !samePoint(f.coordinates[0], f.coordinates.at(-1));
}

function sameGeometry(a, b) {
  return a.length === b.length && (a.every((p, i) => samePoint(p, b[i]))
    || a.every((p, i) => samePoint(p, b[b.length - 1 - i])));
}

export function previewExactHighwayPiece(inventory, features, selection) {
  const key = pieceKey(inventory?.piece);
  if (inventory?.verified !== true || !key || key !== pieceKey(selection?.piece) || !Array.isArray(features)) {
    return { status: "unverified_piece" };
  }
  const sameSection = p => pieceKey(p) && p.district === inventory.piece.district
    && p.route === inventory.piece.route && p.control === inventory.piece.control;
  const overlapping = features.some(f => sameSection(f?.piece) && pieceKey(f.piece) !== key
    && f.piece.fromMm < inventory.piece.toMm && f.piece.toMm > inventory.piece.fromMm);
  if (overlapping) return { status: "ambiguous_pieces" };
  const candidates = features.filter(f => pieceKey(f?.piece) === key);
  const { total, left, right } = inventory.lanes ?? {};
  if (![total, left, right].every(isNonNegativeInt) || total !== left + right) return { status: "unverified_lanes" };

  const { side, featureId, revision, travel, a, b } = selection;
  if (!point(a) || !point(b) || samePoint(a, b) || !DIRECTIONS.includes(travel)) return { status: "invalid_pins" };

  let feature;
  if (inventory.structure === "UNDIVIDED" && total === 2 && left === 1 && right === 1 && side === "BOTH") {
    if (candidates.length !== 1 || candidates[0].side !== "BOTH" || candidates[0].travel !== "BOTH") {
      return { status: "unverified_geometry" };
    }
    feature = candidates[0];
  } else if (inventory.structure === "DIVIDED" && total >= 4 && left > 0 && right > 0 && SIDES.includes(side)) {
    const leftFeature = candidates.find(f => f.side === "LEFT");
    const rightFeature = candidates.find(f => f.side === "RIGHT");
    if (candidates.length !== 2 || !validLine(leftFeature) || !validLine(rightFeature)
      || leftFeature.id === rightFeature.id || ![leftFeature.travel, rightFeature.travel].every(v => DIRECTIONS.includes(v))
      || leftFeature.travel === rightFeature.travel || sameGeometry(leftFeature.coordinates, rightFeature.coordinates)) {
      return { status: "unverified_geometry" };
    }
    feature = side === "LEFT" ? leftFeature : rightFeature;
    if (feature.travel !== travel) return { status: "wrong_direction" };
  } else {
    return { status: "unverified_structure" };
  }

  if (!validLine(feature) || feature.id !== featureId || feature.revision !== revision) return { status: "unverified_geometry" };
  const along = feature.vertexOrder === travel;
  const first = along ? feature.coordinates[0] : feature.coordinates.at(-1);
  const last = along ? feature.coordinates.at(-1) : feature.coordinates[0];
  if (haversineMeters(a, first) > MAX_PIN_GAP_M || haversineMeters(b, last) > MAX_PIN_GAP_M) {
    return { status: "pins_not_on_verified_endpoints" };
  }

  const coordinates = feature.coordinates.map(([lon, lat]) => [lon, lat]);
  if (!along) coordinates.reverse();
  return { status: "preview", side, travel, featureId, revision,
    laneCount: side === "LEFT" ? left : side === "RIGHT" ? right : total, coordinates };
}
