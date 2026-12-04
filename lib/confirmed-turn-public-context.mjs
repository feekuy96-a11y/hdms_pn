// Citizen/Edge share exactly one current-direction public coordinate revision.
import { cleanPublicDetourAdvice, splitDetourAdviceByDirection } from "./detour-directional-guidance.ts";
import { isDetourDirectionAllowed, parseDetourAdvice, presentSavedDetourStep } from "./detour-presentation.ts";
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


export async function buildExactPublishedTurnContext(publicRow,key) {
  if (publicRow.id!==key.routeId ||
      !Number.isSafeInteger(publicRow.geometry_revision) || publicRow.geometry_revision<1 ||
      !Array.isArray(publicRow.explicit_line) ||
      publicRow.explicit_line.length<2 || publicRow.explicit_line.length>4000 ||
      !publicRow.explicit_line.every(p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite))) return null;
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
  return {...key,revision,state:"PUBLISHED",guidance:canonical.map(step=>({...step,id:`P_${revision.slice(0,32)}_${step.number}`}))};
}
