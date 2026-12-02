import assert from "node:assert/strict";
import { test } from "node:test";
import { createLocalSplitDraftProxy, DRAFT_API_PATH, localSplitDraftApiPath } from "../../scripts/local-split-detour-drafts-proxy.mjs";

const detourId="D2-00000000-0000-4000-8000-000000000001";
const draft={detourId,revision:1,shared:{name:"สมมุติ",mode:"TWO_WAY",status:"DRAFT"},details:{}};
const machineCode="W".repeat(43);
const settings={port:3146,projectUrl:"https://example-project.supabase.co/",publishableKey:"synthetic-publishable",machineCode};
const request=(input,options={})=>({
  method:"POST",url:DRAFT_API_PATH,socket:{remoteAddress:"127.0.0.1"},
  ...options,headers:{host:"127.0.0.1:3146",origin:"http://127.0.0.1:3146","sec-fetch-site":"same-origin",
    "x-hdms-local":"1","content-type":"application/json",...options.headers},
  async *[Symbol.asyncIterator](){yield Buffer.from(JSON.stringify(input));},
});
const invoke=async(fn,input,opts)=>{
  const result={};
  await fn(request(input,opts),{writeHead(status,headers){Object.assign(result,{status,headers});this.headersSent=true;},
    end(content){result.body=JSON.parse(content);}});
  return result;
};

test("loopback rejects cross-site, rebinding, other local ports, missing Origin, remote IP and unsupported paths",async()=>{
  const handler=createLocalSplitDraftProxy({...settings,fetcher:()=>{throw Error("should never be called");}});
  for(const opts of [
    {headers:{origin:"https://public.example","sec-fetch-site":"cross-site"}},
    {headers:{host:"evil.example:3146"}},
    {headers:{origin:"http://127.0.0.1:3147"}},
    {headers:{origin:undefined}},
    {headers:{"x-hdms-local":undefined}},
    {headers:{"sec-fetch-site":"same-site"}},
    {socket:{remoteAddress:"192.168.1.18"}},
    {method:"OPTIONS"},
    {url:DRAFT_API_PATH+"?alternate=1"},
  ]) {
    const result=await invoke(handler,{action:"createDraft"},opts);
    assert.equal(result.status,403);
    assert.equal(result.headers["Access-Control-Allow-Origin"],undefined);
  }
  assert.throws(()=>createLocalSplitDraftProxy({...settings,projectUrl:"https://example-project.supabase.co.evil.invalid/"}));
});

test("bridge keeps secret server-side and forwards only fixed service and allowed error shapes",async()=>{
  let outcome="ok";
  const requests=[];
  const handler=createLocalSplitDraftProxy({...settings,fetcher:async(url,init)=>{
    requests.push({url,init});
    if(outcome==="safe-error") return Response.json({error:"conflict",debug:machineCode},{status:409});
    if(outcome==="unsafe-error") return Response.json({error:machineCode},{status:503});
    if(outcome==="unsafe-success") return Response.json({...draft,details:{ab:{
      roadSide:"left",line:[[101,6],[102,7]],start:{coord:[101,6],url:"https://foreign.invalid/private"},end:{coord:[102,7]}
    }}});
    if(outcome==="timeout") throw new DOMException("test timeout","TimeoutError");
    return Response.json(JSON.parse(init.body).action==="listDrafts"?{items:[draft]}:draft);
  }});
  const headers={authorization:"must-not-leave","x-hdms-staff-code":"must-be-replaced",cookie:"must-not-leave"};
  assert.deepEqual((await invoke(handler,{action:"readDraft",detourId},{headers})).body,draft);
  const [{url,init}]=requests;
  assert.equal(url.href,"https://example-project.supabase.co/functions/v1/hdms-split-detour-drafts");
  assert.equal(init.headers["x-hdms-staff-code"],machineCode);
  assert.deepEqual(Object.keys(init.headers).sort(),["apikey","content-type","x-hdms-staff-code"]);
  assert.equal(init.redirect,"error");
  assert.equal((await invoke(handler,{action:"listDrafts"})).body.items[0].details,undefined);
  assert.equal((await invoke(handler,{action:"publishDraft"})).status,400);
  outcome="safe-error";
  assert.deepEqual((await invoke(handler,{action:"saveDraftDirection"})).body,{error:"conflict"});
  outcome="unsafe-error";
  assert.deepEqual((await invoke(handler,{action:"saveDraftDirection"})).body,{error:"save_status_unknown_reopen"});
  outcome="unsafe-success";
  assert.deepEqual((await invoke(handler,{action:"readDraft",detourId})).body,{error:"unavailable"});
  outcome="timeout";
  assert.deepEqual((await invoke(handler,{action:"saveDraftDirection"})).body,{error:"save_status_unknown_reopen"});
});


test("configured base path is exactly the only accepted route in each build mode",async()=>{
  let upstream=0;
  const fetcher=async()=>{upstream++;return Response.json(draft);};
  for(const basePath of ["","/hdms_pn"]){
    const fn=createLocalSplitDraftProxy({...settings,basePath,fetcher});
    const expected=basePath+DRAFT_API_PATH;
    const alternate=(basePath?"":"/hdms_pn")+DRAFT_API_PATH;
    assert.equal(localSplitDraftApiPath(basePath),expected);
    const before=upstream;
    assert.equal((await invoke(fn,{action:"readDraft",detourId},{url:expected})).status,200);
    assert.equal((await invoke(fn,{action:"readDraft",detourId},{url:alternate})).status,403);
    assert.equal((await invoke(fn,{action:"readDraft",detourId},{url:expected+"?override=1"})).status,403);
    assert.equal((await invoke(fn,{action:"readDraft",detourId},{url:expected,headers:{origin:"https://outside.invalid"}})).status,403);
    assert.equal(upstream,before+1);
  }
  for(const base of ["//host","/nested/path","/hdms_pn/","/../"]) assert.throws(()=>localSplitDraftApiPath(base));
});
