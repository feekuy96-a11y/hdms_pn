// Unmounted owner command; no runtime caller or production transport is installed by this draft.
import { buildTurnContext, validateConfirmedTurnBatch } from "../../../lib/confirmed-turn-storage-reference.ts";
import { projectPublicConfirmedTurns } from "../../../lib/public-confirmed-turn-projection.ts";
import { bindStaffFingerprint } from "./confirmed-turn-publication-postgres.mjs";

const kinds = new Set(["LEFT","RIGHT","BEAR_LEFT","BEAR_RIGHT","U_TURN","ROUNDABOUT"]);
const id = /^[\w-]{1,64}$/;
const draft = /^D2-[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i;
const hash = /^[a-f\d]{64}$/;
const safe = value => Number.isSafeInteger(value) && value >= 0 && value < Number.MAX_SAFE_INTEGER;
const wireKeys = ["routeId","draftId","direction","publicStepId","staffStepId","maneuver","coordinate",
  "publicRevision","boundStaffFingerprint","expectedDraftVersion","expectedReceiptVersion"];
const coordinateOK = coordinate => Array.isArray(coordinate) && coordinate.length === 2 &&
  coordinate.every(Number.isFinite) && Math.abs(coordinate[0]) <= 180 && Math.abs(coordinate[1]) <= 85 &&
  (coordinate[0] !== 0 || coordinate[1] !== 0);
const valid = v => v && typeof v === "object" && Object.keys(v).length === wireKeys.length &&
  wireKeys.every(k=>Object.hasOwn(v,k)) && typeof v.routeId==="string" && id.test(v.routeId) &&
  typeof v.draftId==="string" && draft.test(v.draftId) && (v.direction==="FORWARD" || v.direction==="REVERSE") &&
  typeof v.publicStepId==="string" && id.test(v.publicStepId) &&
  typeof v.staffStepId==="string" && id.test(v.staffStepId) &&
  kinds.has(v.maneuver) && coordinateOK(v.coordinate) &&
  typeof v.publicRevision==="string" && hash.test(v.publicRevision) &&
  typeof v.boundStaffFingerprint==="string" && hash.test(v.boundStaffFingerprint) &&
  safe(v.expectedDraftVersion) && v.expectedDraftVersion>0 && safe(v.expectedReceiptVersion);
const exactLine = (a,b) => Array.isArray(a) && Array.isArray(b) && a.length===b.length &&
  a.length>=2 && a.length<=4000 && a.every((p,i)=>coordinateOK(p) && coordinateOK(b[i]) &&
    p[0]===b[i][0] && p[1]===b[i][1]);

/**
 * store.transaction must commit both writes atomically, never retry uncertain commits.
 * tx.authorizeOwnerScope must independently verify authenticated owner and exact association.
 * tx.readCurrentForUpdate obtains canonical citizen and private context, previous state,
 * version/receipt and transaction-bound monotonic witness; none may be browser-supplied.
 * tx.commitBoth uses two CAS predicates in the same transaction and never accepts partial success.
 * 'owner' is authenticated server context, not a client request field.
 */
export async function saveVerifiedFocusTurn({enabled,owner,command,store}) {
  if (enabled!==true || !store) return {status:"unavailable"};
  if (!owner) return {status:"denied"};
  if (!valid(command)) return {status:"invalid"};
  const v={...command,coordinate:[...command.coordinate]};
  const scope={routeId:v.routeId,draftId:v.draftId,direction:v.direction};
  try {
    return await store.transaction({isolation:"SERIALIZABLE",readOnly:false}, async tx=>{
      if (!await tx.authorizeOwnerScope(owner,scope)) return {status:"denied"};
      const snapshot=await tx.readCurrentForUpdate(scope);
      if (!snapshot || snapshot.draftVersion!==v.expectedDraftVersion ||
          snapshot.receiptVersion!==v.expectedReceiptVersion) return {status:"conflict"};
      const {publicContext,authoritative,publicLine,previous,receipt,witness}=snapshot;
      if (publicContext?.routeId!==v.routeId || publicContext.direction!==v.direction ||
          publicContext.revision!==v.publicRevision || authoritative?.routeId!==v.draftId ||
          authoritative.direction!==v.direction || !exactLine(publicLine,authoritative.line)) return {status:"conflict"};

      const raw=await buildTurnContext(authoritative);
      const bound=await bindStaffFingerprint(witness,raw.contextFingerprint);
      if (!bound || bound!==v.boundStaffFingerprint) return {status:"conflict"};

      const right=publicContext.guidance.find(step=>step.id===v.publicStepId);
      const left=right && authoritative.steps.find(step=>step.number===right.number);
      if (!right || !left || raw.stepId(left.number)!==v.staffStepId ||
          right.maneuver!==v.maneuver || left.maneuver!==v.maneuver ||
          right.instruction!==left.instruction) return {status:"invalid"};
      // Never discard stale/damaged unrelated saved points during this single-point operation.
      const hasPrevious=previous && previous.status!=="CLEARED";
      if (hasPrevious && previous.status!=="CURRENT") return {status:"conflict"};
      let former;
      try { if (hasPrevious) former=await validateConfirmedTurnBatch(authoritative,previous.batch); }
      catch { return {status:"conflict"}; }
      const old=former?.turns??[];
      const placement={id:v.staffStepId,number:left.number,coordinate:v.coordinate};
      let verified;
      try {
        verified=await validateConfirmedTurnBatch(authoritative,{version:1,routeId:v.draftId,direction:v.direction,
          confirmation:"VERIFIED",contextFingerprint:raw.contextFingerprint,
          turns:[...old.filter(p=>p.id!==placement.id),placement].sort((a,b)=>a.number-b.number)});
      } catch { return {status:"invalid"}; }

      const staff={status:"CURRENT",confirmation:"VERIFIED",draftId:v.draftId,direction:v.direction,
        contextFingerprint:bound,
        guidance:authoritative.steps.filter(step=>kinds.has(step.maneuver)).map(step=>({...step,id:raw.stepId(step.number)})),turns:old};
      // Retain only previously *published* points proven current. Do not promote other confirmed drafts.
      const projectedBefore=projectPublicConfirmedTurns(publicContext,staff,receipt);
      const approved=(projectedBefore ? receipt.approved : []).filter(item=>
        item.publicStepId!==v.publicStepId && item.staffStepId!==v.staffStepId);
      const nextReceipt={status:"REVIEWED",routeId:v.routeId,direction:v.direction,publicRevision:v.publicRevision,
        staffFingerprint:bound,draftId:v.draftId,approved:[...approved,{
          publicStepId:v.publicStepId,staffStepId:v.staffStepId,coordinate:v.coordinate,
        }]};
      const projected=projectPublicConfirmedTurns(publicContext,{...staff,turns:verified.turns},nextReceipt);
      if (!projected || !projected.turns.some(t=>t.id===v.publicStepId)) return {status:"conflict"};
      const committed=await tx.commitBoth({scope,draftVersion:v.expectedDraftVersion,receiptVersion:v.expectedReceiptVersion,
        state:{status:"CURRENT",batch:verified},receipt:nextReceipt});
      if (committed?.draftVersion!==v.expectedDraftVersion+1 || committed?.receiptVersion!==v.expectedReceiptVersion+1)
        throw Error("atomic_save_not_confirmed");
      // Returned after store.transaction commits. Citizen reuses the ordinary #309 no-store reader.
      return {status:"published",draftVersion:committed.draftVersion,receiptVersion:committed.receiptVersion};
    });
  } catch {
    // An uncertain COMMIT cannot be treated as failure and transparently tried again with old revisions.
    return {status:"reopen"};
  }
}
