// Draft-only transport contract. The injected store must verify the caller’s exact
// route/direction and provide one serializable transaction. No publication method.
import { exactPublishedGuidance } from "../../../lib/confirmed-turn-public-context.mjs";
import { buildTurnContext, preserveConfirmedTurns } from "../../../lib/confirmed-turn-storage-reference.ts";

export async function privateFocusCheckpoint({owner, scope, change, store}) {
  if (!owner) return {status:"denied"};
  if (typeof scope?.routeId!=="string" || !/^[\w-]{1,64}$/.test(scope.routeId) ||
      !["FORWARD","REVERSE"].includes(scope.direction)) return {status:"invalid"};
  const key={routeId:scope.routeId,direction:scope.direction};
  if (change!==undefined && (!change || !Number.isSafeInteger(change.slotVersion) || change.slotVersion<0 || change.slotVersion>=Number.MAX_SAFE_INTEGER ||
      typeof change.contextFingerprint!=="string" || !/^[a-f0-9]{64}$/.test(change.contextFingerprint) ||
      !Number.isSafeInteger(change.number) || !Array.isArray(change.coordinate))) return {status:"invalid"};
  try {
    return await store.transaction({isolation:change===undefined?"REPEATABLE READ":"SERIALIZABLE",readOnly:change===undefined},async tx=>{
      if (!await tx.authorizeOwnerScope(owner,key)) return {status:"denied"};
      const row=await tx.readEligibleRoute(key);
      const guidance=row?.id===key.routeId && row.is_active===true && !row.deleted_at &&
        exactPublishedGuidance(row,key.direction);
      if (!guidance?.steps.length) return {status:"unavailable"};
      const context={...key,routeRevision:row.geometry_revision,line:row.explicit_line,...guidance};
      const {contextFingerprint,stepId}=await buildTurnContext(context);
      const slot=await tx.readPrivateSlot(key);
      if (!slot || !Number.isSafeInteger(slot.version) || slot.version<0 ||
          !!slot.saved!==(slot.version>0)) return {status:"unavailable"};
      const {confirmedTurns:current}=await preserveConfirmedTurns(context,{},slot.saved??undefined);
      if (change===undefined) return {
        status:"ready", contextFingerprint, slotVersion:slot.version,
        steps:context.steps, turns:current?.status==="CURRENT"?current.batch.turns:[],
        stale:current?.status==="STALE",
      };

      if (change.contextFingerprint!==contextFingerprint || change.slotVersion!==slot.version ||
          current?.status==="STALE") return {status:"conflict"};
      const prior=current?.batch.turns??[];
      const point={id:stepId(change.number),number:change.number,coordinate:change.coordinate};
      let next;
      try {
        ({confirmedTurns:next}=await preserveConfirmedTurns(context,{},current,{
          ...key,version:1,contextFingerprint,confirmation:"VERIFIED",
          turns:[...prior.filter(t=>t.number!==point.number),point].sort((a,b)=>a.number-b.number)
        }));
      } catch { return {status:"invalid"}; }
      const version=await tx.compareAndSavePrivateSlot(key,slot.version,next);
      if (version!==slot.version+1) throw Error("private_slot_commit_unconfirmed");
      return {status:"saved",slotVersion:version};
    });
  } catch { return {status:"unavailable"}; }
}

