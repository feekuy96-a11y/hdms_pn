import {test} from "node:test";
import assert from "node:assert/strict";
import {createSplitHostGateway} from "./split-host-gateway.mjs";
const origin="https://owner.invalid";
const id="D2-0ab3e928-882a-4fc7-974c-083889c26bd6";
const photos=new Map();
let actor={subject:"owner"};
const posts=[], gets=[];
const side={start:{coord:[101,6],url:"https://fixture.invalid/secret"},end:{coord:[102,7],hasPhoto:true},line:[[101,6],[102,7]]};
const options={origin,verifyOwnerSession:async()=>actor,sendSigned:async x=>{
  posts.push(x);return {status:200,data:{detourId:id,revision:2,shared:{name:"QA",mode:"TWO_WAY",status:"DRAFT"},
    details:{ab:{...side,roadSide:"left"},ba:{...side,roadSide:"right"}}}};
},media:{async issue(binding){const ref=crypto.randomUUID().replaceAll("-","");photos.set(ref,binding);return ref;},async read(ref){return photos.get(ref);}},
readPrivatePhoto:async binding=>{gets.push(binding);return {bytes:Uint8Array.of(137,80,78,71),contentType:"image/png"};}};
const draft="/api/owner/split-drafts", sess="/api/owner/split-session";
const raw='{"action":"saveDraftDirection", "detourId":"'+id+'","direction":"ba"}';
const headers={"origin":origin,"sec-fetch-site":"same-origin","x-hdms-owner-request":"1","content-type":"application/json"};
const req=(path,method="GET",head,body)=>new Request(origin+path,{method,headers:head,body});
test("owner verified session, exact raw signed split, four opaque media paths and bound photo",async()=>{
 const off=createSplitHostGateway(options);
 assert.deepEqual(await (await off(req(sess))).json(),{authenticated:true,canWrite:false});
 assert.equal((await off(req(draft,"POST",headers,raw))).status,503);
 const on=createSplitHostGateway({...options,enabled:true});
 assert.equal((await on(req(draft,"POST",{...headers,origin:"https://other.invalid"},raw))).status,403);
 assert.equal(posts.length,0);
 const response=await on(req(draft,"POST",headers,raw));
 const text=await response.text(), row=JSON.parse(text);
 assert.equal(response.status,200);
 assert.equal(response.headers.get("cache-control"),"private, no-store");
 assert.equal(posts[0].raw,raw);
 assert.equal(posts[0].scope.direction,"ba");
 assert.ok(!text.includes("fixture.invalid"));
 assert.equal(photos.size,4);
 const thumb=row.details.ba.start.url;
 actor=null;
 assert.equal((await on(req(thumb,"GET",{"sec-fetch-site":"same-origin"}))).status,401);
 actor={subject:"other"};
 assert.equal((await on(req(thumb,"GET",{"sec-fetch-site":"same-origin"}))).status,404);
 actor={subject:"owner"};
 assert.equal((await on(req(thumb+"?token=x","GET",{"sec-fetch-site":"same-origin"}))).status,403);
 assert.equal(gets.length,0);
 const img=await on(req(thumb,"GET",{"sec-fetch-site":"same-origin"}));
 assert.equal(img.status,200);
 assert.equal(img.headers.get("content-type"),"image/png");
 assert.equal(gets.length,1);
 assert.deepEqual([gets[0].detourId,gets[0].direction,gets[0].slot,gets[0].revision],[id,"ba","start",2]);
});
