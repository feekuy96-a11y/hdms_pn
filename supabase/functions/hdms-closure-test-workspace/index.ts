const maxBytes = 8192;
const str = (v: unknown, max: number): v is string => typeof v === "string" && v.length <= max;
const point = (v: unknown) => Array.isArray(v) && v.length === 2 &&
  v.every(n => Number.isInteger(n) && n >= 0 && n <= 100);
function stop(v: unknown) {
  if (!v || typeof v !== "object") return null;
  const p = v as Record<string, unknown>;
  if (!point(p.position) || !str(p.km,12) || !str(p.area,180) || !str(p.landmark,180)) return null;
  return { position:p.position,km:p.km,area:p.area,landmark:p.landmark,photo:"" };
}
function clean(input: unknown) {
  if (!input || typeof input !== "object") return null;
  const d = input as Record<string, unknown>;
  if (!str(d.label,80) || !d.label.trim() || !str(d.reason,500) || !str(d.note,500) ||
      !str(d.begins,16) || !str(d.ends,16)) return null;
  const a=stop(d.a), b=stop(d.b);
  if (!a || !b || JSON.stringify(a.position) === JSON.stringify(b.position)) return null;
  return { label:d.label.trim(),a,b,reason:d.reason,note:d.note,begins:d.begins,ends:d.ends };
}
Deno.serve(async (req) => {
  const origin=Deno.env.get("HDMS_CLOSURE_TEST_ORIGIN");
  if (Deno.env.get("HDMS_CLOSURE_TEST_ENABLED") !== "1" || !origin) return new Response(null,{status:503});
  if (req.headers.get("origin") !== origin) return new Response(null,{status:403});
  const headers={"Access-Control-Allow-Origin":origin,"Access-Control-Allow-Headers":"content-type",
    "Access-Control-Allow-Methods":"GET, POST, OPTIONS","Cache-Control":"no-store","Vary":"Origin"};
  const end=(status:number)=>new Response(null,{status,headers});
  if(req.method==="OPTIONS")return end(204);
  if(req.method!=="GET" && req.method!=="POST")return end(405);
  let op="list", id:string|null=null, revision=0, payload:ReturnType<typeof clean>=null;
  if(req.method==="POST") {
    if(req.headers.get("content-type")?.split(";")[0].trim()!=="application/json")return end(415);
    if(Number(req.headers.get("content-length"))>maxBytes)return end(413);
    const body=req.body?.getReader();
    if(!body)return end(400);
    const decoder=new TextDecoder("utf-8",{fatal:true});
    let bytes=0, text="";
    try {
      for (;;) {
        const {done,value}=await body.read();
        if(done)break;
        bytes+=value.byteLength;
        if(bytes>maxBytes){void body.cancel().catch(()=>{});return end(413);}
        text+=decoder.decode(value,{stream:true});
      }
      const row=JSON.parse(text+decoder.decode()) as Record<string, unknown>;
      if(!row||Array.isArray(row)||typeof row!=="object" ||
         (row.action!=="save"&&row.action!=="delete"&&row.action!=="restore") ||
         typeof row.id!=="string" || (row.id&&!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(row.id)) ||
         typeof row.revision!=="number" || !Number.isInteger(row.revision)||row.revision<0||row.revision>100000) return end(400);
      id=row.id||null;
      revision=row.revision;
      op=row.action==="delete"?"hide":row.action;
      payload=op==="save"?clean(row.draft):null;
      if((op==="save"&&!payload)||(!id&&(op!=="save"||revision!==0)))return end(400);
    } catch {return end(400);}
  }
  const url=Deno.env.get("SUPABASE_URL"), service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if(!url||!service)return end(503);
  try {
    const result=await fetch(new URL("/rest/v1/rpc/hdms_closure_test_access_v1",url),{
      method:"POST",headers:{"apikey":service,"Authorization":"Bearer "+service,"Content-Type":"application/json"},
      signal:AbortSignal.timeout(8_000),body:JSON.stringify({p_op:op,p_id:id,p_revision:revision,p_payload:payload}),
    });
    const value=await result.json();
    if(!result.ok)return end(value?.code==="PT409"?409:value?.code==="PT429"?429:503);
    if(!Array.isArray(value))return end(503);
    return Response.json(value,{headers});
  } catch {return end(503);}
});
