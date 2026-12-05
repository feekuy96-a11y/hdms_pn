// Inactive reference contract. Do not feed it browser assertions, generic draft
// responses or cached publication receipts. No application entry point imports it.
type Direction = "FORWARD" | "REVERSE";
type Point = readonly [longitude: number, latitude: number];
type Maneuver = "LEFT" | "RIGHT" | "BEAR_LEFT" | "BEAR_RIGHT" | "U_TURN" | "ROUNDABOUT";
type Step = { id: string; number: number; maneuver: Maneuver; instruction: string };
type SavedPoint = { id: string; number: number; coordinate: Point };

export type PublishedTurnContext = {
  routeId: string;
  direction: Direction;
  /** Canonical fingerprint of this published direction's exact guidance and ordered geometry. */
  revision: string;
  state: "PUBLISHED";
  guidance: readonly Step[];
};

/** Trusted staff-side adapter only: from the CURRENT, revalidated #232 read. */
export type VerifiedStaffTurnRead = {
  status: "CURRENT" | "STALE";
  confirmation: "VERIFIED";
  draftId: string;
  direction: Direction;
  contextFingerprint: string;
  guidance: readonly Step[];
  turns: readonly SavedPoint[];
};

/** Trusted server-side editorial state. A matching ID, date or ordinal does not imply review. */
export type ReviewedTurnAssociation = {
  status: "REVIEWED" | "WITHDRAWN";
  routeId: string;
  direction: Direction;
  publicRevision: string;
  draftId: string;
  staffFingerprint: string;
  /** Exact selection of the previously verified bindings the reviewer chose to publish. */
  approved: readonly { staffStepId: string; publicStepId: string; coordinate: Point }[];
};

export type PublicTurnProjection = {
  version: 1;
  routeId: string;
  direction: Direction;
  revision: string;
  turns: readonly SavedPoint[];
};

const maneuvers = new Set<string>(["LEFT", "RIGHT", "BEAR_LEFT", "BEAR_RIGHT", "U_TURN", "ROUNDABOUT"]);
const fingerprint = (v: unknown): v is string => typeof v === "string" && /^[a-f0-9]{64}$/.test(v);
const stepId = (v: unknown): v is string => typeof v === "string" && /^[\w-]{1,64}$/.test(v);
const direction = (v: unknown): v is Direction => v === "FORWARD" || v === "REVERSE";
const object = (v: unknown): v is Record<string, unknown> => Boolean(v) && typeof v === "object" && !Array.isArray(v);
const keys = (v: Record<string, unknown>, allowed: readonly string[]) =>
  Object.keys(v).length === allowed.length && allowed.every(key => Object.hasOwn(v, key));
const coord = (v: unknown): v is Point => Array.isArray(v) && v.length === 2 &&
  typeof v[0] === "number" && Number.isFinite(v[0]) && Math.abs(v[0]) <= 180 &&
  typeof v[1] === "number" && Number.isFinite(v[1]) && Math.abs(v[1]) <= 85 && (v[0] !== 0 || v[1] !== 0);
const ordinal = (v: unknown): v is number => typeof v === "number" && Number.isSafeInteger(v) && v >= 1 && v <= 100;
const copy = (point: Point): Point => [point[0], point[1]];

function index(steps: readonly Step[]) {
  if (!Array.isArray(steps) || steps.length > 100) return null;
  const ids = new Map<string, Step>();
  const numbers = new Set<number>();
  for (const step of steps) {
    if (!step || !stepId(step.id) || !ordinal(step.number) || !maneuvers.has(step.maneuver) ||
        typeof step.instruction !== "string" || !step.instruction.trim() || step.instruction.length > 500 ||
        ids.has(step.id) || numbers.has(step.number)) return null;
    ids.set(step.id, step);
    numbers.add(step.number);
  }
  return ids;
}

const contextOK = (v: PublishedTurnContext) => v?.state === "PUBLISHED" &&
  stepId(v.routeId) && direction(v.direction) && fingerprint(v.revision);

/** Empty/null is intentional: the existing guidance is not deleted or synthesized. */
export function projectPublicConfirmedTurns(
  context: PublishedTurnContext, staff: VerifiedStaffTurnRead | null, review: ReviewedTurnAssociation | null,
): PublicTurnProjection | null {
  if (!contextOK(context) || staff?.status !== "CURRENT" || staff.confirmation !== "VERIFIED" ||
      review?.status !== "REVIEWED" || !staff.draftId || staff.draftId === context.routeId ||
      review.routeId !== context.routeId || review.direction !== context.direction ||
      staff.direction !== context.direction || review.publicRevision !== context.revision ||
      review.draftId !== staff.draftId || !fingerprint(staff.contextFingerprint) ||
      review.staffFingerprint !== staff.contextFingerprint || !Array.isArray(review.approved) ||
      !review.approved.length || review.approved.length > 60 || !Array.isArray(staff.turns) || staff.turns.length > 60) return null;

  const publicSteps = index(context.guidance);
  const staffSteps = index(staff.guidance);
  if (!publicSteps || !staffSteps) return null;
  const saved = new Map<string, SavedPoint>();
  for (const point of staff.turns) {
    if (!point || !coord(point.coordinate) || saved.has(point.id) || staffSteps.get(point.id)?.number !== point.number) return null;
    saved.set(point.id, point);
  }
  const usedPublic = new Set<string>();
  const usedStaff = new Set<string>();
  const turns: SavedPoint[] = [];
  for (const item of review.approved) {
    if (!item) return null;
    const before = staffSteps.get(item.staffStepId);
    const after = publicSteps.get(item.publicStepId);
    const point = saved.get(item.staffStepId);
    if (!before || !after || !point || before.number !== after.number || before.maneuver !== after.maneuver ||
        before.instruction !== after.instruction || !coord(item.coordinate) ||
        item.coordinate[0] !== point.coordinate[0] || item.coordinate[1] !== point.coordinate[1] ||
        usedStaff.has(before.id) || usedPublic.has(after.id)) return null;
    usedStaff.add(before.id);
    usedPublic.add(after.id);
    turns.push({ id: after.id, number: after.number, coordinate: copy(point.coordinate) });
  }
  return { version: 1, routeId: context.routeId, direction: context.direction, revision: context.revision,
    turns: turns.sort((a, b) => a.number - b.number) };
}

/** The only proposed browser adapter. Never fall back to inferred markers.
 * Labels come from visible guidance, not from private metadata or the wire. */
export function readPublicConfirmedTurns(
  data: unknown, context: PublishedTurnContext, mode: "FOCUS" | "DIRECT" | "OVERVIEW" | "CLOSED",
): { version: 1; routeId: string; direction: Direction; confirmation: "VERIFIED";
    turns: readonly (Step & { coordinate: Point })[] } | null {
  if ((mode !== "FOCUS" && mode !== "DIRECT") || !contextOK(context) || !object(data) ||
      !keys(data, ["version", "routeId", "direction", "revision", "turns"]) || data.version !== 1 ||
      data.routeId !== context.routeId || data.direction !== context.direction || data.revision !== context.revision ||
      !Array.isArray(data.turns) || data.turns.length < 1 || data.turns.length > 60) return null;
  const steps = index(context.guidance);
  if (!steps) return null;
  const seen = new Set<string>();
  const turns: (Step & { coordinate: Point })[] = [];
  for (const row of data.turns) {
    if (!object(row) || !keys(row, ["id", "number", "coordinate"]) || !stepId(row.id) || !coord(row.coordinate) ||
        seen.has(row.id)) return null;
    const step = steps.get(row.id);
    if (!step || step.number !== row.number) return null;
    seen.add(row.id);
    turns.push({ id: step.id, number: step.number, maneuver: step.maneuver, instruction: step.instruction,
      coordinate: copy(row.coordinate) });
  }
  return { version: 1, routeId: context.routeId, direction: context.direction, confirmation: "VERIFIED",
    turns: turns.sort((a, b) => a.number - b.number) };
}
