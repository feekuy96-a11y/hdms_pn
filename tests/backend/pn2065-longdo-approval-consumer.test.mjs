import test from "node:test";
import assert from "node:assert/strict";
import { createPn2065OwnerRelay, pn2065OwnerPath } from "../../tools/owner-longdo-detour/pn2065-owner-relay.mjs";
import { createPn2065SignedPreview } from "../../supabase/functions/_shared/pn2065-signed-preview.mjs";
import { createPn2065ApprovalConsumer } from "../../supabase/functions/_shared/pn2065-longdo-approval-consumer.mjs";
const input={ownerUid:"synthetic-owner",operationId:"c51a8455-d583-4c82-8bc8-6c2c479035dc",direction:"REVERSE",
  routeId:"D-aa337c1d-536d-47ba-867a-292151263d2e",geometryRevision:3,from:[101.451627,6.781709],to:[101.489036,6.852032]};
test("pass the server-proven route revision and ordered exact pin pair to the single pilot RPC",async()=>{
  const consume=createPn2065ApprovalConsumer(async (name,args)=>{
    assert.equal(name,"hdms_consume_pn2065_longdo_preview");
    assert.deepEqual(args,{p_owner:input.ownerUid,p_operation:input.operationId,p_direction:"REVERSE",
      p_route:input.routeId,p_revision:3,p_from_lon:101.451627,p_from_lat:6.781709,p_to_lon:101.489036,p_to_lat:6.852032});
    return {data:true,error:null};
  });
  assert.equal(await consume(input),true);
});
test("false, missing RPC and malformed scopes never authorize a provider call",async()=>{
  for(const response of [{data:false},{data:"true"},{data:true,error:{code:"unavailable"}}]) {
    assert.equal(await createPn2065ApprovalConsumer(async()=>response)(input),false);
  }
  assert.equal(await createPn2065ApprovalConsumer(async()=>{throw Error("unavailable");})(input),false);
  let called=0;
  assert.equal(await createPn2065ApprovalConsumer(async()=>{called++;return {data:true};})({...input,from:[0]}),false);
  assert.equal(called,0);
});

test("signed owner proof reaches only the exact directional gate and a replay spends no provider request",async()=>{
  const pair = await crypto.subtle.generateKey("Ed25519", true, ["sign","verify"]);
  const enc = new TextEncoder(), b64 = b => Buffer.from(b).toString("base64url");
  const wrap = x => b64(enc.encode(JSON.stringify(x)));
  const epoch = 1780000000, issuer = "hdms-longdo-pn2065-fixture", origin = "https://owner.invalid";
  const routePath = "/functions/v1/hdms-owner-longdo-detour", action = "previewPn2065Longdo";
  const nativeId="fixture-native-owner", once=new Set();
  const actor=b64(new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(JSON.stringify(["HDMS-PN2065-OWNER-V1",issuer,origin,nativeId])))));
  let providerCalls = 0, gateCalls = 0;
  const handler = createPn2065SignedPreview({
    enabled:"1", entitlementConfirmed:true, display:"authorized-longdo", issuer, siteOrigin:origin,
    expectedActor:actor, publicKey:pair.publicKey, now:()=>epoch, getServerCredential:()=>"fixture-key-valid",
    rpc: async (name,args)=>{
      gateCalls++;
      assert.equal(name,"hdms_consume_pn2065_longdo_preview");
      assert.equal(args.p_owner,actor);
      assert.equal(args.p_route,input.routeId);
      assert.equal(args.p_revision,3);
      if (once.has(args.p_direction)) return {data:false};
      once.add(args.p_direction); return {data:true};
    },
    fetchProvider: async url => {
      providerCalls++; const params = url.searchParams;
      const [flon,flat,tlon,tlat]=["flon","flat","tlon","tlat"].map(k=>Number(params.get(k)));
      const mid = [(flon + tlon) / 2, (flat + tlat) / 2];
      return Response.json([{ type:"FeatureCollection", features:[
        { type:"Feature", properties:{ turn: flon < tlon ? 0 : 1, name:" ถนนหลัก ", internal:"discard" },
          geometry:{ type:"LineString", coordinates:[[flon, flat], mid] } },
        { type:"Feature", properties:{ turn: 123, name:"<invalid>" },
          geometry:{ type:"LineString", coordinates:[mid, [tlon, tlat]] } },
      ] }]);
    },
  });
  const body=JSON.stringify({action,operationId:input.operationId,direction:"FORWARD"});
  async function signed(overrides={},raw=body) {
    const digest=b64(new Uint8Array(await crypto.subtle.digest("SHA-256",enc.encode(body))));
    const h=wrap({alg:"EdDSA",typ:"HDMS-PN2065-OWNER-PROOF",v:1});
    const payload=wrap({iss:issuer,aud:"hdms.owner.longdo.detour.preview.v1",origin,path:routePath,action,actor,
      operationId:input.operationId,bodyHash:digest,iat:epoch,exp:epoch+10,...overrides});
    const msg=h+"."+payload, proof=msg+"."+b64(new Uint8Array(await crypto.subtle.sign("Ed25519",pair.privateKey,enc.encode(msg))));
    return new Request("https://edge.invalid"+routePath,{method:"POST",body:raw,headers:{"Content-Type":"application/json","X-HDMS-Owner-Assertion":proof}});
  }
  assert.equal((await handler(await signed({actor:"b".repeat(43)}))).status,403);
  assert.equal((await handler(await signed({iat:epoch-5,exp:epoch}))).status,403);
  assert.equal((await handler(await signed({},JSON.stringify({action,operationId:crypto.randomUUID()})))).status,403);
  assert.equal((await handler(await signed({},JSON.stringify({action,operationId:input.operationId,direction:"REVERSE"})))).status,403);
  assert.equal(gateCalls,0);
  const relay=createPn2065OwnerRelay({siteOrigin:origin,edgeOrigin:"https://edge.invalid",now:()=>epoch,
    verifyNativeOwner:async req=>req.headers.get("x-fixture-owner")==="yes"?{nativeId}:null,
    fetchEdge:async (url,init)=>handler(new Request(url,init)),
  });
  const relayEnv={HDMS_PN2065_SITE_PREVIEW_ENABLED:"1",HDMS_PN2065_OWNER_ISSUER:issuer,
    HDMS_PN2065_OWNER_SIGNER_PKCS8:Buffer.from(await crypto.subtle.exportKey("pkcs8",pair.privateKey)).toString("base64"),
    HDMS_PN2065_EDGE_INGRESS_JWT:wrap({typ:"JWT"})+"."+wrap({role:"anon"})+".fixture",
    HDMS_PN2065_OPERATION_ID:input.operationId};
  const ownerClick=(direction, owner="yes")=>new Request(origin+pn2065OwnerPath,{method:"POST",headers:{
    Origin:origin,"Sec-Fetch-Site":"same-origin","X-Fixture-Owner":owner,
    ...(direction ? {"X-HDMS-Preview-Direction":direction} : {}),
  }});
  assert.equal((await relay(ownerClick("FORWARD","no"),relayEnv)).status,403);
  assert.equal((await relay(ownerClick(),relayEnv)).status,403);
  assert.equal((await relay(ownerClick("BOTH"),relayEnv)).status,403);
  assert.equal(gateCalls,0);
  for (const [index, direction] of ["FORWARD","REVERSE"].entries()) {
    const res=await relay(ownerClick(direction),relayEnv);
    assert.equal(res.status,200);
    assert.equal(gateCalls,index+1);
    assert.equal(providerCalls,index+1);
    const { alternatives } = await res.json();
    assert.deepEqual(alternatives.map(x=>x.direction),[direction]);
    assert.equal(alternatives[0].alternatives[0].steps.length, 2);
    assert.deepEqual(alternatives[0].alternatives[0].stepMetadata, [
      { turn: index === 0 ? 1 : 0, name:"ถนนหลัก" }, {},
    ]);
  }
  assert.equal((await relay(ownerClick("FORWARD"),relayEnv)).status,503);
  assert.equal(providerCalls,2);
});
