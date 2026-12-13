import assert from "node:assert/strict";
import {execFile} from "node:child_process";
import {promisify} from "node:util";
import {test} from "node:test";
import {createManagedOwnerSigner,createOwnerProofEdgeGuard,createOwnerNonceConsumer,opaqueOwnerActor}
  from "../../supabase/functions/_shared/hdms-private-owner-proof.mjs";
const run=promisify(execFile);
const siteOrigin="https://owner.example.invalid", issuer="managed-owner-fixture", audience="hdms-owner-writer";
const path="/functions/v1/hdms-owner-split-writer";
const ownerId="opaque-native-site-owner-workspace-fixture";
const edgeOrigin="https://edge.example.invalid";
const body=JSON.stringify({action:"saveDraftDirection",operationId:"d7010a57-6add-4ea4-8dec-1744ddc5e27b",direction:"ab"});
const request=(origin=siteOrigin)=>new Request(origin+"/api/owner/split-drafts",{
  method:"POST",headers:{Origin:origin,"Sec-Fetch-Site":"same-origin","Content-Type":"application/json"}
});
const edge=(assertion,raw=body,extra={})=>new Request(edgeOrigin+path,{
  method:"POST",headers:{"X-HDMS-Owner-Assertion":assertion,"Content-Type":"application/json",...extra},body:raw
});
const config={siteOrigin,issuer,audience,path,ownerId};
const clock=()=>Math.floor(Date.now()/1000);

test("exact server identity, origin, signature, age and body precede nonce or scoped mutation",async()=>{
  const pair=await crypto.subtle.generateKey("Ed25519",false,["sign","verify"]);
  const expectedActor=await opaqueOwnerActor(config);
  let time=clock(), lookup=0, subject=null, downstream=0, claims=0;
  const getChatGPTUser=()=>{lookup++;return subject;};
  const enabled={...config,getChatGPTUser,privateKey:pair.privateKey,enabled:true,nativeDispatchVerified:true,now:()=>time};
  assert.equal(await createManagedOwnerSigner({...enabled,nativeDispatchVerified:false})(request(),body),null);
  assert.equal(lookup,0);
  const sign=createManagedOwnerSigner(enabled);
  assert.equal(await sign(request("https://other.example.invalid"),body),null);
  assert.equal(lookup,0);
  assert.equal(await sign(request(),body),null);
  subject={userId:"foreign",email:"fixture@example.invalid"};
  assert.equal(await sign(request(),body),null);
  subject={userId:ownerId,email:"not-signed@example.invalid"};
  const token=await sign(request(),body);
  assert.ok(token);
  assert.equal(await sign(request(),JSON.stringify({...JSON.parse(body),actor:expectedActor})),null);
  const seen=new Set();
  const consumeNonce=createOwnerNonceConsumer((name,args)=>{
    assert.equal(name,"hdms_consume_owner_request_nonce");claims++;
    if (seen.has(args.p_nonce)) return {data:false};
    seen.add(args.p_nonce);return {data:true};
  });
  const base={...config,expectedActor,publicKey:pair.publicKey,enabled:true,consumeNonce,now:()=>time,
    invoke:input=>{
      downstream++;
      assert.equal(input.rawBody,body);
      assert.equal(input.operationId,JSON.parse(body).operationId);
      assert.equal(input.actor,expectedActor);
      return new Response(null,{status:204});
    }};
  const guard=createOwnerProofEdgeGuard(base);
  assert.equal((await createOwnerProofEdgeGuard({...base,enabled:false})(edge(token))).status,503);
  assert.equal((await guard(edge(token,body+" "))).status,403);
  assert.equal((await guard(edge(token,body,{Origin:siteOrigin}))).status,403);
  assert.equal((await createOwnerProofEdgeGuard({...base,audience:"foreign"})(edge(token))).status,403);
  const wrong=await crypto.subtle.generateKey("Ed25519",false,["sign","verify"]);
  assert.equal((await createOwnerProofEdgeGuard({...base,publicKey:wrong.publicKey})(edge(token))).status,403);
  time+=21;
  assert.equal((await guard(edge(token))).status,403);
  assert.equal(claims,0);assert.equal(downstream,0);
  const fresh=await sign(request(),body);
  const statuses=await Promise.all([guard(edge(fresh)),guard(edge(fresh))]);
  assert.deepEqual(statuses.map(r=>r.status).sort(),[204,403]);
  assert.equal(downstream,1);
  assert.equal((await guard(edge(await sign(request(),body)))).status,204);
  assert.equal(downstream,2); // Business writer separately handles the same operationId idempotently.
  const failsClosed=createOwnerProofEdgeGuard({...base,consumeNonce:async()=>{throw Error("fixture outage");}});
  assert.equal((await failsClosed(edge(await sign(request(),body)))).status,403);
  assert.equal(downstream,2);
});

test("the dedicated PostgreSQL service reservation permits one concurrent invoke",{
  skip:process.env.HDMS_QA_OWNER_PROOF_PG!=="1",
},async()=>{
  const container=process.env.HDMS_QA_OWNER_PROOF_CONTAINER;
  assert.ok(container);
  const pair=await crypto.subtle.generateKey("Ed25519",false,["sign","verify"]);
  const expectedActor=await opaqueOwnerActor(config);
  const sign=createManagedOwnerSigner({...config,nativeDispatchVerified:true,enabled:true,
    getChatGPTUser:()=>({userId:ownerId}),privateKey:pair.privateKey});
  let invokes=0;
  const consumeNonce=createOwnerNonceConsumer(async (_,args)=>{
    assert.equal(args.p_issuer,issuer);
    assert.match(args.p_nonce,/^[0-9a-f-]{36}$/);
    assert.ok(Number.isSafeInteger(args.p_expires_at));
    const result=await run("docker",["exec",container,"psql","-XqAt","-v","ON_ERROR_STOP=1",
      "-U","postgres","-d","hdms_owner_qa","-c",
      `set role service_role;select public.hdms_consume_owner_request_nonce('${issuer}','${args.p_nonce}'::uuid,${args.p_expires_at});`]);
    return {data:result.stdout.trim()==="t"};
  });
  const verifier=()=>createOwnerProofEdgeGuard({...config,enabled:true,expectedActor,
    publicKey:pair.publicKey, consumeNonce, invoke:()=>{invokes++;return new Response(null,{status:204});}});
  const token=await sign(request(),body);
  const results=await Promise.all(Array.from({length:6},()=>verifier()(edge(token))));
  assert.deepEqual(results.map(r=>r.status).sort(),[204,403,403,403,403,403]);
  assert.equal(invokes,1);
});
