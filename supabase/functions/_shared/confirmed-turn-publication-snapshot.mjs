// Shared server revision contract; no runtime caller or provider lookup is registered.
import { buildExactPublishedTurnContext } from "../../../lib/confirmed-turn-public-context.mjs";
export { exactPublishedGuidance } from "../../../lib/confirmed-turn-public-context.mjs";
import { authoritativePrivateTurnContext } from "../hdms-split-detour-drafts/turn-actions.ts";
import { buildTurnContext, validateConfirmedTurnBatch } from "../../../lib/confirmed-turn-storage-reference.ts";

const actions = new Set(["LEFT","RIGHT","BEAR_LEFT","BEAR_RIGHT","U_TURN","ROUNDABOUT"]);

/**
 * Use the same existing numbered public guidance and full selected-direction revision; no fallback
 * advice, inferred reverse, or caller-supplied step numbers.
 * Dedicated explicit trace and equal public/private geometry are required by the DB adapter.
 */
export function createConfirmedTurnSnapshotResolver() {
  return async ({ key, publicRow, staffRow }) => {
    if (publicRow.id !== key.routeId || staffRow.status !== "DRAFT" || typeof staffRow.guidance !== "string") return null;
    const privateDirection = key.direction === "FORWARD" ? "ab" : "ba";
    const details = { line:staffRow.line,guidance:staffRow.guidance,turnContextRevision:staffRow.turn_context_revision??1,
      confirmedTurns:staffRow.confirmed_turns };
    const authoritative=authoritativePrivateTurnContext({detourId:staffRow.id,revision:1,
      shared:{mode:staffRow.mode,status:staffRow.status},details:{[privateDirection]:details}},privateDirection);
    if (!authoritative || details.confirmedTurns?.status !== "CURRENT") return null;
    const {contextFingerprint,stepId} = await buildTurnContext(authoritative);
    let verified;
    try { verified=await validateConfirmedTurnBatch(authoritative,details.confirmedTurns.batch); }
    catch { return null; }
    const context=await buildExactPublishedTurnContext(publicRow,key);
    if (!context)return null;
    return {
      context,
      staff:{status:"CURRENT",confirmation:"VERIFIED",draftId:staffRow.id,direction:key.direction,contextFingerprint,
        guidance:authoritative.steps.filter(s=>actions.has(s.maneuver)).map(s=>({...s,id:stepId(s.number)})),turns:verified.turns},
    };
  };
}
