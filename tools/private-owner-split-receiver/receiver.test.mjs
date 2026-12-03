import { test } from "node:test";
import assert from "node:assert/strict";
import {createManagedOwnerSigner,opaqueOwnerActor} from "../../supabase/functions/_shared/hdms-private-owner-proof.mjs";
import {createProtectedSplitReceiver,actorRpc,splitPath,splitIssuer,splitAudience,splitMediaPath,splitMediaAudience} from "../../supabase/functions/hdms-owner-split-drafts/receiver.ts";

test("signed split receiver maps actual handler saves and owner-bound thumbnail bytes with no raw Storage URL",async()=>{
  const ownerId="opaque-synthetic-owner-identifier";
  const siteOrigin="https://owner-fixture.invalid";
  const edgeOrigin="https://edge-fixture.invalid";
  const key=await crypto.subtle.generateKey("Ed25519",false,["sign","verify"]);
  const now=()=>1820000000;
  const identity={ownerId,siteOrigin,issuer:splitIssuer};
  const expectedActor=await opaqueOwnerActor(identity);
  const expectedActorHash=Buffer.from(expectedActor,"base64url").toString("hex");
  const signers=[splitPath,splitMediaPath].map((path,i)=>createManagedOwnerSigner({...identity,enabled:true,nativeDispatchVerified:true,
    audience:i?splitMediaAudience:splitAudience,path,getChatGPTUser:async()=>({userId:ownerId}),privateKey:key.privateKey,now}));
  const record={detourId:"D2-0ab3e928-882a-4fc7-974c-083889c26bd6",revision:1,
    shared:{name:"fixture",mode:"TWO_WAY",status:"DRAFT"},details:{}};
  const rpc=[],nonces=new Set(),objects=new Map(),downloads=[];
  const opts={edgeOrigin,siteOrigin,publicKey:key.publicKey,expectedActor,now,
    async consumeNonce({nonce}){if(nonces.has(nonce)) return false; nonces.add(nonce);return true;},
    async serverRpc(name,args){
      assert.equal(name,actorRpc); assert.equal(args.p_actor_hash,expectedActorHash); rpc.push(args.p_action);
      if(args.p_action==="probe") return {data:{pending:true}};
      if(args.p_action==="readDraft") return {data:record};
      if(args.p_action==="saveDraftDirection"){record.details[args.p_direction]=args.p_payload;record.revision++;return {data:{snapshot:record,applied:true}};}
      return {error:"unexpected"};
    },
    createStorage:()=>({
      async upload(path,bytes,type){objects.set(path,new Blob([bytes],{type}));},
      async remove(paths){for(const p of paths)objects.delete(p);},
      async sign(){throw Error("must not sign provider media");},
      async download(path){downloads.push(path);return objects.get(path)??null;},
    }),
  };
  const receiver=createProtectedSplitReceiver({...opts,enabled:true});
  const mediaReceiver=createProtectedSplitReceiver({...opts,enabled:true,profile:"media"});
  async function sign(raw,media=false){
    const original=new Request(siteOrigin+"/api/owner/split-drafts",{method:"POST",
      headers:{Origin:siteOrigin,"Sec-Fetch-Site":"same-origin"},body:raw});
    const proof=await signers[media?1:0](original,raw);assert.ok(proof);
    return proof;
  }
  const request=(proof,raw,origin=edgeOrigin,path=splitPath)=>new Request(origin+path,{method:"POST",
    headers:{"Content-Type":"application/json","X-HDMS-Owner-Assertion":proof},body:raw});
  const first=JSON.stringify({action:"readDraft",detourId:record.detourId});
  const check=await sign(first);
  assert.equal((await createProtectedSplitReceiver(opts)(request(check,first))).status,503);
  assert.equal((await receiver(request(check,first+" "))).status,403);
  assert.equal((await receiver(request(check,first,"https://different.invalid"))).status,403);
  assert.equal(nonces.size,0);
  assert.equal(rpc.length,0);
  const sample=Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO8Z6RYAAAAASUVORK5CYII=","base64");
  for(const direction of ["ab","ba"]){
    const start=direction==="ab"?[101.3,6.9]:[101.42,6.92];
    const end=direction==="ab"?[101.4,6.91]:[101.31,6.91];
    const endpoint=(coord,slot)=>({coord,newPhoto:{mimeType:"image/png",dataBase64:Buffer.concat([sample,Buffer.from(direction+slot)]).toString("base64")}});
    const raw=JSON.stringify({action:"saveDraftDirection",detourId:record.detourId,direction,
      expectedRevision:record.revision,operationId:crypto.randomUUID(),details:{roadSide:direction==="ab"?"left":"right",
        start:endpoint(start,"start"),end:endpoint(end,"end"),line:[start,end]}},null,1);
    const proof=await sign(raw);
    const response=await receiver(request(proof,raw));
    assert.equal(response.status,200,await response.clone().text());
    assert.equal((await response.json()).details[direction].start.hasPhoto,true);
    const calls=rpc.length;
    assert.equal((await receiver(request(proof,raw))).status,403);
    assert.equal(rpc.length,calls);
  }
  const reopen=await receiver(request(await sign(first),first));
  assert.equal(reopen.status,200);
  const payload=await reopen.text();
  assert.ok(!payload.includes("photoPath")&&!payload.includes("https:"));
  const projected=JSON.parse(payload);
  assert.deepEqual(Object.values(projected.details).flatMap(d=>[d.start.hasPhoto,d.end.hasPhoto]),[true,true,true,true]);
  const media=JSON.stringify({action:"readDraft",detourId:record.detourId,media:{revision:record.revision,direction:"ba",slot:"start"}});
  assert.equal((await receiver(request(await sign(media),media))).status,400);
  assert.equal((await mediaReceiver(request(await sign(media),media,edgeOrigin,splitMediaPath))).status,403);
  const image=await mediaReceiver(request(await sign(media,true),media,edgeOrigin,splitMediaPath));
  assert.equal(image.status,200);
  assert.equal(image.headers.get("Content-Type"),"image/png");
  assert.deepEqual(Buffer.from(await image.arrayBuffer()),Buffer.concat([sample,Buffer.from("bastart")]));
  assert.deepEqual(downloads,[record.details.ba.start.photoPath]);
  const stale=JSON.stringify({...JSON.parse(media),media:{...JSON.parse(media).media,revision:1}});
  assert.equal((await mediaReceiver(request(await sign(stale,true),stale,edgeOrigin,splitMediaPath))).status,404);
  record.details.ba.start.photoPath=record.details.ab.start.photoPath;
  assert.equal((await mediaReceiver(request(await sign(media,true),media,edgeOrigin,splitMediaPath))).status,404);
  assert.equal(downloads.length,1);
  assert.equal(objects.size,4);
});
