// Unmounted owner-only preparation: one current A/B scope, not a public lookup.
import { buildTurnContext } from "../../../lib/confirmed-turn-storage-reference.ts";
import { bindStaffFingerprint } from "./confirmed-turn-publication-postgres.mjs";

const id=/^[\w-]{1,64}$/;
const draft=/^D2-[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i;
const hash=/^[a-f\d]{64}$/;
const kinds=new Set(["LEFT","RIGHT","BEAR_LEFT","BEAR_RIGHT","U_TURN","ROUNDABOUT"]);
const validVersion=(x,min)=>Number.isSafeInteger(x)&&x>=min&&x<Number.MAX_SAFE_INTEGER;
const sameLine=(a,b)=>Array.isArray(a)&&Array.isArray(b)&&a.length===b.length&&a.length>=2&&a.length<=4000&&
  a.every((p,i)=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&Array.isArray(b[i])&&
    b[i].length===2&&b[i][0]===p[0]&&b[i][1]===p[1]);

export async function prepareOwnerFocusSave({owner,scope,store}) {
  if (!owner || !scope || typeof scope!=="object" || Object.keys(scope).length!==3 ||
      typeof scope.routeId!=="string" || !id.test(scope.routeId) ||
      typeof scope.draftId!=="string" || !draft.test(scope.draftId) ||
      (scope.direction!=="FORWARD" && scope.direction!=="REVERSE")) return {status:"invalid"};
  const key={routeId:scope.routeId,draftId:scope.draftId,direction:scope.direction};
  try {
    return await store.transaction({isolation:"REPEATABLE READ",readOnly:true},async tx=>{
      if (!await tx.authorizeOwnerScope(owner,key)) return {status:"denied"};
      // No row locks or public reads outside this snapshot. Unconfigured transport stays closed.
      const v=await tx.readCurrent(key);
      if (!v || !validVersion(v.draftVersion,1) || !validVersion(v.receiptVersion,0))
        return {status:"conflict"};
      const {publicContext,authoritative,publicLine,witness}=v;
      if (publicContext?.state!=="PUBLISHED" || publicContext.routeId!==key.routeId ||
          publicContext.direction!==key.direction || typeof publicContext.revision!=="string" ||
          !hash.test(publicContext.revision) || authoritative?.routeId!==key.draftId ||
          authoritative.direction!==key.direction || !sameLine(publicLine,authoritative.line)) return {status:"conflict"};
      const raw=await buildTurnContext(authoritative);
      const bound=await bindStaffFingerprint(witness,raw.contextFingerprint);
      if (!bound || !Array.isArray(publicContext.guidance) || publicContext.guidance.length>100) return {status:"conflict"};
      const steps=publicContext.guidance.flatMap(s=>{
        const p=authoritative.steps.find(x=>x.number===s.number);
        if (!p || p.instruction!==s.instruction || !kinds.has(s.maneuver) ||
            p.maneuver!==s.maneuver || typeof s.id!=="string" || !id.test(s.id)) return [];
        return [{publicStepId:s.id,staffStepId:raw.stepId(p.number),number:p.number,
          instruction:p.instruction,maneuver:p.maneuver}];
      });
      // Report nothing from the server-owned witness or raw staff history.
      return {status:"ready",scope:key,publicRevision:publicContext.revision,boundStaffFingerprint:bound,
        expectedDraftVersion:v.draftVersion,expectedReceiptVersion:v.receiptVersion,steps};
    });
  } catch { return {status:"unavailable"}; }
}
