import { createServer } from "node:https";
import { readFile } from "node:fs/promises";
const fetchLocal=globalThis.fetch;
const fixture="https://split-storage-fixture.supabase.co";
const api="http://127.0.0.1:54321";
const tls="https://127.0.0.1:54390";
const signPrefix="/storage/v1/object/sign/hdms-split-detour-drafts-private/";
if (process.argv[2]==="tls") {
  const [key,cert]=await Promise.all(process.argv.slice(3,5).map(path=>readFile(path)));
  createServer({key,cert},async(req,res)=>{
    try {
      const from=new URL(req.url,tls);
      if (from.origin!==tls || !["/rest/v1/","/storage/v1/"].some(p=>from.pathname.startsWith(p)))
        return res.writeHead(404).end();
      const headers=Object.fromEntries(Object.entries(req.headers).filter(([k])=>!["host","connection","transfer-encoding","keep-alive","expect","upgrade","te"].includes(k)));
      const body=["GET","HEAD"].includes(req.method)?undefined:req;
      const result=await fetchLocal(api+from.pathname+from.search,{method:req.method,
        headers,body,duplex:body?"half":undefined,redirect:"error"});
      res.writeHead(result.status,Object.fromEntries(Array.from(result.headers).filter(([k])=>
        !["connection","content-encoding","content-length","transfer-encoding"].includes(k))));
      if(result.body) for await(const chunk of result.body)res.write(chunk);
      res.end();
    } catch {if(!res.headersSent)res.writeHead(502);res.end();}
  }).listen(54390,"127.0.0.1");
} else {
  // Keep the shipped proxy's origin validation enabled without sending any test
  // requests to an internet hostname. Only transport is mapped to local sockets.
  const droppedCreateReplies=new Set();
  globalThis.fetch=async(input,options)=>{
    const from=new URL(input);
    if(from.origin!==fixture || from.pathname!=="/functions/v1/hdms-split-detour-drafts")
      throw new Error("unexpected fixture request");
    const result=await fetchLocal("http://127.0.0.1:54389/",{...options,redirect:"error"});
    if(!result.ok)return result;
    const view=await result.json();
    // Disposable bridge only. Preserve the incoming browser request and drop
    // the first successful local create reply only after the real Edge commit.
    if(process.env.HDMS_QA_LOSE_COMMITTED_CREATE_RESPONSE==="1" && process.env.HDMS_TEST_ACTUAL_SPLIT_STORAGE==="1") {
      const request=JSON.parse(options.body);
      const id=request.operationId;
      if(request.action==="createDraft" && typeof id==="string" && view.shared?.status==="DRAFT" &&
          view.revision===1 && typeof view.detourId==="string" && !droppedCreateReplies.has(id)) {
        droppedCreateReplies.add(id);
        throw new Error("QA simulated lost committed create reply");
      }
    }
    for(const dir of Object.values(view.details??{})) for(const point of [dir.start,dir.end]){
      if(!point?.url)continue;
      const signed=new URL(point.url);
      if(signed.origin!==tls||!signed.pathname.startsWith(signPrefix)||!signed.searchParams.get("token"))
        throw new Error("unexpected storage signature");
      point.url=fixture+signed.pathname+signed.search;
    }
    return Response.json(view);
  };
}
