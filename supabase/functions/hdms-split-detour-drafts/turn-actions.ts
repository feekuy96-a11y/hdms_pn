import { parseDetourAdvice, presentSavedDetourStep } from "../../../lib/detour-presentation.ts";
import {
  buildTurnContext, validateConfirmedTurnBatch, type AuthoritativeDirection, type StoredTurnState,
} from "../../../lib/confirmed-turn-storage-reference.ts";

const allowed = new Set(["readTurnDraft","confirmTurnDraft","clearTurnDraft"]);
const draftId = /^D2-[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const opId = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const sha = /^[a-f0-9]{64}$/;
const bindingId = /^[\w-]{1,64}$/;
const maneuvers: Record<string,string> = {
  turn_left:"LEFT",turn_right:"RIGHT",slight_left:"BEAR_LEFT",slight_right:"BEAR_RIGHT",
  uturn:"U_TURN",roundabout:"ROUNDABOUT",
};
type Direction="ab"|"ba";
type XY=readonly [number,number];
type Details={line:readonly XY[];guidance?:string;turnContextRevision?:number;
  confirmedTurns?:StoredTurnState | {status:"CLEARED"} };
type Snapshot={detourId:string;revision:number;details:Partial<Record<Direction,Details>>;shared:{mode:string;status:string}};
type RpcResult=Partial<Snapshot> & {error?:string;snapshot?:Snapshot;pending?:boolean};
type Backend={
  rpc(args:Record<string,unknown>):Promise<unknown>;
  turnRpc?(args:Record<string,unknown>):Promise<unknown>;
};
type Read={action:"readTurnDraft";detourId:string;direction:Direction};
type Mutation=Omit<Read,"action">&{action:"confirmTurnDraft"|"clearTurnDraft";expectedRevision:number;
  operationId:string;contextFingerprint:string;stepId:string;coordinate?:XY;confirmation:"VERIFIED"|"CLEAR"};
function object(v:unknown):v is Record<string,unknown> {return !!v&&typeof v==="object"&&!Array.isArray(v);}
function exact(o:Record<string,unknown>,keys:string[]){return Object.keys(o).length===keys.length&&Object.keys(o).every(k=>keys.includes(k));}
export function isTurnAction(v:unknown):boolean {return object(v)&&typeof v.action==="string"&&allowed.has(v.action);}
function parse(v:unknown):Read|Mutation|undefined {
  if(!object(v)||typeof v.detourId!=="string"||v.detourId.length!==39||!draftId.test(v.detourId)||
     (v.direction!=="ab"&&v.direction!=="ba"))return;
  const base:Pick<Read,"detourId"|"direction">={detourId:v.detourId,direction:v.direction};
  if(v.action==="readTurnDraft")return exact(v,["action","detourId","direction"])?{action:v.action,...base}:undefined;
  if(v.action!=="confirmTurnDraft"&&v.action!=="clearTurnDraft")return;
  const keys=["action","detourId","direction","expectedRevision","operationId","contextFingerprint","stepId","confirmation"];
  if(v.action==="confirmTurnDraft")keys.push("coordinate");
  if(!exact(v,keys)||typeof v.expectedRevision!=="number"||!Number.isSafeInteger(v.expectedRevision)||
     v.expectedRevision<1||v.expectedRevision>=2147483647||typeof v.operationId!=="string"||v.operationId.length!==36||
     !opId.test(v.operationId)||typeof v.contextFingerprint!=="string"||v.contextFingerprint.length!==64||
     !sha.test(v.contextFingerprint)||typeof v.stepId!=="string"||!bindingId.test(v.stepId)||v.stepId.endsWith("\n")||
     (v.action==="confirmTurnDraft"?v.confirmation!=="VERIFIED":v.confirmation!=="CLEAR"))return;
  const p=v.coordinate;
  if(v.action==="confirmTurnDraft"&&(!Array.isArray(p)||p.length!==2||p.some(x=>typeof x!=="number"||!Number.isFinite(x))))return;
  return {...base,action:v.action,expectedRevision:v.expectedRevision,operationId:v.operationId,
    contextFingerprint:v.contextFingerprint,stepId:v.stepId,confirmation:v.confirmation as Mutation["confirmation"],coordinate:p as XY|undefined};
}
async function fingerprint(write:Mutation) {
  const digest=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(write)));
  return Array.from(new Uint8Array(digest),x=>x.toString(16).padStart(2,"0")).join("");
}

// Both renderer and server use the existing parser and presented icon; no
// classification from route shape, no filtering before taking the ordinal.
export function authoritativePrivateTurnContext(snapshot:Snapshot,direction:Direction):AuthoritativeDirection|undefined {
  if(snapshot.shared.status!=="DRAFT"||
     (direction==="ab"&&snapshot.shared.mode==="REVERSE_ONLY")||(direction==="ba"&&snapshot.shared.mode==="FORWARD_ONLY"))return;
  const d=snapshot.details[direction];
  if(!d||typeof d.guidance!=="string"||!d.guidance.trim())return;
  return {routeId:snapshot.detourId,direction:direction==="ab"?"FORWARD":"REVERSE",
    routeRevision:d.turnContextRevision??1,sourceAdvice:d.guidance,line:d.line,
    steps:parseDetourAdvice(d.guidance).steps.map((instruction,index)=>{
      const number=index+1;
      const type=presentSavedDetourStep(instruction,number).iconType;
      return {number,instruction,maneuver:maneuvers[type]};
    }),
  };
}
async function read(snapshot:Snapshot,direction:Direction) {
  const context=authoritativePrivateTurnContext(snapshot,direction);
  if(!context)return {error:"guidance_unavailable" as const};
  const {contextFingerprint,stepId}=await buildTurnContext(context);
  const steps=context.steps.filter(s=>s.maneuver!==undefined).map(s=>({...s,id:stepId(s.number)}));
  const previous=snapshot.details[direction]?.confirmedTurns;
  let stored:Awaited<ReturnType<typeof validateConfirmedTurnBatch>>|undefined;
  if(previous?.status==="CURRENT") {
    try {stored=await validateConfirmedTurnBatch(context,previous.batch);} catch { /* stale is never projected */ }
  }
  return {context,contextFingerprint,stored,steps};
}
async function present(snapshot:Snapshot,direction:Direction) {
  const state=await read(snapshot,direction);
  if("error" in state)return state;
  return {detourId:snapshot.detourId,direction,revision:snapshot.revision,routeRevision:state.context.routeRevision,
    contextFingerprint:state.contextFingerprint,steps:state.steps,
    turns:(state.stored?.turns??[]).map(t=>({...state.steps.find(s=>s.id===t.id),...t}))};
}
export async function executeTurnAction(input:unknown,backend:Backend):Promise<Record<string,unknown>> {
  const req=parse(input);
  if(!req)return {error:"invalid"};
  try {
    const load=async(args:Record<string,unknown>)=>await backend.rpc(args) as RpcResult;
    const existing=async()=>load({p_action:"readDraft",p_id:req.detourId});
    if(req.action==="readTurnDraft") {
      const found=await existing();
      return found.error?{error:found.error}:await present(found as Snapshot,req.direction);
    }
    if(!backend.turnRpc)return {error:"unavailable"};
    const key={p_operation:req.operationId,p_id:req.detourId,p_fingerprint:await fingerprint(req)};
    const probe=()=>load({...key,p_action:"probe"});
    const prior=await probe();
    if(prior.error)return {error:prior.error};
    if(prior.snapshot)return present(prior.snapshot,req.direction);
    if(!prior.pending)return {error:"unavailable"};
    const found=await existing();
    if(found.error)return {error:found.error};
    if(found.revision!==req.expectedRevision) {
      const retry=await probe();
      return retry.snapshot?await present(retry.snapshot,req.direction):{error:retry.error??"conflict"};
    }
    const current=await read(found as Snapshot,req.direction);
    if("error" in current)return current;
    if(req.contextFingerprint!==current.contextFingerprint)return {error:"conflict"};
    const step=current.steps.find(s=>s.id===req.stepId);
    if(!step)return {error:"invalid_turn"};
    const kept=(current.stored?.turns??[]).filter(t=>t.id!==req.stepId);
    if(req.action==="clearTurnDraft"&&kept.length===(current.stored?.turns.length??0))
      return {error:"invalid_turn"};
    if(req.action==="confirmTurnDraft") kept.push({id:step.id,number:step.number,coordinate:req.coordinate!});
    kept.sort((a,b)=>a.number-b.number);
    let next;
    try {
      next=kept.length?{status:"CURRENT",batch:await validateConfirmedTurnBatch(current.context,{
        version:1,routeId:req.detourId,direction:current.context.direction,contextFingerprint:current.contextFingerprint,
        confirmation:"VERIFIED",turns:kept,
      })}:{status:"CLEARED"};
    } catch {return {error:"invalid_turn"};}
    let result:RpcResult;
    try {result=await backend.turnRpc({...key,p_direction:req.direction,p_expected:req.expectedRevision,
      p_turn_revision:current.context.routeRevision,p_state:next}) as RpcResult;}
    catch {return {error:"save_status_unknown_reopen"};}
    if(result.error)return {error:result.error};
    return result.snapshot?await present(result.snapshot,req.direction):{error:"save_status_unknown_reopen"};
  } catch {return {error:"unavailable"};}
}
