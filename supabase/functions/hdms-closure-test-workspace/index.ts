const maxPhotoBytes = 65536;
const maxEncodedPhoto = 4 * Math.ceil(maxPhotoBytes / 3);
const maxMediaBody = 2 * maxEncodedPhoto + 8192 + 128;
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

function fromBase64(text: string) {
  return Uint8Array.from(atob(text), c => c.charCodeAt(0));
}
function toBase64(bytes: Uint8Array) {
  let text = "";
  for (let offset=0; offset<bytes.length; offset+=8192) text+=String.fromCharCode(...bytes.subarray(offset,offset+8192));
  return btoa(text);
}
async function jpegSlot(draft: unknown, side: "a"|"b"): Promise<string|null> {
  const stop = (draft as Record<string, Record<string, unknown>>)[side];
  if (!Object.hasOwn(stop,"photo")) return null;
  if (stop.photo === "") return "";
  if (typeof stop.photo !== "string" || stop.photo.length > maxEncodedPhoto + 23) throw Error("invalid JPEG");
  const encoded = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/.exec(stop.photo)?.[1];
  if (!encoded || encoded.length % 4 || encoded.length > maxEncodedPhoto) throw Error("invalid JPEG");
  const bytes = fromBase64(encoded);
  if (bytes.length < 16 || bytes.length > maxPhotoBytes || toBase64(bytes)!==encoded ||
      bytes[0]!==255 || bytes[1]!==216 || bytes[2]!==255 || bytes.at(-2)!==255 || bytes.at(-1)!==217) throw Error("invalid JPEG");
  const {decode,encode} = await import("npm:jpeg-js@0.4.4");
  const image = decode(bytes,{useTArray:true,maxResolutionInMP:1,maxMemoryUsageInMB:24,tolerantDecoding:false});
  if (!image.width || !image.height || image.width>1024 || image.height>1024) throw Error("invalid JPEG dimensions");
  // Store a fresh JPEG only, never embedded EXIF/GPS or bytes beyond its image.
  for (const quality of [72,55,40,25]) {
    const clean = encode({width:image.width,height:image.height,data:image.data},quality).data;
    if (clean.length >= 16 && clean.length <= maxPhotoBytes) return toBase64(clean);
  }
  throw Error("JPEG exceeds size limit");
}
function mediaRows(value: unknown[], map: boolean) {
  return value.map((item)=>{
    const { _photo_a, _photo_b, revision, hidden, id, label, a, b, ...rest } =
      item as Record<string, unknown>;
    function side(slot: unknown, key: "a"|"b", exists: unknown) {
      const stop = slot && typeof slot==="object" ? slot as Record<string, unknown> : {};
      let photo = "";
      if (exists===true && hidden!==true && typeof id==="string" && uuid.test(id) &&
          typeof revision==="number" && Number.isSafeInteger(revision) && revision>0) {
        photo = "?" + new URLSearchParams({media:"1", photo:id, side:key, revision:String(revision)}).toString();
      }
      return map ? {position:stop.position ?? null, photo} : {...stop, photo};
    }
    const summary = {id,label,a:side(a,"a",_photo_a),b:side(b,"b",_photo_b)};
    return map ? summary : {...rest,...summary,revision,hidden};
  });
}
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
  const query=new URL(req.url).searchParams;
  const media=query.get("media")==="1";
  const map=media&&query.get("view")==="map";
  if(map&&req.method!=="GET")return end(405);
  const budget=media?maxMediaBody:maxBytes;
  let op=map?"map":"list", id:string|null=null, revision=0, payload:ReturnType<typeof clean>=null;
  let photoA:string|null=null, photoB:string|null=null, photoSide:string|null=null;
  if(media&&query.has("photo")) {
    const target=query.get("photo");
    const rev=query.get("revision");
    photoSide=query.get("side");
    if(req.method!=="GET"||query.has("view")||!target||!uuid.test(target)||
      (photoSide!=="a"&&photoSide!=="b")||!rev||!/^\d{1,6}$/.test(rev)||Number(rev)<1||Number(rev)>100001)return end(400);
    id=target;
    revision=Number(rev);
    op="photo";
  }
  if(req.method==="POST") {
    if(req.headers.get("content-type")?.split(";")[0].trim()!=="application/json")return end(415);
    if(Number(req.headers.get("content-length"))>budget)return end(413);
    const body=req.body?.getReader();
    if(!body)return end(400);
    const decoder=new TextDecoder("utf-8",{fatal:true});
    let bytes=0, text="";
    try {
      for (;;) {
        const {done,value}=await body.read();
        if(done)break;
        bytes+=value.byteLength;
        if(bytes>budget){void body.cancel().catch(()=>{});return end(413);}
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
      if(media&&op==="save"){
        photoA=await jpegSlot(row.draft,"a");
        photoB=await jpegSlot(row.draft,"b");
      }
    } catch {return end(400);}
  }
  const url=Deno.env.get("SUPABASE_URL"), service=Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if(!url||!service)return end(503);
  try {
    const rpc=media?"hdms_closure_test_media_v2":"hdms_closure_test_access_v1";
    const result=await fetch(new URL("/rest/v1/rpc/"+rpc,url),{
      method:"POST",headers:{"apikey":service,"Authorization":"Bearer "+service,"Content-Type":"application/json"},
      signal:AbortSignal.timeout(8_000),body:JSON.stringify({p_op:op,p_id:id,p_revision:revision,p_payload:payload,
        ...(media?{p_photo_a:photoA,p_photo_b:photoB,p_side:photoSide}:{})}),
    });
    const value=await result.json();
    if(!result.ok)return end(value?.code==="PT409"?409:value?.code==="PT429"?429:503);
    if(op==="photo"){
      if(value===null)return end(404);
      if(typeof value!=="string")return end(503);
      const encoded=value.replace(/\s/g,"");
      if(encoded.length>maxEncodedPhoto)return end(503);
      const bytes=fromBase64(encoded);
      if(bytes.length<16||bytes.length>maxPhotoBytes)return end(503);
      return new Response(bytes,{headers:{...headers,"Content-Type":"image/jpeg","X-Content-Type-Options":"nosniff"}});
    }
    if(!Array.isArray(value))return end(503);
    return Response.json(media?mediaRows(value,map):value,{headers});
  } catch {return end(503);}
});
