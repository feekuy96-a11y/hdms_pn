import assert from "node:assert/strict";
import test from "node:test";
import { createDedicatedLongdoApprovalConsumer } from "../../supabase/functions/hdms-owner-longdo-first-route/approval-consumer.mjs";
import { createFirstLongdoEdgeBridge, verifyFirstRouteConfiguration, path, audience } from "../../supabase/functions/hdms-owner-longdo-first-route/handler.mjs";

test("reserved role credential is requested only at exact approval RPC and denied before owner proof",async()=>{
  const raw="synthetic-test-only-reserved";
  let credentialReads=0;
  let upstream=0;
  let status=true;
  const approval=createDedicatedLongdoApprovalConsumer({
    getSupabaseOrigin:()=>"https://approvedfixture.supabase.co",
    getBuiltInServiceKey:()=>{credentialReads++;return raw;},
    transport:async(url,opts)=>{
      upstream++;
      assert.equal(url.href,"https://approvedfixture.supabase.co/rest/v1/rpc/hdms_consume_longdo_first_route_approval");
      assert.equal(opts.headers.Authorization,"Bearer "+raw);
      assert.equal(opts.headers.apikey,raw);
      assert.equal(opts.credentials,"omit");
      assert.equal(opts.redirect,"error");
      assert.equal(opts.cache,"no-store");
      assert.equal(opts.method,"POST");
      assert.deepEqual(JSON.parse(opts.body),{p_issuer:"hdms-longdo-fixture",p_audience:audience,p_actor:"fake",
        p_approval:"approval",p_operation:"operation",p_nonce:"nonce",p_version:"pin-version",p_exp:12345});
      return Response.json(status);
    },
  });
  const keys=await crypto.subtle.generateKey("Ed25519",false,["sign","verify"]);
  const pins=await verifyFirstRouteConfiguration(JSON.stringify({a:[101.2,6.8],b:[101.3,6.84],evidenceA:"qa-a",evidenceB:"qa-b"}));
  const evaluate=createFirstLongdoEdgeBridge({enabled:true,entitlementConfirmed:true,imageryConfirmed:true,pinsConfirmed:true,
    siteOrigin:"https://owner-test.invalid",issuer:"hdms-longdo-fixture",actor:"a".repeat(43),publicKey:keys.publicKey,
    getVerifiedRoute:async()=>pins,consumeApproval:approval,getServerCredential:()=>{throw new Error("provider must not be called");}});
  const blocked=await evaluate(new Request("https://isolated-edge.invalid"+path,{method:"POST",
    headers:{"Content-Type":"application/json","X-HDMS-Owner-Assertion":"unverified"},body:"{}"}));
  assert.equal(blocked.status,403);
  assert.equal(credentialReads,0);
  assert.equal(upstream,0);
  const fixture={issuer:"hdms-longdo-fixture",audience,actor:"fake",approvalId:"approval",operationId:"operation",
    nonce:"nonce",coordinateVersion:"pin-version",expiresAt:12345};
  assert.equal(await approval({...fixture,audience:"split"}),false);
  assert.equal(credentialReads,0);
  assert.equal(await approval(fixture),true);
  status={accepted:true};
  assert.equal(await approval(fixture),false);
  assert.equal(credentialReads,2);
  assert.equal(upstream,2);
});
