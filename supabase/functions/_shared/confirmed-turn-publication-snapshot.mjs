// Shared server revision contract; no runtime caller or provider lookup is registered.
import { authoritativePrivateTurnContext } from "../hdms-split-detour-drafts/turn-actions.ts";
import { buildTurnContext, validateConfirmedTurnBatch } from "../../../lib/confirmed-turn-storage-reference.ts";

const digest = async string => [...new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(string)))]
  .map(b=>b.toString(16).padStart(2,"0")).join("");
const actions = new Set(["LEFT","RIGHT","BEAR_LEFT","BEAR_RIGHT","U_TURN","ROUNDABOUT"]);

/**
 * extractExplicitPublicSteps must use the same existing numbered public guidance; no fallback advice,
 * next-route inference, display-position ordinals or protocol from the browser.
 * Dedicated explicit trace and equal public/private geometry are required by the DB adapter.
 */
export function createConfirmedTurnSnapshotResolver(extractExplicitPublicSteps) {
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
    const publicSteps=await extractExplicitPublicSteps(publicRow,key.direction);
    if (!Array.isArray(publicSteps) || !publicSteps.length || publicSteps.length>100) return null;
    const seen=new Set();
    const canonical=[];
    for (const step of publicSteps) {
      if (!step || !Number.isSafeInteger(step.number) || step.number<1 || step.number>100 || seen.has(step.number) ||
          typeof step.instruction !== "string" || !step.instruction.trim() || step.instruction.length>500 ||
          !actions.has(step.maneuver)) return null;
      seen.add(step.number);
      canonical.push({number:step.number,maneuver:step.maneuver,instruction:step.instruction});
    }
    canonical.sort((a,b)=>a.number-b.number);
    const revision=await digest(JSON.stringify(["HDMS_PUBLIC_CONFIRMED_TURNS_V1",key.routeId,key.direction,
      publicRow.geometry_revision,publicRow.explicit_line,canonical]));
    return {
      context:{...key,revision,state:"PUBLISHED",guidance:canonical.map(step=>({...step,id:`P_${revision.slice(0,32)}_${step.number}`}))},
      staff:{status:"CURRENT",confirmation:"VERIFIED",draftId:staffRow.id,direction:key.direction,contextFingerprint,
        guidance:authoritative.steps.filter(s=>actions.has(s.maneuver)).map(s=>({...s,id:stepId(s.number)})),turns:verified.turns},
    };
  };
}
