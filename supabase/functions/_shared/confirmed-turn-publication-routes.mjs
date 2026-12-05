// Server-only production-shaped candidate; no published entry point imports this file.
import { projectPublicConfirmedTurns } from "../../../lib/public-confirmed-turn-projection.ts";

const id = /^[\w-]{1,64}$/;
const draft = /^D2-[a-f\d]{8}-[a-f\d]{4}-4[a-f\d]{3}-[89ab][a-f\d]{3}-[a-f\d]{12}$/i;
const hash = /^[a-f\d]{64}$/;
const noStore = { "Cache-Control": "no-store, max-age=0", "X-Content-Type-Options": "nosniff" };
const json = (body, status = 200) => Response.json(body,{ status, headers:noStore });
const dir = value => value === "FORWARD" || value === "REVERSE";
const keys = (object, wanted) => object && typeof object === "object" &&
  Object.keys(object).length === wanted.length && wanted.every(name => Object.hasOwn(object,name));
const inScope = (a,target) => a?.context?.routeId === target.routeId && a.context.direction === target.direction;

function resolveReview(snapshot, key, input) {
  if (!inScope(snapshot,key) || snapshot.context.revision !== input.publicRevision ||
      snapshot.staff?.draftId !== input.draftId || snapshot.staff.contextFingerprint !== input.staffFingerprint) return;
  const approved = [];
  for (const stepId of input.stepIds) {
    const step = snapshot.context.guidance.find(s => s.id === stepId);
    const source = step && snapshot.staff.guidance.find(s => s.number === step.number &&
      s.maneuver === step.maneuver && s.instruction === step.instruction);
    const turn = source && snapshot.staff.turns.find(t => t.id === source.id && t.number === source.number);
    if (!turn) return;
    approved.push({publicStepId:step.id,staffStepId:source.id,coordinate:turn.coordinate});
  }
  const receipt = { status:"REVIEWED",...key,publicRevision:input.publicRevision,draftId:input.draftId,
    staffFingerprint:input.staffFingerprint,approved };
  if (projectPublicConfirmedTurns(snapshot.context,snapshot.staff,receipt)) return receipt;
}

function parseReview(body) {
  if (!body || typeof body !== "object" || typeof body.routeId !== "string" || !id.test(body.routeId) || !dir(body.direction)) return;
  if (body.action === "PREVIEW" && keys(body,["action","routeId","direction","draftId"]) &&
      typeof body.draftId === "string" && draft.test(body.draftId)) return body;
  if (!Number.isSafeInteger(body.expectedVersion) || body.expectedVersion < 0) return;
  const scope = ["action","routeId","direction","expectedVersion"];
  if (body.action === "WITHDRAW" && keys(body,scope)) return body;
  if (body.action !== "REVIEW" || !keys(body,[...scope,"publicRevision","draftId","staffFingerprint","stepIds"]) ||
      typeof body.publicRevision !== "string" || !hash.test(body.publicRevision) ||
      typeof body.staffFingerprint !== "string" || !hash.test(body.staffFingerprint) ||
      typeof body.draftId !== "string" || !draft.test(body.draftId) || !Array.isArray(body.stepIds) ||
      !body.stepIds.length || body.stepIds.length > 60 ||
      body.stepIds.some(step => typeof step !== "string" || !id.test(step)) || new Set(body.stepIds).size !== body.stepIds.length) return;
  return body;
}

// The real editor verifier is an injected authenticated service; no identity header/raw cookie is interpreted here.
export function createConfirmedTurnPublicationRoutes({ ownerEnabled, publicEnabled, ownerOrigin, approvedPublicOrigin, verifyReviewer, store }) {
  return {
    async owner(request) {
      if (ownerEnabled !== true) return json({error:"unavailable"},503);
      if (request.method !== "POST") return json({error:"method"},405);
      if (request.headers.get("Origin") !== ownerOrigin || request.headers.get("Sec-Fetch-Site") !== "same-origin" ||
          request.headers.get("x-hdms-owner-request") !== "1" ||
          request.headers.get("Content-Type")?.split(";",1)[0].trim().toLowerCase() !== "application/json") return json({error:"denied"},403);
      try {
        const reviewer = await verifyReviewer(request);
        if (!reviewer) return json({error:"denied"},403);
        const stream = request.body?.getReader();
        if (!stream) return json({error:"invalid"},400);
        const chunks = [];
        let length = 0;
        try { while (true) {
          const {done,value} = await stream.read();
          if (done) break;
          length += value.byteLength;
          if (length > 8192) { await stream.cancel(); return json({error:"invalid"},400); }
          chunks.push(value);
        } } finally { stream.releaseLock(); }
        const bytes = new Uint8Array(length);
        let offset=0;
        for (const chunk of chunks) { bytes.set(chunk,offset); offset+=chunk.byteLength; }
        let input;
        try { input = parseReview(JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(bytes))); }
        catch { return json({error:"invalid"},400); }
        if (!input) return json({error:"invalid"},400);
        const key = { routeId:input.routeId, direction:input.direction };
        if (input.action === "PREVIEW") {
          const result=await store.reviewPreview(reviewer,key,input.draftId);
          if(!result)return json({error:"conflict_or_denied"},409);
          const {snapshot,receipt,version}=result;
          const current=!!snapshot?.staff && inScope(snapshot,key);
          const active=current&&receipt ? projectPublicConfirmedTurns(snapshot.context,snapshot.staff,receipt) : null;
          const included=new Set(active?.turns.map(p=>p.id)??[]);
          return json({version,state:receipt?"REVIEWED":version?"WITHDRAWN":"NONE",current:!!current,
            publicRevision:current?snapshot.context.revision:null,staffFingerprint:current?snapshot.staff.contextFingerprint:null,
            steps:current?snapshot.context.guidance.map(step=>{
              const matched=snapshot.staff.guidance.find(s=>s.number===step.number&&s.maneuver===step.maneuver&&s.instruction===step.instruction);
              const confirmed=matched&&snapshot.staff.turns.find(t=>t.id===matched.id&&t.number===matched.number);
              return {id:step.id,number:step.number,instruction:step.instruction,
                selectable:!!confirmed,coordinate:confirmed?.coordinate??null,selected:included.has(step.id)};
            }):[]});
        }
        // store.review authorizes this exact resource in the same transaction, independent of identity verification.
        const result = await store.review(reviewer,key,input.expectedVersion,input.action === "REVIEW" ? input.draftId : null,
          snapshot => input.action === "WITHDRAW" ? null : resolveReview(snapshot,key,input));
        return result ? json({version:result.version,status:input.action === "REVIEW"?"REVIEWED":"WITHDRAWN"}) :
          json({error:"conflict_or_denied"},409);
      } catch {
        return json({error:"unavailable"},503);
      }
    },
    async publicRead(request) {
      const requestOrigin=request.headers.get("Origin");
      let cors={};
      if (requestOrigin!==null) {
        try {
          if(new URL(approvedPublicOrigin).origin!==approvedPublicOrigin||!approvedPublicOrigin.startsWith("https://")||
             requestOrigin!==approvedPublicOrigin)return json(null,403);
          cors={"Access-Control-Allow-Origin":approvedPublicOrigin,Vary:"Origin"};
        } catch { return json(null,403); }
      }
      const result=(body,status=200)=>Response.json(body,{status,headers:{...noStore,...cors}});
      if (publicEnabled !== true) return result(null);
      if (request.method !== "GET") return result(null,405);
      const params = new URL(request.url).searchParams;
      if ([...params].length !== 3) return result(null,400);
      const key = { routeId:params.get("routeId"),direction:params.get("direction") };
      const revision = params.get("revision");
      if (!key.routeId || !id.test(key.routeId) || !dir(key.direction) || !revision || !hash.test(revision)) return result(null,400);
      try {
        const current = await store.currentRead(key);
        if (!current?.receipt || !inScope(current.snapshot,key) || current.snapshot.context.revision !== revision) return result(null);
        return result(projectPublicConfirmedTurns(current.snapshot.context,current.snapshot.staff,current.receipt));
      } catch {
        return result(null,503);
      }
    },
  };
}
