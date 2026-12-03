// Shared server revision contract; no runtime caller or provider lookup is registered.
import { cleanPublicDetourAdvice, splitDetourAdviceByDirection } from "../../../lib/detour-directional-guidance.ts";
import { isDetourDirectionAllowed, parseDetourAdvice, presentSavedDetourStep } from "../../../lib/detour-presentation.ts";
import { authoritativePrivateTurnContext } from "../hdms-split-detour-drafts/turn-actions.ts";
import { buildTurnContext, validateConfirmedTurnBatch } from "../../../lib/confirmed-turn-storage-reference.ts";

const digest = async string => [...new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(string)))]
  .map(b=>b.toString(16).padStart(2,"0")).join("");
const maneuvers = new Map([
  ["turn_left","LEFT"],["turn_right","RIGHT"],["slight_left","BEAR_LEFT"],["slight_right","BEAR_RIGHT"],
  ["uturn","U_TURN"],["roundabout","ROUNDABOUT"],
]);
const actions = new Set(maneuvers.values());

export function exactPublishedGuidance(publicRow,direction) {
  if (!isDetourDirectionAllowed(publicRow.direction_mode,direction) ||
      typeof publicRow.description !== "string" || publicRow.description.length>40000) return null;
  const parts=splitDetourAdviceByDirection(publicRow.description,publicRow.direction_mode);
  const raw=direction==="FORWARD"?parts.forwardText:parts.reverseText;
  if (!raw || /^(ยังไม่มีคำแนะนำ|เส้นทางเลี่ยงนี้เปิดใช้งานเฉพาะ)/.test(raw)) return null;
  const sourceAdvice=cleanPublicDetourAdvice(raw);
  const {steps:rawSteps}=parseDetourAdvice(sourceAdvice);
  if (rawSteps.length>100) return null;
  const steps=rawSteps.map((instruction,index)=>{
    // Identical displayed ordinal as citizen getDetourTimelinePresentation.
    // A positional ordinal is never persisted alone or allowed to cross revision changes.
    const number=index+1;
    return {number,instruction,maneuver:maneuvers.get(presentSavedDetourStep(instruction,number).iconType)};
  }).filter(step=>step.maneuver!==undefined);
  return {sourceAdvice,steps};
}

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
    const selected=exactPublishedGuidance(publicRow,key.direction);
    const publicSteps=selected?.steps;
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
      publicRow.geometry_revision,publicRow.explicit_line,selected.sourceAdvice,canonical]));
    return {
      context:{...key,revision,state:"PUBLISHED",guidance:canonical.map(step=>({...step,id:`P_${revision.slice(0,32)}_${step.number}`}))},
      staff:{status:"CURRENT",confirmation:"VERIFIED",draftId:staffRow.id,direction:key.direction,contextFingerprint,
        guidance:authoritative.steps.filter(s=>actions.has(s.maneuver)).map(s=>({...s,id:stepId(s.number)})),turns:verified.turns},
    };
  };
}
