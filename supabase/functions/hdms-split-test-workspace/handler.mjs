// The public address serves only this bounded synthetic workspace.
const pathPattern = /^-?\d{1,3}(?:\.\d{1,10})?\s*,\s*-?\d{1,3}(?:\.\d{1,10})?$/;
function point(value) {
  if (typeof value !== "string" || value.length > 36 || !pathPattern.test(value.trim())) return null;
  const [lat, lon] = value.split(",").map(Number);
  return Math.abs(lat) <= 90 && Math.abs(lon) <= 180 ? `${lat}, ${lon}` : null;
}

export function payload(v) {
  if (!v || typeof v !== "object" || Array.isArray(v) ||
      Object.keys(v).some(k => !["start", "end", "path", "routeNote", "guidance", "turns"].includes(k))) return null;
  const start = point(v.start), end = point(v.end);
  if (!start || !end || start === end || typeof v.path !== "string" || v.path.length > 11000 ||
      (v.routeNote !== undefined && (typeof v.routeNote !== "string" || v.routeNote.length > 500)) ||
      (v.guidance !== undefined && (typeof v.guidance !== "string" || v.guidance.length > 2000))) return null;
  const line = v.path.trim() ? v.path.split("\n").filter(row => row.trim()).map(point) : [start, end];
  if (line.length > 300 || line.length < 2 || line.some(p => !p) ||
      line[0] !== start || line.at(-1) !== end) return null;
  let turns;
  if (v.turns !== undefined) {
    if (!Array.isArray(v.turns) || v.turns.length > 20) return null;
    turns = v.turns.map(t => {
      if (!t || typeof t !== "object" || Object.keys(t).length !== 2 ||
          !["left","right","uturn"].includes(t.kind)) return null;
      const location = point(t.point);
      return location ? {point:location,kind:t.kind} : null;
    });
    if (turns.some(t => !t)) return null;
  }
  return {start, end, path:line.join("\n"), routeNote:v.routeNote ?? "", guidance:v.guidance ?? "",
    ...(turns === undefined ? {} : {turns})};
}

export async function limitedJSON(request, limit=24576) {
  if (request.headers.get("content-type")?.split(";")[0] !== "application/json") return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const decoder = new TextDecoder("utf-8",{fatal:true});
  let bytes = 0, text = "";
  try {
    for (;;) {
      const {value,done} = await reader.read();
      if (done) return JSON.parse(text + decoder.decode());
      bytes += value.byteLength;
      if (bytes > limit) { await reader.cancel(); return null; }
      text += decoder.decode(value,{stream:true});
    }
  } catch { return null; }
  finally { reader.releaseLock(); }
}

export function createHandler(origin, rpc) {
  return async request => {
    const {search,searchParams} = new URL(request.url);
    if (!origin || request.headers.get("origin") !== origin) return new Response(null,{status:403});
    if (search && search !== "?view=map") return new Response(null,{status:400});
    const display = searchParams.has("view");
    const methods = display ? "GET, OPTIONS" : "GET, POST, OPTIONS";
    const headers = {"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Methods":methods,
      "Access-Control-Allow-Headers":"content-type","Cache-Control":"no-store","Vary":"Origin"};
    const respond = (status, data) => Response.json(data, {status,headers});
    if (request.method === "OPTIONS") return new Response(null,{status:204,headers});
    const args = {p_op: display ? "display" : "edit", p_direction:null, p_expected:null, p_value:null};
    if (request.method === "POST" && !display) {
      const input = await limitedJSON(request);
      if (!input || typeof input !== "object" || Object.keys(input).length !== 3 ||
        !["forward","reverse"].includes(input.direction) || !Number.isSafeInteger(input.expectedRevision) ||
        input.expectedRevision < 0 || input.expectedRevision >= 2147483647) return respond(400,{error:"invalid"});
      const value = payload(input.value);
      if (!value) return respond(400,{error:"invalid"});
      Object.assign(args,{p_op:"save",p_direction:input.direction,p_expected:input.expectedRevision,p_value:value});
    } else if (request.method !== "GET") return respond(405,{error:"method"});
    try {
      const result = await rpc(args);
      if (result.status === 409 || result.status === 429) return respond(result.status,{error:"conflict_or_limit"});
      if (!result.ok) return respond(503,{error:"unavailable"});
      return respond(200,await result.json());
    } catch { return respond(503,{error:"unavailable"}); }
  };
}
