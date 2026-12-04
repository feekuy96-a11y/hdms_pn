// Private reference only. No live API, public projection or Focus imports this.
type Point = readonly [number, number];
export type TurnDirection = "FORWARD" | "REVERSE";
export type GuidanceStep = { number: number; instruction: string; maneuver?: string };
export type AuthoritativeDirection = {
  routeId: string; direction: TurnDirection; routeRevision: number;
  sourceAdvice: string; line: readonly Point[]; steps: readonly GuidanceStep[];
};
type SavedTurn = { id: string; number: number; coordinate: Point };
type Batch = {
  version: 1; routeId: string; direction: TurnDirection; contextFingerprint: string;
  confirmation: "VERIFIED"; turns: SavedTurn[];
};
export type StoredTurnState = { status: "CURRENT" | "STALE"; batch: Batch };
const MAX_STEPS=100;
const MAX_TURNS=60;
const ACTIONABLE=new Set(["LEFT","RIGHT","BEAR_LEFT","BEAR_RIGHT","U_TURN","ROUNDABOUT"]);
const MAX_LINE=4000;
const METRES=111_195.08;
const DEVIATION=25;
const point=(v: unknown): v is Point=>Array.isArray(v)&&v.length===2&&
  typeof v[0]==="number"&&Number.isFinite(v[0])&&Math.abs(v[0])<=180&&
  typeof v[1]==="number"&&Number.isFinite(v[1])&&Math.abs(v[1])<=85;
const fail=(error:string):never=>{throw Error(error);};
function validContext(context:AuthoritativeDirection) {
  if (!context.routeId || context.routeId.length>128 ||
      !["FORWARD","REVERSE"].includes(context.direction) ||
      !Number.isSafeInteger(context.routeRevision)||context.routeRevision<1 ||
      typeof context.sourceAdvice!=="string"||context.sourceAdvice.length>12_000 ||
      context.line.length<2||context.line.length>MAX_LINE||!context.line.every(point) ||
      context.steps.length>MAX_STEPS ||
      !context.steps.every((s,index)=>Number.isSafeInteger(s.number)&&s.number>0&&
        (index===0||s.number>context.steps[index-1].number)&&
        typeof s.instruction==="string"&&s.instruction.length>0&&s.instruction.length<=12_000&&
        (s.maneuver===undefined||typeof s.maneuver==="string"&&s.maneuver.length<=80))) fail("invalid_context");
}
export async function buildTurnContext(context:AuthoritativeDirection) {
  validContext(context);
  const bytes=new TextEncoder().encode(JSON.stringify([
    1,context.routeId,context.direction,context.routeRevision,context.sourceAdvice,context.line,
    context.steps.map(s=>[s.number,s.instruction,s.maneuver??null]),
  ]));
  const digest=new Uint8Array(await crypto.subtle.digest("SHA-256",bytes));
  const contextFingerprint=Array.from(digest,v=>v.toString(16).padStart(2,"0")).join("");
  const stepId=(n:number)=>context.direction+"_"+contextFingerprint.slice(0,32)+"_"+n;
  return {contextFingerprint,stepId};
}

// Distance/chainage in a locally projected frame for corridor checks only.
// Never substitute the projected point for the operator-confirmed coordinate.
function chainage(line:readonly Point[], coord:Point) {
  const width=METRES*Math.cos(line[0][1]*Math.PI/180);
  const candidates: {t:number;distance:number}[]=[];
  let length=0;
  for(let i=1;i<line.length;i++) {
    const [a,b]=[line[i-1],line[i]];
    if(Math.abs(a[0]-b[0])>5||Math.abs(a[1]-b[1])>5) fail("invalid_context");
    const x=(a[0]-coord[0])*width, y=(a[1]-coord[1])*METRES;
    const dx=(b[0]-a[0])*width, dy=(b[1]-a[1])*METRES;
    const segment=Math.hypot(dx,dy);
    if(!segment)continue;
    const fraction=Math.max(0,Math.min(1,-(x*dx+y*dy)/(segment*segment)));
    candidates.push({t:length+fraction*segment,distance:Math.hypot(x+fraction*dx,y+fraction*dy)});
    length+=segment;
  }
  const best=candidates.reduce<(typeof candidates)[number]|undefined>((a,b)=>!a||b.distance<a.distance?b:a,undefined);
  if(!best||best.distance>DEVIATION||best.t<1||length-best.t<1||
     candidates.some(c=>c.distance<=best.distance+1&&Math.abs(c.t-best.t)>8)) return undefined;
  return best.t;
}

const object=(v: unknown): v is Record<string,unknown>=>!!v&&typeof v==="object"&&!Array.isArray(v);
const keys=(obj:Record<string,unknown>,allowed:readonly string[])=>Object.keys(obj).every(k=>allowed.includes(k));

export async function validateConfirmedTurnBatch(context:AuthoritativeDirection, input:unknown):Promise<Batch> {
  const {contextFingerprint,stepId}=await buildTurnContext(context);
  if(!object(input)||!keys(input,["version","routeId","direction","contextFingerprint","confirmation","turns"])||
     input.version!==1||input.routeId!==context.routeId||input.direction!==context.direction||
     input.contextFingerprint!==contextFingerprint||input.confirmation!=="VERIFIED"||
     !Array.isArray(input.turns)||!input.turns.length||input.turns.length>MAX_TURNS) return fail("invalid_batch");
  let previousNumber=0,previousPosition=-Infinity;
  const turns:SavedTurn[]=[];
  for(const t of input.turns){
    if(!object(t)||!keys(t,["id","number","coordinate"])||typeof t.number!=="number"||
       !Number.isSafeInteger(t.number)||t.number<=previousNumber||
       t.id!==stepId(t.number)||!point(t.coordinate)||
       !context.steps.some(s=>s.number===t.number&&s.maneuver!==undefined&&ACTIONABLE.has(s.maneuver)))
      return fail("invalid_turn");
    const position=chainage(context.line,t.coordinate);
    if(position===undefined||position<=previousPosition+1)return fail("invalid_route_order");
    turns.push({id:t.id,number:t.number,coordinate:[...t.coordinate]});
    previousNumber=t.number;
    previousPosition=position;
  }
  return {version:1,routeId:context.routeId,direction:context.direction,contextFingerprint,confirmation:"VERIFIED",turns};
}

// Safe boundary for a future same-direction CAS writer, never used directly by
// the browser. Route text/geometry/media in next are untouched. An older client
// omitting the field cannot erase it; stale data is retained privately and must
// not be returned as current. Only a newly verified batch can supersede it.
export async function preserveConfirmedTurns<T extends object>(
  context:AuthoritativeDirection, next:T, previous:StoredTurnState|undefined, confirmedBatch?:unknown,
):Promise<T & {confirmedTurns?:StoredTurnState}> {
  if(Object.hasOwn(next,"confirmedTurns")) return fail("use_explicit_confirmation");
  if(confirmedBatch!==undefined) return {...next,confirmedTurns:{status:"CURRENT",batch:await validateConfirmedTurnBatch(context,confirmedBatch)}};
  if(!previous) return {...next};
  if(previous.batch.routeId!==context.routeId||previous.batch.direction!==context.direction) return fail("invalid_previous_scope");
  if(previous.status==="STALE") return {...next,confirmedTurns:previous};
  try {
    const batch=await validateConfirmedTurnBatch(context,previous.batch);
    return {...next,confirmedTurns:{status:"CURRENT",batch}};
  } catch {
    return {...next,confirmedTurns:{status:"STALE",batch:previous.batch}};
  }
}
