import type { ClosureCoordinate } from "./closure-local-record";

export type ClosureNotice = {
  id:string; route_label:string; start_label:string; end_label:string;
  direction:"BOTH"|"A_TO_B"|"B_TO_A"; notice:string; line:ClosureCoordinate[];
  published_at:string; expires_at:string;
};

const NOTICE_LIMIT = 100;

const coordinate = (point: unknown): point is ClosureCoordinate =>
  Array.isArray(point) && point.length===2 && point.every(x=>typeof x==="number"&&Number.isFinite(x))
  && Math.abs(point[0])<=180 && Math.abs(point[1])<=90 && (point[0]!==0||point[1]!==0);
const string = (val:unknown,max:number,required=true): val is string =>
  typeof val==="string" && val.length<=max && (!required||Boolean(val.trim()));
const active = (published:string, expires:string, now:number) =>
  Date.parse(published)<=now && Date.parse(expires)>now;

export function readClosureNotices(input:unknown,now=Date.now()):ClosureNotice[] {
  if(!Array.isArray(input)) throw new Error("Invalid closure notice response");
  return input.slice(0,NOTICE_LIMIT).flatMap((item:unknown)=>{
    if(!item||typeof item!=="object")return [];
    const {id,route_label,start_label,end_label,direction,notice,line,published_at,expires_at,revoked_at} =
      item as Record<string,unknown>;
    if(revoked_at!=null || !string(id,36) || !string(route_label,140) || !string(start_label,180)
      || !string(end_label,180) || (direction!=="BOTH"&&direction!=="A_TO_B"&&direction!=="B_TO_A")
      || !string(notice,500,false) || !Array.isArray(line) || line.length<2 || line.length>2000 || !line.every(coordinate)
      || !string(published_at,50) || !string(expires_at,50) || !active(published_at,expires_at,now))return [];
    return [{id,route_label,start_label,end_label,direction,notice,line,published_at,expires_at}];
  });
}

// Staff review receives the raw snapshot before the public decoder drops rows.
export function readStaffClosureSnapshot(input: unknown, now = Date.now()) {
  if (!Array.isArray(input) || !Number.isFinite(now)) {
    return { state: "unavailable" as const, notices: [] };
  }
  const notices = readClosureNotices(input, now);
  return {
    state: input.length >= NOTICE_LIMIT || notices.length !== input.length
      ? "incomplete" as const : "received" as const,
    notices,
  };
}

export async function fetchClosureNotices(signal:AbortSignal) {
  const url=process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key=process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY||process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if(!url||!key)throw new Error("Closure notice feed unavailable");
  const endpoint=new URL("/rest/v1/doh_public_road_closure_notices",url);
  endpoint.searchParams.set("select","id,route_label,start_label,end_label,direction,notice,line,published_at,expires_at");
  endpoint.searchParams.set("order","published_at.desc,id.asc");
  endpoint.searchParams.set("limit",String(NOTICE_LIMIT));
  const response=await fetch(endpoint,{method:"GET",headers:{apikey:key},credentials:"omit",cache:"no-store",signal});
  if(!response.ok)throw new Error("Closure notice feed unavailable");
  return readClosureNotices(await response.json());
}
