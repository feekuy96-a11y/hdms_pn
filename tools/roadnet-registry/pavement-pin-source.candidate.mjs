import { previewRoadnetCsv } from "./roadnet-csv.mjs";
import { previewExactHighwayPiece } from "./pavement-piece-preview.candidate.mjs";

// Only wire this adapter to a trusted registry snapshot/review workflow. A CSV
// does not authenticate geometry, physical side, or the presence of a divider.
// This candidate does not read production, obtain authority, save, or route.
export function previewRoadnetPinnedSide({ pavementBytes, registryPiece, approval, selection, features } = {}) {
  const scope = approval?.piece;
  if (approval?.verified !== true || !scope || scope.district !== registryPiece?.districtCode
    || scope.route !== registryPiece?.roadNo || scope.control !== registryPiece?.csNo) {
    return { status: "unverified_piece" };
  }

  const pavement = previewRoadnetCsv("pavement", pavementBytes, registryPiece);
  if (!pavement.valid || pavement.issues.length) return { status: "unreviewed_pavement" };
  const rows = pavement.rows.filter(row => row.startMm === scope.fromMm && row.endMm === scope.toMm);
  if (rows.length !== 1) return { status: "unmatched_inventory_piece" };
  const row = rows[0];
  const result = previewExactHighwayPiece({
    piece: scope, verified: true, structure: approval.structure,
    lanes: { total: row.laneTotal, left: row.laneLeft, right: row.laneRight },
  }, features, selection);
  if (result.status !== "preview") return result;

  const { side, travel, laneCount, featureId, revision, coordinates } = result;
  return {
    status: "preview",
    feature: { type: "Feature", id: featureId,
      properties: { ...scope, side, travel, laneCount, revision },
      geometry: { type: "LineString", coordinates } },
  };
}
