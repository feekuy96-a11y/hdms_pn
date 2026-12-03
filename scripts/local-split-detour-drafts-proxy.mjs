export const DRAFT_API_PATH = "/api/local-split-detour-drafts/";
export function localSplitDraftApiPath(basePath = "") {
  if (basePath !== "" && !/^\/[A-Za-z0-9_-]+$/.test(basePath)) throw new Error("Invalid static base path");
  return basePath + DRAFT_API_PATH;
}
export const DRAFT_BODY_LIMIT = 6 * 1024 * 1024;
const allowed = new Set(["createDraft","readDraft","listDrafts","updateDraftShared","saveDraftDirection"]);
const readActions = new Set(["readDraft","listDrafts"]);
const upstreamErrors = new Set(["invalid","too_large","not_found","conflict","direction_exists","event_not_found",
  "direction_not_allowed","operation_reused","duplicate_road_side","unavailable","saved_reopen",
  "save_status_unknown_reopen","photo_upload_failed"]);
const draftId = /^D2-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

function header(json) {
  return json && typeof json.detourId==="string" && draftId.test(json.detourId) && json.detourId.length===39 &&
    Number.isSafeInteger(json.revision) && json.revision>0 && json.shared?.status==="DRAFT" &&
    typeof json.shared.name==="string";
}
function safeHeader(row) {
  if (!header(row)) throw new Error("unexpected_header");
  const {detourId,revision,shared:{name,eventId,mode,status}}=row;
  if (!["TWO_WAY","FORWARD_ONLY","REVERSE_ONLY"].includes(mode) || (eventId!==undefined && typeof eventId!=="string"))
    throw new Error("unexpected_shared_fields");
  return {detourId,revision,shared:{name,eventId,mode,status}};
}
import { matchApprovedNavigationAnchors } from "../supabase/functions/_shared/google-maps-ordered-anchors.ts";

const isCoord = value => Array.isArray(value) && value.length === 2 &&
  Number.isFinite(value[0]) && Number.isFinite(value[1]) &&
  Math.abs(value[0]) <= 180 && Math.abs(value[1]) <= 90;
const shortText = (value, limit) => value === undefined ||
  typeof value === "string" && value.length <= limit && !value.includes("\u0000");

function safeArea(value) {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("unexpected_area");
  const {subdistrict,district,province}=value;
  if (![subdistrict,district,province].every(text=>shortText(text,120)) ||
      ![subdistrict,district,province].some(Boolean)) throw new Error("unexpected_area");
  return {subdistrict,district,province};
}

function safeDetails(details,origin) {
  if (!details || typeof details!=="object" || Array.isArray(details)) throw new Error("unexpected_details");
  const safeEndpoint=value=>{
    const {coord,caption,url,photoCoord,area}=value;
    if (!isCoord(coord) || (photoCoord!==undefined && !isCoord(photoCoord)) || !shortText(caption,500)) throw new Error("unexpected_endpoint");
    if (url!==undefined) {
      const parsed=new URL(url);
      if (parsed.origin!==origin || parsed.username || parsed.password ||
          !parsed.pathname.startsWith("/storage/v1/object/sign/hdms-split-detour-drafts-private/") ||
          !parsed.searchParams.get("token")) throw new Error("unexpected_signed_url");
    }
    return {coord,caption,url,photoCoord,area:safeArea(area)};
  };
  return Object.fromEntries(Object.entries(details).map(([dir,row])=>{
    const {start,end,line,roadSide,routeNote,guidance,durationMinutes,surfaceCondition,googleMapsUrl}=row;
    if (!["ab","ba"].includes(dir) || !["left","right"].includes(roadSide) || !Array.isArray(line) ||
        (routeNote!==undefined && typeof routeNote!=="string") || (guidance!==undefined && typeof guidance!=="string"))
      throw new Error("unexpected_direction");
    const safeStart=safeEndpoint(start), safeEnd=safeEndpoint(end);
    if (durationMinutes!==undefined && (!Number.isInteger(durationMinutes) || durationMinutes<1 || durationMinutes>1440) ||
        !shortText(surfaceCondition,500) || !shortText(googleMapsUrl,4096) ||
        (googleMapsUrl!==undefined && !matchApprovedNavigationAnchors(googleMapsUrl,
          [safeStart.coord[1],safeStart.coord[0]], [safeEnd.coord[1],safeEnd.coord[0]])))
      throw new Error("unexpected_direction_metadata");
    return [dir,{start:safeStart,end:safeEnd,line,roadSide,routeNote,guidance,durationMinutes,surfaceCondition,googleMapsUrl}];
  }));
}
function send(res,status,data) {
  res.writeHead(status,{"Content-Type":"application/json","Cache-Control":"no-store","X-Content-Type-Options":"nosniff",
    "Content-Security-Policy":"default-src 'none'; frame-ancestors 'none'"});
  res.end(JSON.stringify(data));
}

export function createLocalSplitDraftProxy({port,basePath="",projectUrl,publishableKey,machineCode,fetcher=fetch}) {
  const apiPath = localSplitDraftApiPath(basePath);
  const project = new URL(projectUrl);
  if (!Number.isInteger(port) || port<1 || port>65535 ||
      project.protocol!=="https:" || !/^[a-z0-9-]+\.supabase\.co$/.test(project.hostname) ||
      project.username || project.password || project.port || project.pathname!=="/" || project.search || project.hash ||
      typeof publishableKey!=="string" || !publishableKey || typeof machineCode!=="string" ||
      machineCode.length!==43 || !/^[A-Za-z0-9_-]{43}$/.test(machineCode)) throw new Error("Invalid private loopback configuration");
  const host = `127.0.0.1:${port}`;
  const origin = `http://${host}`;
  const upstream = new URL("/functions/v1/hdms-split-detour-drafts",project);
  let running=0;
  return async (req,res) => {
    if (req.url!==apiPath || req.method!=="POST" || req.headers.host!==host ||
        req.headers.origin!==origin || req.headers["sec-fetch-site"]!=="same-origin" ||
        req.headers["x-hdms-local"]!=="1" || req.headers["content-type"]!=="application/json" ||
        req.socket.remoteAddress!=="127.0.0.1") return send(res,403,{error:"local_access_only"});
    if (Number(req.headers["content-length"]??0)>DRAFT_BODY_LIMIT) return send(res,413,{error:"too_large"});
    if (running>=2) return send(res,429,{error:"local_busy"});
    running++;
    let read=false;
    try {
      const chunks=[];
      let count=0;
      for await (const chunk of req) {
        count+=chunk.length;
        if (count>DRAFT_BODY_LIMIT) return send(res,413,{error:"too_large"});
        chunks.push(chunk);
      }
      let input;
      try { input=JSON.parse(new TextDecoder("utf-8",{fatal:true}).decode(Buffer.concat(chunks,count))); }
      catch { return send(res,400,{error:"invalid"}); }
      if (!allowed.has(input?.action)) return send(res,400,{error:"invalid"});
      read=readActions.has(input.action);
      const reply=await fetcher(upstream,{method:"POST",redirect:"error",
        headers:{"content-type":"application/json",apikey:publishableKey,"x-hdms-staff-code":machineCode},
        body:JSON.stringify(input),signal:AbortSignal.timeout(read?14_000:54_000)});
      if (!reply.ok) {
        const detail=await reply.json().catch(()=>null);
        const status=[400,404,409,413,429,502,503].includes(reply.status)?reply.status:502;
        const error=upstreamErrors.has(detail?.error)?detail.error:readActions.has(input.action)?"unavailable":"save_status_unknown_reopen";
        return send(res,status,{error});
      }
      const result=await reply.json();
      if (input.action==="listDrafts") {
        if (!Array.isArray(result?.items) || result.items.length>50 || !result.items.every(header) ||
            result.cursor!==undefined && (typeof result.cursor!=="string" || !draftId.test(result.cursor) || result.cursor.length!==39))
          return send(res,502,{error:"unavailable"});
        return send(res,200,{items:result.items.map(safeHeader),cursor:result.cursor});
      }
      return send(res,200,{...safeHeader(result),details:safeDetails(result.details,project.origin)});
    } catch {
      if (!res.headersSent && !res.destroyed) send(res,502,{error:read?"unavailable":"save_status_unknown_reopen"});
    } finally { running--; }
  };
}
