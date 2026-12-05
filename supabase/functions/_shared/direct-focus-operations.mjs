// Direct published-route Focus source. No live endpoint, credentials, grants or settings.
import { buildExactPublishedTurnContext } from "../../../lib/confirmed-turn-public-context.mjs";
import { buildTurnContext, validateConfirmedTurnBatch } from "../../../lib/confirmed-turn-storage-reference.ts";
import { projectPublicConfirmedTurns } from "../../../lib/public-confirmed-turn-projection.ts";
import { bindStaffFingerprint } from "./confirmed-turn-publication-postgres.mjs";

const reId=/^[\w-]{1,64}$/;
const isDirection=k=>k==="FORWARD"||k==="REVERSE";
const isVersion=n=>Number.isSafeInteger(n)&&n>=0&&n<Number.MAX_SAFE_INTEGER;
const isPoint=p=>Array.isArray(p)&&p.length===2&&p.every(Number.isFinite)&&
  Math.abs(p[0])<=180&&Math.abs(p[1])<=85&&(p[0]!==0||p[1]!==0);
const exact=(value,keys)=>value&&typeof value==="object"&&Object.keys(value).length===keys.length&&keys.every(k=>Object.hasOwn(value,k));
const relevant=k=>typeof k?.routeId==="string"&&reId.test(k.routeId)&&isDirection(k.direction);
const viewKey=k=>({routeId:k.routeId,direction:k.direction});

async function current(tx,scope) {
  const row=await tx.readExactPublishedRoute(scope);
  if (!row || row.is_active!==true || row.deleted_at) return null;
  const published=await buildExactPublishedTurnContext(row,scope);
  if(!published)return null;
  const witness=await tx.readEligibilityWitness(scope);
  // Bind preview/review to real transaction-derived history, never geometry revision alone.
  const issue=await bindStaffFingerprint(witness,published.revision);
  if(!issue)return null;
  const persisted=await tx.readDirectSlotAndReceipt(scope);
  // 0/0 represents observed absence, not a partial or hidden existing row.
  if (!persisted || !isVersion(persisted.slotVersion) || !isVersion(persisted.receiptVersion) ||
      (!persisted.slot)!==(!persisted.receipt) || !!persisted.slot!==(persisted.slotVersion>0) ||
      !!persisted.receipt!==(persisted.receiptVersion>0)) return null;
  return {row,published,witness,issue,...persisted};
}

async function staffContext(s,slotId) {
  const row=s.row,c=s.published;
  const authoritative={routeId:slotId,direction:c.direction,routeRevision:row.geometry_revision,
    sourceAdvice:row.description,line:row.explicit_line,steps:c.guidance.map(({number,instruction,maneuver})=>({number,instruction,maneuver}))};
  const raw=await buildTurnContext(authoritative);
  const bound=await bindStaffFingerprint(s.witness,raw.contextFingerprint);
  if (!bound)return null;
  const staff={draftId:slotId,direction:c.direction,status:"CURRENT",confirmation:"VERIFIED",
    contextFingerprint:bound,guidance:authoritative.steps.map(p=>({...p,id:raw.stepId(p.number)}))};
  return {authoritative,raw,staff};
}

async function validatedPrevious(s,ctx) {
  if (!s.slot) return [];
  return (await validateConfirmedTurnBatch(ctx.authoritative,s.slot.batch)).turns;
}

export function createDirectFocusOperations({makeSlotId=()=>`FT-${crypto.randomUUID()}`}={}) {
  return {
    async prepare({owner,scope,store}) {
      if(!owner||!exact(scope,["routeId","direction"])||!relevant(scope))return {status:"invalid"};
      try {
        return await store.transaction({isolation:"REPEATABLE READ",readOnly:true},async tx=>{
          if(!await tx.authorizeOwnerScope(owner,scope))return {status:"denied"};
          const s=await current(tx,scope);
          if(!s)return {status:"conflict"};
          return {status:"ready",scope,publicRevision:s.published.revision,boundStaffFingerprint:s.issue,
            expectedDraftVersion:s.slotVersion,expectedReceiptVersion:s.receiptVersion,
            steps:s.published.guidance.map(({id,number,instruction,maneuver})=>({publicStepId:id,number,instruction,maneuver}))};
        });
      } catch {return {status:"unavailable"};}
    },
    async save({enabled,owner,command,store}) {
      if(enabled!==true||!store)return {status:"unavailable"};
      if(!owner)return {status:"denied"};
      if(!exact(command,["routeId","direction","publicStepId","maneuver","coordinate","publicRevision",
          "boundStaffFingerprint","expectedDraftVersion","expectedReceiptVersion"])||!relevant(command)||
          !isPoint(command.coordinate)||!isVersion(command.expectedDraftVersion)||!isVersion(command.expectedReceiptVersion))
        return {status:"invalid"};
      const v={...command,coordinate:[...command.coordinate]},scope=viewKey(v);
      try {
        return await store.transaction({isolation:"SERIALIZABLE",readOnly:false},async tx=>{
          if(!await tx.authorizeOwnerScope(owner,scope))return {status:"denied"};
          const s=await current(tx,scope);
          if(!s||s.published.revision!==v.publicRevision||s.issue!==v.boundStaffFingerprint||
             s.slotVersion!==v.expectedDraftVersion||s.receiptVersion!==v.expectedReceiptVersion)return {status:"conflict"};
          const step=s.published.guidance.find(x=>x.id===v.publicStepId);
          if(!step||step.maneuver!==v.maneuver)return {status:"invalid"};
          const slotId=s.slot?.id??makeSlotId();
          if(typeof slotId!=="string"||!/^FT-[0-9a-f-]{36}$/.test(slotId))return {status:"unavailable"};
          const ctx=await staffContext(s,slotId);
          if(!ctx)return {status:"conflict"};
          let old;
          // Preserve unrelated verified stored points; incompatible vectors must not be silently erased.
          try {old=await validatedPrevious(s,ctx);}
          catch {return {status:"conflict"};}
          const point={id:ctx.raw.stepId(step.number),number:step.number,coordinate:v.coordinate};
          let batch;
          try {
            batch=await validateConfirmedTurnBatch(ctx.authoritative,{version:1,routeId:slotId,direction:scope.direction,
              contextFingerprint:ctx.raw.contextFingerprint,confirmation:"VERIFIED",
              turns:[...old.filter(t=>t.id!==point.id),point].sort((a,b)=>a.number-b.number)});
          } catch {return {status:"invalid"};}
          const validPrior=projectPublicConfirmedTurns(s.published,{...ctx.staff,turns:old},s.receipt);
          const approved=(validPrior?s.receipt.approved:[]).filter(x=>x.publicStepId!==step.id&&x.staffStepId!==point.id);
          const receipt={status:"REVIEWED",...scope,draftId:slotId,publicRevision:s.published.revision,
            staffFingerprint:ctx.staff.contextFingerprint,approved:[...approved,{publicStepId:step.id,staffStepId:point.id,coordinate:v.coordinate}]};
          if(!projectPublicConfirmedTurns(s.published,{...ctx.staff,turns:batch.turns},receipt))return {status:"conflict"};
          const result=await tx.commitDirectBoth({scope,slot:{id:slotId,batch},receipt,
            expectedSlotVersion:s.slotVersion,expectedReceiptVersion:s.receiptVersion});
          if(result?.draftVersion!==s.slotVersion+1||result?.receiptVersion!==s.receiptVersion+1)
            throw Error("atomic_direct_commit_not_confirmed");
          return {status:"published",draftVersion:result.draftVersion,receiptVersion:result.receiptVersion};
        });
      } catch {return {status:"reopen"};}
    },
    async publicRead({scope,revision,store}) {
      if(!relevant(scope)||typeof revision!=="string")return null;
      try {
        return await store.transaction({isolation:"REPEATABLE READ",readOnly:true},async tx=>{
          const s=await current(tx,viewKey(scope));
          if(!s?.slot||s.published.revision!==revision)return null;
          const ctx=await staffContext(s,s.slot.id);
          if(!ctx)return null;
          const turns=await validatedPrevious(s,ctx);
          return projectPublicConfirmedTurns(s.published,{...ctx.staff,turns},s.receipt);
        });
      } catch {return null;}
    },
  };
}
